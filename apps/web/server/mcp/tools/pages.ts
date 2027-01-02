import { and, eq, isNull, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { pages, PAGE_METADATA_COLUMNS } from '@nogaps/db';
import { stripMarkdownForExcerpt } from '@nogaps/markdown';

import {
  buildAccessiblePagesFilter,
  requirePageAccessById,
  requireSpaceAccess,
} from '@/server/access';
import { notifyCollabDocReset } from '@/server/collab-reset';
import { revalidatePublishedSlugsForPage } from '@/server/published-revalidation';
import { applyPagePatches } from '../patch';
import {
  errorText,
  jsonText,
  runWithWorkspace,
  runWithWorkspaceSession,
  slugifyTitle,
  type McpServer,
} from '../runtime';

function formatAccessError(error: unknown, fallback: string): string {
  if (error instanceof TRPCError) {
    return error.message;
  }
  return fallback;
}

export function registerPageTools(server: McpServer) {
  server.registerTool(
    'list_pages',
    {
      title: 'List pages',
      description:
        'List all accessible pages in the current workspace, optionally filtered by space. Returns metadata only — use get_page for content.',
      inputSchema: z.object({
        spaceId: z
          .string()
          .uuid()
          .optional()
          .describe('Filter to pages in this space'),
        parentPageId: z
          .string()
          .uuid()
          .optional()
          .describe('Filter to direct children of this parent page'),
        limit: z.number().int().min(1).max(500).default(200),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ spaceId, parentPageId, limit }, { http }) =>
      runWithWorkspace(
        http?.authInfo,
        async ({ db, workspaceId, userId, userRole }) => {
          const accessFilter = await buildAccessiblePagesFilter(db, {
            workspaceId,
            userId,
            userRole,
            spaceId,
          });

          if (!accessFilter.allowed) {
            return spaceId ? errorText('Space not found') : jsonText([]);
          }

          const conditions = [
            eq(pages.workspaceId, workspaceId),
            isNull(pages.deletedAt),
          ];
          if (accessFilter.condition) conditions.push(accessFilter.condition);
          if (parentPageId)
            conditions.push(eq(pages.parentPageId, parentPageId));

          const rows = await db
            .select({
              id: pages.id,
              spaceId: pages.spaceId,
              parentPageId: pages.parentPageId,
              filePath: pages.filePath,
              title: pages.title,
              sortOrder: pages.sortOrder,
              lastModifiedAt: pages.lastModifiedAt,
              createdAt: pages.createdAt,
            })
            .from(pages)
            .where(and(...conditions))
            .orderBy(pages.sortOrder)
            .limit(limit);

          return jsonText(rows);
        }
      )
  );

  server.registerTool(
    'get_page',
    {
      title: 'Get page',
      description:
        'Fetch a single page including its full markdown content and frontmatter.',
      inputSchema: z.object({
        id: z.string().uuid(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }, { http }) =>
      runWithWorkspaceSession(
        http?.authInfo,
        async ({
          workspaceId,
          userId,
          userRole,
          withDb,
          getWorkspace,
          storage,
        }) => {
          const lookup = await withDb(async (db) => {
            const workspace = await getWorkspace(db);
            try {
              const { page } = await requirePageAccessById({
                workspaceId,
                userId,
                userRole,
                pageId: id,
                action: 'view_page',
              });
              return { ok: true as const, page, workspace };
            } catch (error) {
              return {
                ok: false as const,
                error: errorText(formatAccessError(error, 'Page not found')),
              };
            }
          });
          if (!lookup.ok) return lookup.error;

          const { page, workspace } = lookup;
          const { parsePage } = await import('@nogaps/markdown');
          const raw = await storage(workspace).readFile(page.filePath);
          const parsed = parsePage(raw.toString('utf-8'));

          return jsonText({
            id: page.id,
            spaceId: page.spaceId,
            parentPageId: page.parentPageId,
            title: page.title,
            filePath: page.filePath,
            sortOrder: page.sortOrder,
            lastModifiedAt: page.lastModifiedAt,
            createdAt: page.createdAt,
            frontmatter: parsed.frontmatter,
            content: parsed.content,
          });
        }
      )
  );

  server.registerTool(
    'create_page',
    {
      title: 'Create page',
      description:
        'Create a new page in the given space, optionally as a child of an existing page.',
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        spaceId: z.string().uuid(),
        parentPageId: z.string().uuid().optional(),
        content: z.string().max(2_000_000).default(''),
      }),
    },
    async ({ title, spaceId, parentPageId, content }, { http }) =>
      runWithWorkspaceSession(
        http?.authInfo,
        async ({
          workspaceId,
          userId,
          userName,
          userEmail,
          userRole,
          withDb,
          getWorkspace,
          storage,
          emit,
        }) => {
          const prep = await withDb(async (db) => {
            const workspace = await getWorkspace(db);
            let space;
            try {
              if (parentPageId) {
                const parent = await requirePageAccessById({
                  workspaceId,
                  userId,
                  userRole,
                  pageId: parentPageId,
                  action: 'edit_page',
                });
                if (parent.space.id !== spaceId) {
                  return {
                    ok: false as const,
                    error: errorText(
                      'Parent page must belong to the same space'
                    ),
                  };
                }
                space = parent.space;
              } else {
                ({ space } = await requireSpaceAccess({
                  workspaceId,
                  userId,
                  userRole,
                  spaceId,
                  action: 'edit_page',
                }));
              }
            } catch (error) {
              return {
                ok: false as const,
                error: errorText(
                  formatAccessError(error, 'Unable to authorize page creation')
                ),
              };
            }

            const baseSlug = slugifyTitle(title);
            let filePath = `${space.gitPath}/${baseSlug}.md`;
            const existingRows = await db
              .select({ filePath: pages.filePath })
              .from(pages)
              .where(eq(pages.workspaceId, workspaceId));
            const existingPaths = new Set(existingRows.map((r) => r.filePath));
            if (existingPaths.has(filePath)) {
              let counter = 2;
              while (
                existingPaths.has(`${space.gitPath}/${baseSlug}-${counter}.md`)
              ) {
                counter++;
              }
              filePath = `${space.gitPath}/${baseSlug}-${counter}.md`;
            }

            return { ok: true as const, filePath, workspace };
          });
          if (!prep.ok) return prep.error;

          const { filePath, workspace } = prep;
          const authorName = userName || 'MCP';
          const { serializePage } = await import('@nogaps/markdown');
          const serialized = serializePage(
            { title, authors: [authorName] },
            content
          );

          const revision = await storage(workspace).writeFile(
            filePath,
            Buffer.from(serialized, 'utf-8'),
            {
              authorId: userId,
              authorName,
              authorEmail: userEmail,
              message: `Create page: ${title}`,
            }
          );

          const page = await withDb(async (db) => {
            const [row] = await db
              .insert(pages)
              .values({
                workspaceId,
                spaceId,
                parentPageId: parentPageId ?? null,
                filePath,
                title,
                lastRevisionId: revision.id,
                lastModifiedAt: new Date(),
                lastModifiedBy: userId,
                contentTsv: sql`to_tsvector('english', ${title} || ' ' || ${content})`,
                contentPlain: stripMarkdownForExcerpt(content),
              })
              .returning(PAGE_METADATA_COLUMNS);
            return row;
          });

          emit({
            type: 'page.created',
            data: { id: page.id, title, spaceId, filePath },
          });

          return jsonText(page);
        }
      )
  );

  server.registerTool(
    'update_page',
    {
      title: 'Update page',
      description:
        'Update a page title and/or replace its full markdown content.',
      inputSchema: z.object({
        id: z.string().uuid(),
        title: z.string().min(1).max(200).optional(),
        content: z
          .string()
          .max(2_000_000)
          .optional()
          .describe('Full new markdown body (excluding frontmatter)'),
      }),
    },
    async ({ id, title, content }, { http }) =>
      runWithWorkspaceSession(
        http?.authInfo,
        async ({
          workspaceId,
          userId,
          userName,
          userEmail,
          userRole,
          withDb,
          getWorkspace,
          storage,
          emit,
        }) => {
          const lookup = await withDb(async (db) => {
            const workspace = await getWorkspace(db);
            try {
              const { page } = await requirePageAccessById({
                workspaceId,
                userId,
                userRole,
                pageId: id,
                action: 'edit_page',
              });
              return { ok: true as const, page, workspace };
            } catch (error) {
              return {
                ok: false as const,
                error: errorText(
                  formatAccessError(error, 'Unable to authorize page update')
                ),
              };
            }
          });
          if (!lookup.ok) return lookup.error;

          const { page, workspace } = lookup;
          const { parsePage, serializePage } = await import('@nogaps/markdown');
          const existingRaw = await storage(workspace).readFile(page.filePath);
          const existingParsed = parsePage(existingRaw.toString('utf-8'));

          const authorName = userName || 'MCP';
          const existingAuthors = existingParsed.frontmatter.authors ?? [];
          const nextAuthors =
            existingAuthors.length > 0 ? existingAuthors : [authorName];

          const newTitle = title ?? page.title;
          const newContent = content ?? existingParsed.content;
          const serialized = serializePage(
            {
              ...existingParsed.frontmatter,
              title: newTitle,
              authors: nextAuthors,
            },
            newContent
          );

          const revision = await storage(workspace).writeFile(
            page.filePath,
            Buffer.from(serialized, 'utf-8'),
            {
              authorId: userId,
              authorName,
              authorEmail: userEmail,
              message: `Update page: ${newTitle}`,
            }
          );

          const updated = await withDb(async (db) => {
            const [row] = await db
              .update(pages)
              .set({
                title: newTitle,
                lastRevisionId: revision.id,
                lastModifiedAt: new Date(),
                lastModifiedBy: userId,
                contentTsv: sql`to_tsvector('english', ${newTitle} || ' ' || ${newContent})`,
                contentPlain: stripMarkdownForExcerpt(newContent),
              })
              .where(and(eq(pages.id, id), eq(pages.workspaceId, workspaceId)))
              .returning(PAGE_METADATA_COLUMNS);
            return row;
          });

          await notifyCollabDocReset(workspaceId, page.filePath);
          await revalidatePublishedSlugsForPage(id);

          emit({
            type: 'page.updated',
            data: { id: updated.id, title: newTitle },
          });

          return jsonText(updated);
        }
      )
  );

  server.registerTool(
    'patch_page',
    {
      title: 'Patch page',
      description:
        'Apply one or more targeted exact-text replacements to a page without rewriting the full markdown body. Prefer this over update_page when editing specific sections or table rows. Fails atomically if any oldText is missing or ambiguous.',
      inputSchema: z.object({
        id: z.string().uuid(),
        edits: z
          .array(
            z.object({
              oldText: z
                .string()
                .min(1)
                .describe('Exact substring in the page markdown to replace'),
              newText: z
                .string()
                .describe('Replacement text (empty string to delete)'),
              replaceAll: z
                .boolean()
                .default(false)
                .describe(
                  'Replace every occurrence of oldText instead of requiring a unique match'
                ),
            })
          )
          .min(1)
          .max(50),
        title: z
          .string()
          .min(1)
          .max(200)
          .optional()
          .describe('Optional new page title'),
      }),
    },
    async ({ id, edits, title }, { http }) =>
      runWithWorkspaceSession(
        http?.authInfo,
        async ({
          workspaceId,
          userId,
          userName,
          userEmail,
          userRole,
          withDb,
          getWorkspace,
          storage,
          emit,
        }) => {
          const lookup = await withDb(async (db) => {
            const workspace = await getWorkspace(db);
            try {
              const { page } = await requirePageAccessById({
                workspaceId,
                userId,
                userRole,
                pageId: id,
                action: 'edit_page',
              });
              return { ok: true as const, page, workspace };
            } catch (error) {
              return {
                ok: false as const,
                error: errorText(
                  formatAccessError(error, 'Unable to authorize page patch')
                ),
              };
            }
          });
          if (!lookup.ok) return lookup.error;

          const { page, workspace } = lookup;
          const { parsePage, serializePage } = await import('@nogaps/markdown');
          const existingRaw = await storage(workspace).readFile(page.filePath);
          const existingParsed = parsePage(existingRaw.toString('utf-8'));

          const patched = applyPagePatches(existingParsed.content, edits);
          if (!patched.ok) {
            return errorText(patched.error);
          }

          const authorName = userName || 'MCP';
          const existingAuthors = existingParsed.frontmatter.authors ?? [];
          const nextAuthors =
            existingAuthors.length > 0 ? existingAuthors : [authorName];
          const newTitle = title ?? page.title;

          const serialized = serializePage(
            {
              ...existingParsed.frontmatter,
              title: newTitle,
              authors: nextAuthors,
            },
            patched.content
          );

          const revision = await storage(workspace).writeFile(
            page.filePath,
            Buffer.from(serialized, 'utf-8'),
            {
              authorId: userId,
              authorName,
              authorEmail: userEmail,
              message: `Patch page: ${newTitle}`,
            }
          );

          const updated = await withDb(async (db) => {
            const [row] = await db
              .update(pages)
              .set({
                title: newTitle,
                lastRevisionId: revision.id,
                lastModifiedAt: new Date(),
                lastModifiedBy: userId,
                contentTsv: sql`to_tsvector('english', ${newTitle} || ' ' || ${patched.content})`,
                contentPlain: stripMarkdownForExcerpt(patched.content),
              })
              .where(and(eq(pages.id, id), eq(pages.workspaceId, workspaceId)))
              .returning(PAGE_METADATA_COLUMNS);
            return row;
          });

          await notifyCollabDocReset(workspaceId, page.filePath);
          await revalidatePublishedSlugsForPage(id);

          emit({
            type: 'page.updated',
            data: { id: updated.id, title: newTitle },
          });

          return jsonText({
            id: updated.id,
            title: updated.title,
            filePath: updated.filePath,
            lastRevisionId: updated.lastRevisionId,
            lastModifiedAt: updated.lastModifiedAt,
            appliedEdits: edits.length,
            replacements: patched.replacements,
          });
        }
      )
  );

  server.registerTool(
    'delete_page',
    {
      title: 'Delete page',
      description: 'Soft-delete a page. The page can be restored via the UI.',
      inputSchema: z.object({ id: z.string().uuid() }),
      annotations: { destructiveHint: true },
    },
    async ({ id }, { http }) =>
      runWithWorkspaceSession(
        http?.authInfo,
        async ({
          workspaceId,
          userId,
          userRole,
          withDb,
          getWorkspace,
          emit,
        }) => {
          const deletion = await withDb(async (db) => {
            await getWorkspace(db);
            let page;
            try {
              ({ page } = await requirePageAccessById({
                workspaceId,
                userId,
                userRole,
                pageId: id,
                action: 'delete_page',
              }));
            } catch (error) {
              return {
                ok: false as const,
                error: errorText(
                  formatAccessError(error, 'Unable to authorize page deletion')
                ),
              };
            }

            await db
              .update(pages)
              .set({ deletedAt: new Date() })
              .where(
                and(
                  eq(pages.id, id),
                  eq(pages.workspaceId, workspaceId),
                  isNull(pages.deletedAt)
                )
              );

            return { ok: true as const, page };
          });
          if (!deletion.ok) return deletion.error;

          await revalidatePublishedSlugsForPage(id);

          emit({
            type: 'page.deleted',
            data: { id: deletion.page.id, title: deletion.page.title },
          });

          return jsonText({ success: true, id: deletion.page.id });
        }
      )
  );
}
