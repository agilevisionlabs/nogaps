import path from 'node:path';
import { z } from 'zod';
import { eq, and, or, inArray, sql, isNull } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';

import { router, workspaceProcedure } from '../trpc';
import { withWorkspace, type Database } from '@nogaps/db';
import {
  pages,
  spaces,
  spaceMembers,
  comments,
  attachments,
  pageSlugHistory,
  users,
} from '@nogaps/db';
import type { StorageBackend, TreeNode } from '@nogaps/storage';
import {
  parsePage,
  serializePage,
  stripMarkdownForExcerpt,
} from '@nogaps/markdown';
import {
  createPageSchema,
  renamePageSchema,
  updatePageSchema,
} from '@nogaps/shared';
import type { SpaceRole, WorkspaceRole } from '@nogaps/shared';
import {
  canManageSharing,
  canPerformAction,
  canPublishPage,
  hasMinRole,
} from '@nogaps/permissions';
import {
  authorizePageWithAncestors,
  buildAccessiblePagesFilter,
  getPageAncestors,
  requirePageAccessById,
  requirePageAccessByIds,
  requireSpaceAccess,
  requireSpaceNavigationAccess,
} from '../access';
import { notifyCollabDocReset } from '../collab-reset';
import { revalidatePublishedSlugsForPage } from '../published-revalidation';
import { createWorkspaceStorageBackend } from '../storage-backend';
import { createEventEmitter } from '../webhooks/trpc-helper';

// ─── Helpers ────────────────────────────────────────────────────────────────

async function recordSlugHistory(
  db: Database,
  workspaceId: string,
  pageId: string,
  oldFilePath: string,
  newFilePath: string
): Promise<void> {
  if (oldFilePath === newFilePath) return;

  await db
    .delete(pageSlugHistory)
    .where(
      and(
        eq(pageSlugHistory.workspaceId, workspaceId),
        eq(pageSlugHistory.oldFilePath, newFilePath)
      )
    );

  await db
    .insert(pageSlugHistory)
    .values({
      workspaceId,
      pageId,
      oldFilePath,
    })
    .onConflictDoUpdate({
      target: [pageSlugHistory.workspaceId, pageSlugHistory.oldFilePath],
      set: { pageId },
    });
}

function getBackend(workspace: {
  storageBackend: string;
  gitRepoPath: string | null;
  s3Prefix: string | null;
}): StorageBackend {
  return createWorkspaceStorageBackend(workspace);
}

function flattenTreeFiles(nodes: TreeNode[]): string[] {
  const files: string[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      files.push(node.path);
    } else if (node.children) {
      files.push(...flattenTreeFiles(node.children));
    }
  }
  return files;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function resolveUniquePageFilePath(
  workspaceId: string,
  currentFilePath: string,
  newTitle: string
): Promise<string> {
  const dir = currentFilePath.substring(0, currentFilePath.lastIndexOf('/'));
  const baseSlug = slugify(newTitle) || 'untitled';
  let newFilePath = `${dir}/${baseSlug}.md`;

  // Deduplicate against all workspace rows (including soft-deleted rows,
  // matching the non-partial unique index) before writing to storage.
  if (newFilePath !== currentFilePath) {
    const [existing] = await withWorkspace(workspaceId, async (db) => {
      return db
        .select({ id: pages.id })
        .from(pages)
        .where(
          and(
            eq(pages.filePath, newFilePath),
            eq(pages.workspaceId, workspaceId)
          )
        )
        .limit(1);
    });

    if (existing) {
      let counter = 2;
      let candidatePath = `${dir}/${baseSlug}-${counter}.md`;
      while (true) {
        const [conflict] = await withWorkspace(workspaceId, async (db) => {
          return db
            .select({ id: pages.id })
            .from(pages)
            .where(
              and(
                eq(pages.filePath, candidatePath),
                eq(pages.workspaceId, workspaceId)
              )
            )
            .limit(1);
        });
        if (!conflict) break;
        counter++;
        candidatePath = `${dir}/${baseSlug}-${counter}.md`;
      }
      newFilePath = candidatePath;
    }
  }

  return newFilePath;
}

function applyFallbackAuthor<T extends { authors?: string[] }>(
  frontmatter: T,
  fallbackAuthorLabel: string | null | undefined
): T {
  const existingAuthors = (frontmatter.authors ?? []).filter(
    (name) => typeof name === 'string' && name.trim().length > 0
  );
  if (existingAuthors.length > 0 || !fallbackAuthorLabel) {
    return frontmatter;
  }

  return {
    ...frontmatter,
    authors: [fallbackAuthorLabel],
  };
}

async function resolveFrontmatterWithFallbackAuthor<
  T extends { authors?: string[] },
