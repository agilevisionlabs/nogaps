import { z } from 'zod';
import { eq, and, isNull, sql, gt, desc } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { randomBytes, randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';

import { router, publicProcedure, workspaceProcedure } from '../trpc';
import { withWorkspace, adminDb } from '@nogaps/db';
import {
  shareLinks,
  pages,
  workspaces,
  pagePermissions,
  workspaceMembers,
  workspaceInvitations,
  users,
} from '@nogaps/db';
import {
  INVITATION_TTL_MS,
  encryptInviteToken,
  decryptInviteToken,
  hashInvitationToken,
} from '../lib/invite-token';
import type { StorageBackend } from '@nogaps/storage';
import { parsePage, type MarkdownHeading } from '@nogaps/markdown';
import { createShareLinkBaseSchema } from '@nogaps/shared';
import type { WorkspaceRole } from '@nogaps/shared';
import { hasMinRole } from '@nogaps/permissions';
import { requirePageAccessById, requireSpaceAccess } from '../access';
import { createWorkspaceStorageBackend } from '../storage-backend';
import { hashPassword, verifyPassword } from '../lib/password';
import {
  loadPublishedPage,
  renderMarkdownDocumentWithAttachmentShareToken,
} from '../published-page';
import {
  SHARE_UNLOCK_COOKIE_NAME,
  buildShareUnlockSetCookieHeader,
  extractCookieFromHeader,
  getPasswordVersion,
  signShareUnlockCookieValue,
  verifyShareUnlockCookieValue,
} from '../share-unlock-cookie';
import { revalidatePublishedSlugsForPage } from '../published-revalidation';
import { enforceRateLimit, getClientIp } from '../rate-limit';

function getUserId(ctx: { user?: { id?: string } | null }): string {
  if (!ctx.user?.id) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'You must be logged in',
    });
  }
  return ctx.user.id;
}

function assertNotGuest(userRole: WorkspaceRole): void {
  if (userRole === 'guest') {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Guests cannot manage sharing',
    });
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function getBackend(workspace: {
  storageBackend: string;
  gitRepoPath: string | null;
  s3Prefix: string | null;
}): StorageBackend {
  return createWorkspaceStorageBackend(workspace);
}

async function enforcePublicLookupLimit(
  req: Request | null,
  scope: 'token' | 'slug',
  value: string
): Promise<void> {
  const ip = getClientIp(req);
  const [globalAllowed, targetAllowed] = await Promise.all([
    enforceRateLimit({
      key: `public-share-ip:${scope}:${ip}`,
      limit: 240,
      windowMs: 5 * 60 * 1000,
    }),
    enforceRateLimit({
      key: `public-share:${scope}:${ip}:${value}`,
      limit: 120,
      windowMs: 5 * 60 * 1000,
    }),
  ]);

  if (!globalAllowed || !targetAllowed) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many requests. Try again later.',
    });
  }
}

async function enforcePasswordAttemptLimit(
  req: Request | null,
  scope: 'token' | 'slug',
  value: string
): Promise<void> {
  const ip = getClientIp(req);
  const [ipTargetAllowed, globalTargetAllowed] = await Promise.all([
    enforceRateLimit({
      key: `public-share-password:${scope}:${ip}:${value}`,
      limit: 10,
      windowMs: 15 * 60 * 1000,
    }),
    enforceRateLimit({
      key: `public-share-password-target:${scope}:${value}`,
      limit: 50,
      windowMs: 15 * 60 * 1000,
    }),
  ]);

  if (!ipTargetAllowed || !globalTargetAllowed) {
    throw new TRPCError({
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many password attempts. Try again later.',
    });
  }
}

async function loadPublicShareContent(
  link: typeof shareLinks.$inferSelect
): Promise<{
  title: string;
  html: string;
  headings: MarkdownHeading[];
  readingTimeMinutes: number;
  workspaceName: string;
  allowIndexing: boolean;
  updatedAt: string;
  authors: string[];
}> {
  if (!link.pageId) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'This share link has no page associated',
    });
  }

  if (link.scope === 'space') {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Space share links are not supported',
    });
  }

  // Load workspace info
  const [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, link.workspaceId));

  if (!workspace) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Workspace not found',
    });
  }

  // Load page metadata
  const page = await withWorkspace(workspace.id, async (db) => {
    const [found] = await db
      .select()
      .from(pages)
      .where(
        and(
          eq(pages.id, link.pageId!),
          eq(pages.workspaceId, workspace.id),
          isNull(pages.deletedAt)
        )
      );
    return found;
  });

  if (!page) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: 'Page not found',
    });
  }

  // Load content from storage backend
  const backend = getBackend(workspace);
  const raw = await backend.readFile(page.filePath);
  const parsed = parsePage(raw.toString('utf-8'));
  const rendered = await renderMarkdownDocumentWithAttachmentShareToken({
    markdown: parsed.content,
    workspaceId: workspace.id,
    pageId: page.id,
    pageFilePath: page.filePath,
    shareLinkId: link.id,
  });

  return {
    title: page.title,
    html: rendered.html,
    headings: rendered.headings,
    readingTimeMinutes: rendered.readingTimeMinutes,
    workspaceName: workspace.name,
    allowIndexing: link.allowIndexing,
    updatedAt: (page.lastModifiedAt ?? page.createdAt).toISOString(),
    authors: parsed.frontmatter.authors ?? [],
  };
}