>(
  workspaceId: string,
  frontmatter: T,
  lastModifiedBy: string | null | undefined
): Promise<T> {
  const existingAuthors = (frontmatter.authors ?? []).filter(
    (name) => typeof name === 'string' && name.trim().length > 0
  );
  if (existingAuthors.length > 0 || !lastModifiedBy) {
    return frontmatter;
  }

  const authorLabel = await withWorkspace(workspaceId, async (db) => {
    const [modifier] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, lastModifiedBy))
      .limit(1);
    return modifier?.name?.trim() || modifier?.email?.trim() || null;
  });

  return applyFallbackAuthor(frontmatter, authorLabel);
}

function getActor(
  user: { id?: string; name?: string | null; email?: string | null } | null
) {
  if (!user?.id) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'You must be logged in to perform this action',
    });
  }

  return {
    id: user.id,
    name: user.name ?? user.email ?? 'Unknown',
    email: user.email ?? '',
  };
}

// ─── Router ─────────────────────────────────────────────────────────────────

export const pageRouter = router({
  list: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), spaceId: z.string().uuid() })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const { space, hasFullSpaceAccess, grantedPageIds } =
        await requireSpaceNavigationAccess({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          spaceId: input.spaceId,
        });

      return withWorkspace(ctx.workspace.id, async (db) => {
        const conditions = [
          eq(pages.workspaceId, ctx.workspace.id),
          eq(pages.spaceId, space.id),
          isNull(pages.deletedAt),
        ];

        if (!hasFullSpaceAccess) {
          if (grantedPageIds.length === 0) return [];
          conditions.push(inArray(pages.id, grantedPageIds));
        }

        return db
          .select({
            id: pages.id,
            title: pages.title,
            filePath: pages.filePath,
            parentPageId: pages.parentPageId,
            sortOrder: pages.sortOrder,
            lastModifiedAt: pages.lastModifiedAt,
          })
          .from(pages)
          .where(and(...conditions))
          .orderBy(pages.sortOrder);
      });
    }),

  get: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const { page, effectiveLevel } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'view_page',
      });

      const backend = getBackend(ctx.workspace);
      const raw = await backend.readFile(page.filePath);
      const parsed = parsePage(raw.toString('utf-8'));
      const frontmatter = await resolveFrontmatterWithFallbackAuthor(
        ctx.workspace.id,
        parsed.frontmatter,
        page.lastModifiedBy
      );

      return {
        ...page,
        content: parsed.content,
        frontmatter,
        effectiveLevel,
        canEdit: canPerformAction(effectiveLevel, 'edit_page'),
        canDelete: canPerformAction(effectiveLevel, 'delete_page'),
        canManageSharing: canManageSharing(userRole, effectiveLevel),
        canPublish: canPublishPage(userRole),
      };
    }),

  getByPath: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid(), filePath: z.string() }))
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user!.id!;

      const withoutExt = input.filePath.replace(/\.md$/, '');
      const segments = withoutExt.split('/').filter(Boolean);
      const isHierarchicalCandidate = segments.length > 2;
      const spaceSlug = isHierarchicalCandidate ? segments[0]! : null;
      const intermediateSlugs = isHierarchicalCandidate
        ? segments.slice(1, -1)
        : [];
      const leafSlug = isHierarchicalCandidate
        ? segments[segments.length - 1]!
        : null;

      const commentCountExpr = sql<number>`(
        SELECT count(*)::int
        FROM ${comments}
        WHERE ${comments.workspaceId} = ${pages.workspaceId}
          AND ${comments.pageId} = ${pages.id}
          AND ${comments.deletedAt} IS NULL
      )`;

      const resolved = await withWorkspace(ctx.workspace.id, async (db) => {
        const formatFallbackAuthor = (
          name: string | null,
          email: string | null
        ) => name?.trim() || email?.trim() || null;

        // 1 & 2. Direct path and optional hierarchical candidate in one query
        const pathCondition =
          isHierarchicalCandidate && spaceSlug && leafSlug
            ? or(
                eq(pages.filePath, input.filePath),
                and(
                  eq(spaces.slug, spaceSlug),
                  eq(
                    pages.filePath,
                    sql`${spaces.gitPath} || '/' || ${leafSlug} || '.md'`
                  )
                )
              )
            : eq(pages.filePath, input.filePath);

        const candidateRows = await db
          .select({
            page: pages,
            space: spaces,
            modifierName: users.name,
            modifierEmail: users.email,
            spaceRole: spaceMembers.role,
            commentCount: commentCountExpr,
          })
          .from(pages)
          .innerJoin(
            spaces,
            and(
              eq(pages.spaceId, spaces.id),
              eq(spaces.workspaceId, ctx.workspace.id)
            )
          )
          .leftJoin(users, eq(pages.lastModifiedBy, users.id))
          .leftJoin(
            spaceMembers,
            and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.spaceId, spaces.id),
              eq(spaceMembers.userId, userId)
            )
          )
          .where(
            and(
              eq(pages.workspaceId, ctx.workspace.id),
              isNull(pages.deletedAt),
              pathCondition
            )
          );

        // 1. Direct path match
        const directRow = candidateRows.find(
          (row) => row.page.filePath === input.filePath
        );
        if (directRow) {
          const allAncestors = await getPageAncestors(
            db,
            ctx.workspace.id,
            directRow.page.id,
            directRow.page.parentPageId
          );
          try {
            const { effectiveLevel, visibleAncestors } =
              await authorizePageWithAncestors(db, {
                workspaceId: ctx.workspace.id,
                userId,
                userRole,
                pageId: directRow.page.id,
                spaceVisibility: directRow.space.visibility,
                spaceRole: (directRow.spaceRole as SpaceRole | null) ?? null,
                ancestors: allAncestors,
                action: 'view_page',
              });
            return {
              page: directRow.page,
              space: directRow.space,
              effectiveLevel,
              ancestors: visibleAncestors.map((anc) => ({
                id: anc.id,
                title: anc.title,
                filePath: anc.filePath,
              })),
              commentCount: Number(directRow.commentCount ?? 0),
              fallbackAuthorLabel: formatFallbackAuthor(
                directRow.modifierName,
                directRow.modifierEmail
              ),
            };
          } catch (err) {
            if (!(err instanceof TRPCError) || err.code !== 'NOT_FOUND') {
              throw err;
            }
          }
        }

        // 2. Hierarchical URL resolution (e.g. "space/parent/child.md")
        if (isHierarchicalCandidate && spaceSlug) {
          const hierarchicalRow = candidateRows.find(
            (row) =>
              row.page.filePath !== input.filePath &&
              row.space.slug === spaceSlug
          );
          if (hierarchicalRow) {
            const allAncestors = await getPageAncestors(
              db,
              ctx.workspace.id,
              hierarchicalRow.page.id,
              hierarchicalRow.page.parentPageId
            );
            const ancestorSlugs = allAncestors.map((anc) =>
              path.posix.basename(anc.filePath, '.md')
            );
            if (
              ancestorSlugs.length === intermediateSlugs.length &&
              ancestorSlugs.every((s, idx) => s === intermediateSlugs[idx])
            ) {
              const { effectiveLevel, visibleAncestors } =
                await authorizePageWithAncestors(db, {
                  workspaceId: ctx.workspace.id,
                  userId,
                  userRole,
                  pageId: hierarchicalRow.page.id,
                  spaceVisibility: hierarchicalRow.space.visibility,
                  spaceRole:
                    (hierarchicalRow.spaceRole as SpaceRole | null) ?? null,
                  ancestors: allAncestors,
                  action: 'view_page',
                });
              return {
                page: hierarchicalRow.page,
                space: hierarchicalRow.space,
                effectiveLevel,
                ancestors: visibleAncestors.map((anc) => ({
                  id: anc.id,
                  title: anc.title,
                  filePath: anc.filePath,
                })),
                commentCount: Number(hierarchicalRow.commentCount ?? 0),
                fallbackAuthorLabel: formatFallbackAuthor(
                  hierarchicalRow.modifierName,
                  hierarchicalRow.modifierEmail
                ),
              };
            }
          }
        }

        // 3. Slug history resolution (stale post-rename URLs)
        const [historyRow] = await db
          .select({
            page: pages,
            space: spaces,
            modifierName: users.name,
            modifierEmail: users.email,
            spaceRole: spaceMembers.role,
            commentCount: commentCountExpr,
          })
          .from(pageSlugHistory)
          .innerJoin(
            pages,
            and(
              eq(pageSlugHistory.pageId, pages.id),
              eq(pages.workspaceId, ctx.workspace.id),
              isNull(pages.deletedAt)
            )
          )
          .innerJoin(
            spaces,
            and(
              eq(pages.spaceId, spaces.id),
              eq(spaces.workspaceId, ctx.workspace.id)
            )
          )
          .leftJoin(users, eq(pages.lastModifiedBy, users.id))
          .leftJoin(
            spaceMembers,
            and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.spaceId, spaces.id),
              eq(spaceMembers.userId, userId)
            )
          )
          .where(
            and(
              eq(pageSlugHistory.workspaceId, ctx.workspace.id),
              eq(pageSlugHistory.oldFilePath, input.filePath)
            )
          )
          .limit(1);

        if (!historyRow) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Page not found' });
        }

        const allAncestors = await getPageAncestors(
          db,
          ctx.workspace.id,
          historyRow.page.id,
          historyRow.page.parentPageId
        );
        const { effectiveLevel, visibleAncestors } =
          await authorizePageWithAncestors(db, {
            workspaceId: ctx.workspace.id,
            userId,
            userRole,
            pageId: historyRow.page.id,
            spaceVisibility: historyRow.space.visibility,
            spaceRole: (historyRow.spaceRole as SpaceRole | null) ?? null,
            ancestors: allAncestors,
            action: 'view_page',
          });

        return {
          page: historyRow.page,
          space: historyRow.space,
          effectiveLevel,
          ancestors: visibleAncestors.map((anc) => ({
            id: anc.id,
            title: anc.title,
            filePath: anc.filePath,
          })),
          commentCount: Number(historyRow.commentCount ?? 0),
          fallbackAuthorLabel: formatFallbackAuthor(
            historyRow.modifierName,
            historyRow.modifierEmail
          ),
        };
      });

      const {
        page,
        space,
        effectiveLevel,
        ancestors,
        commentCount,
        fallbackAuthorLabel,
      } = resolved;

      // Read markdown content from storage outside the DB transaction
      const backend = getBackend(ctx.workspace);
      const raw = await backend.readFile(page.filePath);
      const parsed = parsePage(raw.toString('utf-8'));
      const frontmatter = applyFallbackAuthor(
        parsed.frontmatter,
        fallbackAuthorLabel
      );

      return {
        ...page,
        canonicalFilePath: page.filePath,
        spaceName: space.name,
        ancestors,
        commentCount,
        content: parsed.content,
        frontmatter,
        effectiveLevel,
        canEdit: canPerformAction(effectiveLevel, 'edit_page'),
        canDelete: canPerformAction(effectiveLevel, 'delete_page'),
        canManageSharing: canManageSharing(userRole, effectiveLevel),
        canPublish: canPublishPage(userRole),
      };
    }),

  getFilePathById: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'view_page',
      });
      return { filePath: page.filePath, title: page.title };
    }),

  searchByTitle: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        query: z.string().max(200),
        limit: z.number().int().min(1).max(20).default(10),
        excludePageId: z.string().uuid().optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const trimmed = input.query.trim();
      return withWorkspace(ctx.workspace.id, async (db) => {
        const accessFilter = await buildAccessiblePagesFilter(db, {
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
        });
        if (!accessFilter.allowed) {
          return [];
        }

        const conditions = [
          eq(pages.workspaceId, ctx.workspace.id),
          isNull(pages.deletedAt),
        ];
        if (accessFilter.condition) {
          conditions.push(accessFilter.condition);
        }
        if (trimmed.length > 0) {
          const escaped = trimmed.replace(/[\\%_]/g, '\\$&');
          conditions.push(
            sql`${pages.title} ILIKE ${'%' + escaped + '%'} ESCAPE '\\'`
          );
        }
        if (input.excludePageId) {
          conditions.push(sql`${pages.id} <> ${input.excludePageId}`);
        }

        return db
          .select({
            id: pages.id,
            title: pages.title,
            filePath: pages.filePath,
            spaceName: spaces.name,
          })
          .from(pages)
          .innerJoin(spaces, eq(pages.spaceId, spaces.id))
          .where(and(...conditions))
          .orderBy(pages.title)
          .limit(input.limit);
      });
    }),

  create: workspaceProcedure
    .input(createPageSchema.extend({ workspaceId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = getActor(ctx.user);

      let space;
      if (input.parentPageId) {
        const parent = await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: input.parentPageId,
          action: 'edit_page',
        });

        if (parent.space.id !== input.spaceId) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Parent page must belong to the same space',
          });
        }
        space = parent.space;
      } else {
        ({ space } = await requireSpaceAccess({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          spaceId: input.spaceId,
          action: 'edit_page',
        }));
      }

      // Generate a unique filePath — append -2, -3, etc. if slug already exists
      const baseSlug = slugify(input.title) || 'untitled';
      let filePath = `${space.gitPath}/${baseSlug}.md`;
      const existingPaths = await withWorkspace(
        ctx.workspace.id,
        async (db) => {
          const rows = await db
            .select({ filePath: pages.filePath })
            .from(pages)
            .where(eq(pages.workspaceId, ctx.workspace.id));
          return new Set(rows.map((r) => r.filePath));
        }
      );

      if (existingPaths.has(filePath)) {
        let counter = 2;
        while (
          existingPaths.has(`${space.gitPath}/${baseSlug}-${counter}.md`)
        ) {
          counter++;
        }
        filePath = `${space.gitPath}/${baseSlug}-${counter}.md`;
      }

      // Serialize content with frontmatter
      const serialized = serializePage(
        {
          title: input.title,
          authors: [actor.name ?? actor.email ?? 'Unknown'],
        },
        input.content
      );

      // Write to storage backend
      const backend = getBackend(ctx.workspace);
      const revision = await backend.writeFile(
        filePath,
        Buffer.from(serialized, 'utf-8'),
        {
          authorId: actor.id,
          authorName: actor.name ?? actor.email ?? 'Unknown',
          authorEmail: actor.email ?? '',
          message: `Create page: ${input.title}`,
        }
      );

      const emitter = createEventEmitter(ctx.workspace.id);

      // Insert page record into DB
      const page = await withWorkspace(ctx.workspace.id, async (db) => {
        const createdRows = await db
          .insert(pages)
          .values({
            workspaceId: ctx.workspace.id,
            spaceId: input.spaceId,
            parentPageId: input.parentPageId ?? null,
            filePath,
            title: input.title,
            lastRevisionId: revision.id,
            lastModifiedAt: new Date(),
            lastModifiedBy: actor.id,
            contentTsv: sql`to_tsvector('english', ${input.title} || ' ' || ${input.content})`,
            contentPlain: stripMarkdownForExcerpt(input.content),
          })
          .returning();
        if (!Array.isArray(createdRows)) {
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Failed to create page',
          });
        }
        return createdRows[0];
      });

      emitter.emit({
        type: 'page.created',
        data: {
          id: page.id,
          title: page.title,
          spaceId: input.spaceId,
          filePath,
        },
      });
      emitter.flush();

      return page;
    }),

  update: workspaceProcedure
    .input(
      z
        .object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
        .merge(updatePageSchema)
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = getActor(ctx.user);
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'edit_page',
      });

      const updateEmitter = createEventEmitter(ctx.workspace.id);
      const newTitle = input.title ?? page.title;
      const backend = getBackend(ctx.workspace);

      // Read existing frontmatter to preserve authors, created, tags
      const existingRaw = await backend.readFile(page.filePath);
      const existingParsed = parsePage(existingRaw.toString('utf-8'));
      const existingFm = existingParsed.frontmatter;

      const commitMeta = {
        authorId: actor.id,
        authorName: actor.name ?? actor.email ?? 'Unknown',
        authorEmail: actor.email ?? '',
        message: `Update page: ${newTitle}`,
      };

      // Compute new filePath if title changed
      const titleChanged = input.title && input.title !== page.title;
      const newFilePath = titleChanged
        ? await resolveUniquePageFilePath(
            ctx.workspace.id,
            page.filePath,
            newTitle
          )
        : page.filePath;

      // If filePath changed, move the file first, then write new content
      let revision;
      if (titleChanged && newFilePath !== page.filePath) {
        // Move file (rename)
        await backend.moveFile(page.filePath, newFilePath, {
          ...commitMeta,
          message: `Rename: ${page.title} → ${newTitle}`,
        });
        // Write updated content to new path
        const serialized = serializePage(
          { ...existingFm, title: newTitle },
          input.content
        );
        revision = await backend.writeFile(
          newFilePath,
          Buffer.from(serialized, 'utf-8'),
          commitMeta
        );
      } else {
        // Just write content at same path
        const serialized = serializePage(
          { ...existingFm, title: newTitle },
          input.content
        );
        revision = await backend.writeFile(
          page.filePath,
          Buffer.from(serialized, 'utf-8'),
          commitMeta
        );
      }

      // Update DB record (including filePath if it changed)
      const updated = await withWorkspace(ctx.workspace.id, async (db) => {
        const [result] = await db
          .update(pages)
          .set({
            title: newTitle,
            filePath: newFilePath,
            lastRevisionId: revision.id,
            lastModifiedAt: new Date(),
            lastModifiedBy: actor.id,
            contentTsv: sql`to_tsvector('english', ${newTitle} || ' ' || ${input.content})`,
            contentPlain: stripMarkdownForExcerpt(input.content),
          })
          .where(
            and(
              eq(pages.id, input.pageId),
              eq(pages.workspaceId, ctx.workspace.id)
            )
          )
          .returning();

        if (newFilePath !== page.filePath) {
          await recordSlugHistory(
            db,
            ctx.workspace.id,
            page.id,
            page.filePath,
            newFilePath
          );
        }

        return result;
      });

      updateEmitter.emit({
        type: 'page.updated',
        data: { id: updated.id, title: newTitle },
      });
      updateEmitter.flush();

      await revalidatePublishedSlugsForPage(input.pageId);

      return updated;
    }),

  rename: workspaceProcedure
    .input(
      z
        .object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
        .merge(renamePageSchema)
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = getActor(ctx.user);
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'edit_page',
      });

      const newTitle = input.title;
      if (newTitle === page.title) {
        return page;
      }

      const renameEmitter = createEventEmitter(ctx.workspace.id);
      const backend = getBackend(ctx.workspace);

      // Read existing file to preserve frontmatter metadata and body content
      const existingRaw = await backend.readFile(page.filePath);
      const existingParsed = parsePage(existingRaw.toString('utf-8'));
      const existingFm = existingParsed.frontmatter;
      const preservedContent = existingParsed.content;

      const commitMeta = {
        authorId: actor.id,
        authorName: actor.name ?? actor.email ?? 'Unknown',
        authorEmail: actor.email ?? '',
        message: `Rename: ${page.title} → ${newTitle}`,
      };

      const newFilePath = await resolveUniquePageFilePath(
        ctx.workspace.id,
        page.filePath,
        newTitle
      );

      const serialized = serializePage(
        { ...existingFm, title: newTitle },
        preservedContent
      );

      let revision;
      if (newFilePath !== page.filePath) {
        await backend.moveFile(page.filePath, newFilePath, commitMeta);
        revision = await backend.writeFile(
          newFilePath,
          Buffer.from(serialized, 'utf-8'),
          commitMeta
        );
      } else {
        revision = await backend.writeFile(
          page.filePath,
          Buffer.from(serialized, 'utf-8'),
          commitMeta
        );
      }

      const updated = await withWorkspace(ctx.workspace.id, async (db) => {
        const [result] = await db
          .update(pages)
          .set({
            title: newTitle,
            filePath: newFilePath,
            lastRevisionId: revision.id,
            lastModifiedAt: new Date(),
            lastModifiedBy: actor.id,
            contentTsv: sql`to_tsvector('english', ${newTitle} || ' ' || ${preservedContent})`,
            contentPlain: stripMarkdownForExcerpt(preservedContent),
          })
          .where(
            and(
              eq(pages.id, input.pageId),
              eq(pages.workspaceId, ctx.workspace.id)
            )
          )
          .returning();

        if (newFilePath !== page.filePath) {
          await recordSlugHistory(
            db,
            ctx.workspace.id,
            page.id,
            page.filePath,
            newFilePath
          );
        }

        return result;
      });

      renameEmitter.emit({
        type: 'page.updated',
        data: { id: updated.id, title: newTitle },
      });
      renameEmitter.flush();

      await revalidatePublishedSlugsForPage(input.pageId);

      return updated;
    }),

  delete: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = getActor(ctx.user);
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: actor.id,
        userRole,
        pageId: input.pageId,
        action: 'delete_page',
      });

      const updated = await withWorkspace(ctx.workspace.id, async (db) => {
        const [result] = await db
          .update(pages)
          .set({ deletedAt: new Date() })
          .where(
            and(
              eq(pages.id, page.id),
              eq(pages.workspaceId, ctx.workspace.id),
              isNull(pages.deletedAt)
            )
          )
          .returning();

        if (!result) {
          return undefined;
        }

        await db
          .update(pages)
          .set({ parentPageId: result.parentPageId })
          .where(
            and(
              eq(pages.workspaceId, ctx.workspace.id),
              eq(pages.parentPageId, result.id),
              isNull(pages.deletedAt)
            )
          );

        return result;
      });

      if (!updated) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Page not found' });
      }

      const deleteEmitter = createEventEmitter(ctx.workspace.id);
      deleteEmitter.emit({
        type: 'page.deleted',
        data: { id: page.id, title: page.title },
      });
      deleteEmitter.flush();

      await revalidatePublishedSlugsForPage(page.id);

      return { success: true };
    }),

  move: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
        parentPageId: z.string().uuid().nullable().optional(),
        spaceId: z.string().uuid().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = getActor(ctx.user);
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'edit_page',
      });

      const updates: Record<string, unknown> = {};
      let targetSpaceId = input.spaceId ?? page.spaceId;

      if (input.parentPageId === page.id) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'A page cannot be nested under itself',
        });
      }

      if (input.parentPageId !== undefined) {
        updates.parentPageId = input.parentPageId ?? null;
      }

      if (input.parentPageId) {
        const parent = await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: input.parentPageId,
          action: 'edit_page',
        });

        if (input.spaceId && parent.page.spaceId !== input.spaceId) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Parent page must belong to the target space',
          });
        }

        // Prevent nesting a page under any of its own descendants (avoids cycles)
        const createsCycle = await withWorkspace(
          ctx.workspace.id,
          async (db) => {
            const result = await db.execute(sql`
              WITH RECURSIVE ancestors AS (
                SELECT id, parent_page_id, ARRAY[id] AS path, 0 AS depth
                FROM pages
                WHERE id = ${input.parentPageId}
                  AND workspace_id = ${ctx.workspace.id}
                UNION ALL
                SELECT p.id, p.parent_page_id, a.path || p.id, a.depth + 1
                FROM pages p
                JOIN ancestors a ON a.parent_page_id = p.id
                WHERE p.workspace_id = ${ctx.workspace.id}
                  AND NOT (p.id = ANY(a.path))
                  AND a.depth < 100
              )
              SELECT 1 FROM ancestors WHERE id = ${page.id} LIMIT 1
            `);
            return result.rows.length > 0;
          }
        );

        if (createsCycle) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot move a page under one of its own descendants',
          });
        }

        targetSpaceId = parent.page.spaceId;
      }

      const { space: targetSpace } = await requireSpaceAccess({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        spaceId: targetSpaceId,
        action: 'edit_page',
      });

      // If moving to a different space, cascade across all descendants,
      // deduplicate target paths against all workspace pages (incl. soft-deleted),
      // and relocate .attachments/<pageId>/* files + DB records.
      if (targetSpace.id !== page.spaceId) {
        const { movedPages, usedPaths, attachmentRows } = await withWorkspace(
          ctx.workspace.id,
          async (db) => {
            const subtreeResult = await db.execute(sql`
              WITH RECURSIVE subtree AS (
                SELECT id, file_path, ARRAY[id] AS path, 0 AS depth
                FROM pages
                WHERE id = ${page.id}
                  AND workspace_id = ${ctx.workspace.id}
                  AND deleted_at IS NULL
                UNION ALL
                SELECT p.id, p.file_path, s.path || p.id, s.depth + 1
                FROM pages p
                JOIN subtree s ON p.parent_page_id = s.id
                WHERE p.workspace_id = ${ctx.workspace.id}
                  AND p.deleted_at IS NULL
                  AND NOT (p.id = ANY(s.path))
                  AND s.depth < 100
              )
              SELECT id, file_path
              FROM subtree
              ORDER BY depth ASC
            `);

            const subtreeRows = (
              subtreeResult.rows as Array<{ id: string; file_path: string }>
            ).map((row) => ({
              id: row.id,
              filePath: row.file_path,
            }));

            const normalizedSubtree =
              subtreeRows.length > 0
                ? subtreeRows
                : [{ id: page.id, filePath: page.filePath }];

            const allPathRows = await db
              .select({ filePath: pages.filePath })
              .from(pages)
              .where(eq(pages.workspaceId, ctx.workspace.id));

            const movedPageIds = normalizedSubtree.map((row) => row.id);
            const attRows =
              movedPageIds.length > 0
                ? await db
                    .select({
                      id: attachments.id,
                      pageId: attachments.pageId,
                      filePath: attachments.filePath,
                    })
                    .from(attachments)
                    .where(
                      and(
                        eq(attachments.workspaceId, ctx.workspace.id),
                        inArray(attachments.pageId, movedPageIds)
                      )
                    )
                : [];

            return {
              movedPages: normalizedSubtree,
              usedPaths: new Set(allPathRows.map((r) => r.filePath)),
              attachmentRows: attRows,
            };
          }
        );

        const pageMovePlan = movedPages.map((moved) => {
          const fileName = path.posix.basename(moved.filePath);
          let candidate = `${targetSpace.gitPath}/${fileName}`;
          if (usedPaths.has(candidate)) {
            const stem = fileName.replace(/\.md$/, '');
            let counter = 2;
            while (
              usedPaths.has(`${targetSpace.gitPath}/${stem}-${counter}.md`)
            ) {
              counter++;
            }
            candidate = `${targetSpace.gitPath}/${stem}-${counter}.md`;
          }
          usedPaths.add(candidate);
          return {
            id: moved.id,
            oldFilePath: moved.filePath,
            newFilePath: candidate,
          };
        });

        const pagePlanById = new Map(pageMovePlan.map((m) => [m.id, m]));
        const backend = getBackend(ctx.workspace);
        const commitMeta = {
          authorId: actor.id,
          authorName: actor.name ?? actor.email ?? 'Unknown',
          authorEmail: actor.email ?? '',
          message: `Move page to ${targetSpace.name}`,
        };

        // Move markdown files for root and all descendants
        for (const moved of pageMovePlan) {
          if (moved.oldFilePath !== moved.newFilePath) {
            await backend.moveFile(
              moved.oldFilePath,
              moved.newFilePath,
              commitMeta
            );
          }
        }

        // Relocate `.attachments/<movedPageId>/*` in storage and track DB updates
        const movedStorageAttachmentPaths = new Set<string>();
        const attachmentDbUpdates: Array<{ id: string; newFilePath: string }> =
          [];

        for (const att of attachmentRows) {
          if (!att.pageId) continue;
          const pageEntry = pagePlanById.get(att.pageId);
          if (!pageEntry) continue;

          const newPageDir = path.posix.dirname(pageEntry.newFilePath);
          const baseName = path.posix.basename(att.filePath);
          const newAttPath = `${newPageDir}/.attachments/${att.pageId}/${baseName}`;

          if (att.filePath !== newAttPath) {
            if (await backend.fileExists(att.filePath)) {
              await backend.moveFile(att.filePath, newAttPath, commitMeta);
              movedStorageAttachmentPaths.add(att.filePath);
            }
            attachmentDbUpdates.push({ id: att.id, newFilePath: newAttPath });
          }
        }

        // Also sweep any storage files under `<oldPageDir>/.attachments/<movedPageId>/`
        // that were not already moved via DB attachment rows.
        for (const moved of pageMovePlan) {
          const oldPageDir = path.posix.dirname(moved.oldFilePath);
          const newPageDir = path.posix.dirname(moved.newFilePath);
          const oldAttDir = `${oldPageDir}/.attachments/${moved.id}`;
          const newAttDir = `${newPageDir}/.attachments/${moved.id}`;
          if (oldAttDir === newAttDir) continue;

          const treeNodes = await backend.listTree(oldAttDir).catch(() => []);
          for (const oldPath of flattenTreeFiles(treeNodes)) {
            if (movedStorageAttachmentPaths.has(oldPath)) continue;
            const relFile = oldPath.startsWith(`${oldAttDir}/`)
              ? oldPath.slice(oldAttDir.length + 1)
              : path.posix.basename(oldPath);
            const newPath = `${newAttDir}/${relFile}`;
            if (oldPath !== newPath) {
              await backend.moveFile(oldPath, newPath, commitMeta);
              movedStorageAttachmentPaths.add(oldPath);
            }
          }
        }

        const rootMove = pagePlanById.get(page.id)!;
        const updated = await withWorkspace(ctx.workspace.id, async (db) => {
          const [rootUpdated] = await db
            .update(pages)
            .set({
              ...updates,
              spaceId: targetSpace.id,
              filePath: rootMove.newFilePath,
            })
            .where(
              and(
                eq(pages.id, input.pageId),
                eq(pages.workspaceId, ctx.workspace.id)
              )
            )
            .returning();

          for (const moved of pageMovePlan) {
            if (moved.id === page.id) continue;
            await db
              .update(pages)
              .set({
                spaceId: targetSpace.id,
                filePath: moved.newFilePath,
              })
              .where(
                and(
                  eq(pages.id, moved.id),
                  eq(pages.workspaceId, ctx.workspace.id)
                )
              );
          }

          for (const moved of pageMovePlan) {
            if (moved.oldFilePath !== moved.newFilePath) {
              await recordSlugHistory(
                db,
                ctx.workspace.id,
                moved.id,
                moved.oldFilePath,
                moved.newFilePath
              );
            }
          }

          for (const attUpdate of attachmentDbUpdates) {
            await db
              .update(attachments)
              .set({ filePath: attUpdate.newFilePath })
              .where(
                and(
                  eq(attachments.id, attUpdate.id),
                  eq(attachments.workspaceId, ctx.workspace.id)
                )
              );
          }

          return rootUpdated;
        });

        await Promise.all(
          pageMovePlan.map((moved) => revalidatePublishedSlugsForPage(moved.id))
        );

        return updated;
      } else if (input.spaceId && input.spaceId !== page.spaceId) {
        updates.spaceId = input.spaceId;
      }

      if (Object.keys(updates).length === 0) {
        return page;
      }

      const updated = await withWorkspace(ctx.workspace.id, async (db) => {
        const [result] = await db
          .update(pages)
          .set(updates)
          .where(
            and(
              eq(pages.id, input.pageId),
              eq(pages.workspaceId, ctx.workspace.id)
            )
          )
          .returning();
        return result;
      });

      await revalidatePublishedSlugsForPage(page.id);

      return updated;
    }),

  history: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'view_page',
      });

      const backend = getBackend(ctx.workspace);
      const pagination =
        input.limit !== undefined || input.offset !== undefined
          ? { limit: input.limit, offset: input.offset }
          : undefined;
      return backend.listRevisions(page.filePath, pagination);
    }),

  historyContent: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
        revisionId: z
          .string()
          .min(1)
          .max(255)
          .regex(/^[a-f0-9]+$/, 'Invalid revision ID format'),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'view_page',
      });

      const backend = getBackend(ctx.workspace);
      const raw = await backend.readFileAtRevision(
        page.filePath,
        input.revisionId
      );
      const parsed = parsePage(raw.toString('utf-8'));

      return {
        content: parsed.content,
        frontmatter: parsed.frontmatter,
      };
    }),

  restore: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
        revisionId: z
          .string()
          .min(1)
          .max(255)
          .regex(/^[a-f0-9]+$/, 'Invalid revision ID format'),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = getActor(ctx.user);
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'edit_page',
      });

      // Read old content at revision
      const backend = getBackend(ctx.workspace);
      const oldContent = await backend.readFileAtRevision(
        page.filePath,
        input.revisionId
      );

      // Write it as a new version
      const revision = await backend.writeFile(page.filePath, oldContent, {
        authorId: actor.id,
        authorName: actor.name ?? actor.email ?? 'Unknown',
        authorEmail: actor.email ?? '',
        message: `Restore page "${page.title}" to revision ${input.revisionId}`,
      });

      // Update DB record
      const parsed = parsePage(oldContent.toString('utf-8'));
      const updated = await withWorkspace(ctx.workspace.id, async (db) => {
        const [result] = await db
          .update(pages)
          .set({
            title: parsed.frontmatter.title,
            lastRevisionId: revision.id,
            lastModifiedAt: new Date(),
            lastModifiedBy: actor.id,
            contentTsv: sql`to_tsvector('english', ${parsed.frontmatter.title} || ' ' || ${parsed.content})`,
            contentPlain: stripMarkdownForExcerpt(parsed.content),
          })
          .where(
            and(
              eq(pages.id, input.pageId),
              eq(pages.workspaceId, ctx.workspace.id)
            )
          )
          .returning();
        return result;
      });

      await revalidatePublishedSlugsForPage(input.pageId);
      await notifyCollabDocReset(ctx.workspace.id, page.filePath);

      return {
        ...updated,
        content: parsed.content,
        frontmatter: parsed.frontmatter,
      };
    }),

  reorder: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageIds: z.array(z.string().uuid()).max(500),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      await requirePageAccessByIds({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageIds: input.pageIds,
        action: 'edit_page',
      });

      await withWorkspace(ctx.workspace.id, async (db) => {
        const updates = input.pageIds.map((pageId, index) =>
          db
            .update(pages)
            .set({ sortOrder: index })
            .where(
              and(eq(pages.id, pageId), eq(pages.workspaceId, ctx.workspace.id))
            )
        );
        await Promise.all(updates);
      });

      return { success: true };
    }),
});