// ─── Router ─────────────────────────────────────────────────────────────────

export const sharingRouter = router({
  createLink: workspaceProcedure
    .input(
      createShareLinkBaseSchema
        .extend({ workspaceId: z.string().uuid() })
        .refine((data) => !(data.password && data.allowIndexing), {
          message: 'Password-protected links cannot allow search indexing',
          path: ['allowIndexing'],
        })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actorId = getUserId(ctx);
      assertNotGuest(userRole);

      if (input.mode === 'published' && !hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only workspace admins can publish pages publicly',
        });
      }

      if (input.password && input.allowIndexing) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Password-protected links cannot allow search indexing',
        });
      }

      let targetPageId: string | null = null;
      let targetSpaceId: string | null = null;
      let targetPageFilePath: string | null = null;

      if (input.scope === 'space') {
        if (!input.spaceId) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'spaceId is required for space share links',
          });
        }

        if (input.pageId) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'pageId cannot be used for space share links',
          });
        }

        if (input.mode === 'published') {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Publishing spaces is not supported',
          });
        }

        await requireSpaceAccess({
          workspaceId: ctx.workspace.id,
          userId: actorId,
          userRole,
          spaceId: input.spaceId,
          action: 'manage_sharing',
        });
        targetSpaceId = input.spaceId;
      } else {
        if (!input.pageId) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'pageId is required for page share links',
          });
        }

        const { page, space } = await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: actorId,
          userRole,
          pageId: input.pageId,
          action: 'manage_sharing',
        });

        if (input.spaceId && input.spaceId !== space.id) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'pageId and spaceId must refer to the same space',
          });
        }

        targetPageId = page.id;
        targetSpaceId = space.id;
        targetPageFilePath = page.filePath;
      }

      const token = randomBytes(32).toString('hex');

      let publishedSlug: string | null = null;
      if (input.mode === 'published') {
        if (input.scope !== 'page') {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Only single-page publishing is supported',
          });
        }

        if (!targetPageId || !targetPageFilePath) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'pageId is required for published pages',
          });
        }

        publishedSlug = `${ctx.workspace.slug}/${targetPageFilePath.replace(/\.md$/, '')}`;
      }

      const passwordHash = input.password
        ? await hashPassword(input.password)
        : null;

      const created = await withWorkspace(ctx.workspace.id, async (db) => {
        const linkRows = await db
          .insert(shareLinks)
          .values({
            workspaceId: ctx.workspace.id,
            pageId: targetPageId,
            spaceId: targetSpaceId,
            token,
            mode: input.mode,
            publishedSlug,
            scope: input.scope,
            passwordHash,
            allowIndexing: input.allowIndexing,
            expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
            createdBy: actorId,
          })
          .returning({
            id: shareLinks.id,
            workspaceId: shareLinks.workspaceId,
            pageId: shareLinks.pageId,
            spaceId: shareLinks.spaceId,
            token: shareLinks.token,
            mode: shareLinks.mode,
            publishedSlug: shareLinks.publishedSlug,
            customDomain: shareLinks.customDomain,
            scope: shareLinks.scope,
            allowIndexing: shareLinks.allowIndexing,
            expiresAt: shareLinks.expiresAt,
            createdBy: shareLinks.createdBy,
            createdAt: shareLinks.createdAt,
          });
        if (!Array.isArray(linkRows) || !linkRows[0]) {
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Failed to create share link',
          });
        }
        return {
          ...linkRows[0],
          hasPassword: Boolean(passwordHash),
        };
      });

      if (input.mode === 'published' && targetPageId) {
        await revalidatePublishedSlugsForPage(targetPageId);
      }

      return created;
    }),

  listLinks: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      assertNotGuest(userRole);
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: getUserId(ctx),
        userRole,
        pageId: input.pageId,
        action: 'manage_sharing',
      });

      return withWorkspace(ctx.workspace.id, async (db) => {
        const links = await db
          .select({
            id: shareLinks.id,
            pageId: shareLinks.pageId,
            spaceId: shareLinks.spaceId,
            mode: shareLinks.mode,
            publishedSlug: shareLinks.publishedSlug,
            scope: shareLinks.scope,
            hasPassword: sql<boolean>`${shareLinks.passwordHash} IS NOT NULL`,
            allowIndexing: shareLinks.allowIndexing,
            expiresAt: shareLinks.expiresAt,
            createdBy: shareLinks.createdBy,
            createdAt: shareLinks.createdAt,
            token: shareLinks.token,
          })
          .from(shareLinks)
          .where(
            and(
              eq(shareLinks.pageId, input.pageId),
              eq(shareLinks.workspaceId, ctx.workspace.id)
            )
          )
          .orderBy(shareLinks.createdAt);
        return links;
      });
    }),

  deleteLink: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), linkId: z.string().uuid() })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actorId = getUserId(ctx);
      assertNotGuest(userRole);

      const deleted = await withWorkspace(ctx.workspace.id, async (db) => {
        const [existing] = await db
          .select()
          .from(shareLinks)
          .where(
            and(
              eq(shareLinks.id, input.linkId),
              eq(shareLinks.workspaceId, ctx.workspace.id)
            )
          );

        if (!existing) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Share link not found',
          });
        }

        if (existing.pageId) {
          await requirePageAccessById({
            workspaceId: ctx.workspace.id,
            userId: actorId,
            userRole,
            pageId: existing.pageId,
            action: 'manage_sharing',
          });
        } else if (existing.spaceId) {
          await requireSpaceAccess({
            workspaceId: ctx.workspace.id,
            userId: actorId,
            userRole,
            spaceId: existing.spaceId,
            action: 'manage_sharing',
          });
        } else {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Share link is missing its target',
          });
        }

        await db
          .delete(shareLinks)
          .where(
            and(
              eq(shareLinks.id, input.linkId),
              eq(shareLinks.workspaceId, ctx.workspace.id)
            )
          );

        return {
          pageId: existing.pageId,
          mode: existing.mode,
          publishedSlug: existing.publishedSlug,
        };
      });

      if (deleted.pageId) {
        await revalidatePublishedSlugsForPage(deleted.pageId);
      }
      if (deleted.mode === 'published' && deleted.publishedSlug) {
        try {
          revalidatePath(`/pub/${deleted.publishedSlug}`);
        } catch {
          // Ignore outside Next.js render context
        }
      }

      return { success: true };
    }),

  getPublicPage: publicProcedure
    .input(z.object({ token: z.string().min(1).max(256) }))
    .query(async ({ ctx, input }) => {
      await enforcePublicLookupLimit(ctx.req, 'token', input.token);

      // Look up share link by token — no RLS, uses adminDb
      const [link] = await adminDb
        .select()
        .from(shareLinks)
        .where(eq(shareLinks.token, input.token));

      if (!link) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Share link not found',
        });
      }

      // Check expiration
      if (link.expiresAt && link.expiresAt < new Date()) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'This share link has expired',
        });
      }

      if (link.passwordHash) {
        const cookieVal = extractCookieFromHeader(
          ctx.req?.headers.get('cookie'),
          SHARE_UNLOCK_COOKIE_NAME
        );
        const cookieValid = await verifyShareUnlockCookieValue(cookieVal, {
          kind: 'token',
          target: input.token,
          pwVer: getPasswordVersion(link.passwordHash),
        });
        if (!cookieValid) {
          return {
            requiresPassword: true as const,
          };
        }
      }

      const content = await loadPublicShareContent(link);
      return {
        requiresPassword: false as const,
        ...content,
      };
    }),

  unlockPublicPage: publicProcedure
    .input(
      z.object({
        token: z.string().min(1).max(256),
        password: z.string().min(1).max(128),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await enforcePublicLookupLimit(ctx.req, 'token', input.token);
      await enforcePasswordAttemptLimit(ctx.req, 'token', input.token);

      const [link] = await adminDb
        .select()
        .from(shareLinks)
        .where(eq(shareLinks.token, input.token));

      if (!link) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Share link not found',
        });
      }

      if (link.expiresAt && link.expiresAt < new Date()) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'This share link has expired',
        });
      }

      if (link.passwordHash) {
        if (!(await verifyPassword(input.password, link.passwordHash))) {
          throw new TRPCError({
            code: 'UNAUTHORIZED',
            message: 'Invalid password',
          });
        }
      }

      const content = await loadPublicShareContent(link);

      if (link.passwordHash && ctx.resHeaders) {
        const cookieValue = await signShareUnlockCookieValue({
          kind: 'token',
          target: input.token,
          pwVer: getPasswordVersion(link.passwordHash),
        });
        ctx.resHeaders.append(
          'Set-Cookie',
          buildShareUnlockSetCookieHeader({
            kind: 'token',
            target: input.token,
            value: cookieValue,
          })
        );
      }

      return content;
    }),

  getPublishedPage: publicProcedure
    .input(
      z.object({
        slug: z.string().min(1).max(500),
        password: z.string().max(128).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      await enforcePublicLookupLimit(ctx.req, 'slug', input.slug);
      if (input.password) {
        await enforcePasswordAttemptLimit(ctx.req, 'slug', input.slug);
      }

      const cookieVal = extractCookieFromHeader(
        ctx.req?.headers.get('cookie'),
        SHARE_UNLOCK_COOKIE_NAME
      );
      const result = await loadPublishedPage(input.slug, input.password, {
        unlockCookieValue: cookieVal,
        includeNavLinks: false,
      });

      switch (result.status) {
        case 'ok':
          if (input.password && result.passwordHashVersion && ctx.resHeaders) {
            const cookieValue = await signShareUnlockCookieValue({
              kind: 'slug',
              target: input.slug,
              pwVer: result.passwordHashVersion,
            });
            ctx.resHeaders.append(
              'Set-Cookie',
              buildShareUnlockSetCookieHeader({
                kind: 'slug',
                target: input.slug,
                value: cookieValue,
              })
            );
          }
          return {
            title: result.title,
            description: result.description,
            html: result.html,
            headings: result.headings,
            readingTimeMinutes: result.readingTimeMinutes,
            workspaceName: result.workspaceName,
            allowIndexing: result.allowIndexing,
            publishedAt: result.publishedAt,
            updatedAt: result.updatedAt,
            authors: result.authors,
          };
        case 'needs-password':
          throw new TRPCError({
            code: 'UNAUTHORIZED',
            message: 'This page requires a password',
          });
        case 'wrong-password':
          throw new TRPCError({
            code: 'UNAUTHORIZED',
            message: 'Invalid password',
          });
        case 'expired':
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'This published page has expired',
          });
        case 'unsupported':
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Only single-page publishing is supported',
          });
        case 'not-found':
        default:
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Published page not found',
          });
      }
    }),

  // ─── Page Permissions ───────────────────────────────────────────────────

  listPagePermissions: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      assertNotGuest(userRole);
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: getUserId(ctx),
        userRole,
        pageId: input.pageId,
        action: 'manage_sharing',
      });

      return withWorkspace(ctx.workspace.id, async (db) => {
        const perms = await db
          .select({
            id: pagePermissions.id,
            userId: pagePermissions.principalId,
            level: pagePermissions.level,
            email: users.email,
            name: users.name,
            avatarUrl: users.avatarUrl,
          })
          .from(pagePermissions)
          .innerJoin(users, eq(pagePermissions.principalId, users.id))
          .where(
            and(
              eq(pagePermissions.pageId, input.pageId),
              eq(pagePermissions.workspaceId, ctx.workspace.id),
              eq(pagePermissions.principalType, 'user')
            )
          );
        return perms;
      });
    }),

  addPagePermission: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
        userId: z.string().uuid(),
        level: z.enum(['editor', 'viewer']),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      assertNotGuest(userRole);
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: getUserId(ctx),
        userRole,
        pageId: input.pageId,
        action: 'manage_sharing',
      });

      // Verify target user is a workspace member
      const member = await adminDb.query.workspaceMembers.findFirst({
        where: and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.userId)
        ),
      });

      if (!member) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'User is not a member of this workspace',
        });
      }

      return withWorkspace(ctx.workspace.id, async (db) => {
        const [result] = await db
          .insert(pagePermissions)
          .values({
            workspaceId: ctx.workspace.id,
            pageId: input.pageId,
            principalId: input.userId,
            principalType: 'user',
            level: input.level,
          })
          .onConflictDoUpdate({
            target: [
              pagePermissions.pageId,
              pagePermissions.principalId,
              pagePermissions.principalType,
            ],
            set: { level: input.level },
          })
          .returning();
        return result;
      });
    }),

  removePagePermission: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        permissionId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actorId = getUserId(ctx);
      assertNotGuest(userRole);

      return withWorkspace(ctx.workspace.id, async (db) => {
        const [existing] = await db
          .select()
          .from(pagePermissions)
          .where(
            and(
              eq(pagePermissions.id, input.permissionId),
              eq(pagePermissions.workspaceId, ctx.workspace.id)
            )
          );

        if (!existing) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Permission not found',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: actorId,
          userRole,
          pageId: existing.pageId,
          action: 'manage_sharing',
        });

        await db
          .delete(pagePermissions)
          .where(
            and(
              eq(pagePermissions.id, input.permissionId),
              eq(pagePermissions.workspaceId, ctx.workspace.id)
            )
          );

        return { success: true };
      });
    }),

  listPageInvitations: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      assertNotGuest(userRole);
      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to view page invitations',
        });
      }
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: getUserId(ctx),
        userRole,
        pageId: input.pageId,
        action: 'manage_sharing',
      });

      return withWorkspace(ctx.workspace.id, async (db) => {
        const rows = await db
          .select({
            id: workspaceInvitations.id,
            email: workspaceInvitations.email,
            targetPageLevel: workspaceInvitations.targetPageLevel,
            encryptedToken: workspaceInvitations.encryptedToken,
            expiresAt: workspaceInvitations.expiresAt,
            createdAt: workspaceInvitations.createdAt,
          })
          .from(workspaceInvitations)
          .where(
            and(
              eq(workspaceInvitations.workspaceId, ctx.workspace.id),
              eq(workspaceInvitations.targetPageId, input.pageId),
              isNull(workspaceInvitations.acceptedAt),
              gt(workspaceInvitations.expiresAt, new Date())
            )
          )
          .orderBy(desc(workspaceInvitations.createdAt));

        return rows.map((row) => ({
          id: row.id,
          email: row.email,
          level: (row.targetPageLevel === 'editor' ? 'editor' : 'viewer') as
            'editor' | 'viewer',
          token: decryptInviteToken(
            row.encryptedToken,
            ctx.workspace.id,
            row.id
          ),
          expiresAt: row.expiresAt,
          createdAt: row.createdAt,
        }));
      });
    }),

  inviteToPage: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
        email: z.string().email(),
        level: z.enum(['editor', 'viewer']),
        replaceExisting: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      assertNotGuest(userRole);
      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to invite new collaborators by email',
        });
      }
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: getUserId(ctx),
        userRole,
        pageId: input.pageId,
        action: 'manage_sharing',
      });

      const normalizedEmail = input.email.trim().toLowerCase();

      const [existingMember] = await adminDb
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .innerJoin(users, eq(workspaceMembers.userId, users.id))
        .where(
          and(
            eq(workspaceMembers.workspaceId, ctx.workspace.id),
            sql`lower(${users.email}) = ${normalizedEmail}`
          )
        )
        .limit(1);

      if (existingMember) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'User is already a member of this workspace',
        });
      }

      const invitationId = randomUUID();
      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(token);
      const encryptedToken = encryptInviteToken(
        token,
        ctx.workspace.id,
        invitationId
      );
      const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);

      const created = await withWorkspace(ctx.workspace.id, async (db) => {
        const [existingInvite] = await db
          .select({ id: workspaceInvitations.id })
          .from(workspaceInvitations)
          .where(
            and(
              eq(workspaceInvitations.workspaceId, ctx.workspace.id),
              sql`lower(${workspaceInvitations.email}) = ${normalizedEmail}`,
              isNull(workspaceInvitations.acceptedAt),
              gt(workspaceInvitations.expiresAt, new Date())
            )
          )
          .limit(1);

        if (existingInvite && !input.replaceExisting) {
          throw new TRPCError({
            code: 'CONFLICT',
            message:
              'An active pending invitation already exists for this email',
          });
        }

        await db
          .delete(workspaceInvitations)
          .where(
            and(
              eq(workspaceInvitations.workspaceId, ctx.workspace.id),
              sql`lower(${workspaceInvitations.email}) = ${normalizedEmail}`,
              isNull(workspaceInvitations.acceptedAt)
            )
          );

        const [inserted] = await db
          .insert(workspaceInvitations)
          .values({
            id: invitationId,
            workspaceId: ctx.workspace.id,
            email: normalizedEmail,
            role: 'member',
            tokenHash,
            encryptedToken,
            invitedBy: ctx.user?.id ?? null,
            targetPageId: input.pageId,
            targetPageLevel: input.level,
            expiresAt,
          })
          .returning();

        return inserted;
      });

      return {
        id: created.id,
        email: created.email,
        role: 'member' as const,
        level: input.level,
        pageId: input.pageId,
        token,
        expiresAt: created.expiresAt,
      };
    }),
});
