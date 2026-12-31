import {
  randomBytes,
  randomUUID,
  createHash,
  hkdfSync,
  createCipheriv,
  createDecipheriv,
} from 'node:crypto';
import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { eq, and, sql, desc, gt, isNull } from 'drizzle-orm';
import { router, protectedProcedure, workspaceProcedure } from '../trpc';
import {
  adminDb,
  withWorkspace,
  workspaces,
  workspaceMembers,
  workspaceInvitations,
  spaceMembers,
  pagePermissions,
  apiKeys,
  users,
} from '@nogaps/db';
import { createWorkspaceSchema, inviteMemberSchema } from '@nogaps/shared';
import { hasMinRole } from '@nogaps/permissions';
import { createStorageBackend } from '@nogaps/storage';
import type { WorkspaceRole, WorkspaceInvitationRole } from '@nogaps/shared';
import { getEnv } from '@/lib/env';
import {
  buildWorkspaceGitRepoPath,
  createWorkspaceStorageBackend,
} from '../storage-backend';
import { loadSidebarBootstrap } from '../sidebar-bootstrap';

const INVITE_TOKEN_HKDF_INFO = 'nogaps:invite-token:v1';
const INVITE_TOKEN_VERSION_PREFIX = 'v1:';
const INVITE_IV_LENGTH = 12;
const INVITE_TAG_LENGTH = 16;

let _cachedInviteSecret: string | undefined;
let _cachedInviteKey: Uint8Array | undefined;

function getInviteTokenKey(): Uint8Array {
  const secret = getEnv().AUTH_SECRET;
  if (_cachedInviteKey && _cachedInviteSecret === secret) {
    return _cachedInviteKey;
  }
  const derived = new Uint8Array(
    hkdfSync('sha256', secret, '', INVITE_TOKEN_HKDF_INFO, 32)
  );
  _cachedInviteSecret = secret;
  _cachedInviteKey = derived;
  return derived;
}

function inviteTokenAad(workspaceId: string, invitationId: string): Buffer {
  return Buffer.from(`${workspaceId}:${invitationId}`, 'utf8');
}

function encryptInviteToken(
  token: string,
  workspaceId: string,
  invitationId: string
): string {
  const key = getInviteTokenKey();
  const iv = randomBytes(INVITE_IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(inviteTokenAad(workspaceId, invitationId));
  const ct = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${INVITE_TOKEN_VERSION_PREFIX}${Buffer.concat([iv, tag, ct]).toString('base64')}`;
}

function decryptInviteToken(
  encrypted: string | null | undefined,
  workspaceId: string,
  invitationId: string
): string | null {
  if (!encrypted || !encrypted.startsWith(INVITE_TOKEN_VERSION_PREFIX)) {
    return null;
  }
  try {
    const raw = Buffer.from(
      encrypted.slice(INVITE_TOKEN_VERSION_PREFIX.length),
      'base64'
    );
    if (raw.length < INVITE_IV_LENGTH + INVITE_TAG_LENGTH) {
      return null;
    }
    const iv = raw.subarray(0, INVITE_IV_LENGTH);
    const tag = raw.subarray(
      INVITE_IV_LENGTH,
      INVITE_IV_LENGTH + INVITE_TAG_LENGTH
    );
    const ct = raw.subarray(INVITE_IV_LENGTH + INVITE_TAG_LENGTH);
    const decipher = createDecipheriv('aes-256-gcm', getInviteTokenKey(), iv);
    decipher.setAAD(inviteTokenAad(workspaceId, invitationId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString(
      'utf8'
    );
  } catch {
    return null;
  }
}

function hashInvitationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export const workspaceRouter = router({
  // ─── List all workspaces the current user is a member of ───────────────
  list: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.user?.id;
    if (!userId) {
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'You must be logged in to perform this action',
      });
    }

    const memberships = await adminDb.query.workspaceMembers.findMany({
      where: eq(workspaceMembers.userId, userId),
      with: {
        workspace: true,
      },
    });

    return memberships.map((m) => ({
      ...m.workspace,
      role: m.role as WorkspaceRole,
      joinedAt: m.joinedAt,
    }));
  }),

  // ─── Get a workspace by slug ───────────────────────────────────────────
  getBySlug: protectedProcedure
    .input(z.object({ slug: z.string() }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }

      const workspace = await adminDb.query.workspaces.findFirst({
        where: eq(workspaces.slug, input.slug),
      });

      if (!workspace) {
        // Return uniform NOT_FOUND for both non-existent and non-member cases
        // to prevent workspace slug enumeration
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Workspace not found',
        });
      }

      // Verify the user is a member
      const membership = await adminDb.query.workspaceMembers.findFirst({
        where: and(
          eq(workspaceMembers.workspaceId, workspace.id),
          eq(workspaceMembers.userId, userId)
        ),
      });

      if (!membership) {
        // Return NOT_FOUND (not FORBIDDEN) to prevent workspace enumeration
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Workspace not found',
        });
      }

      const currentUserRow = await adminDb.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { id: true, name: true, email: true },
      });

      return {
        ...workspace,
        role: membership.role as WorkspaceRole,
        currentUserId: userId,
        currentUser: {
          id: currentUserRow?.id ?? userId,
          name: currentUserRow?.name ?? ctx.user?.name ?? null,
          email: currentUserRow?.email ?? ctx.user?.email ?? '',
        },
      };
    }),

  // ─── Batched sidebar bootstrap (workspace + spaces + grouped pages) ────
  bootstrap: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx }) => {
      const userId = ctx.user!.id!;
      const userRole = ctx.membership.role as WorkspaceRole;

      const { spaces, pagesBySpaceId } = await withWorkspace(
        ctx.workspace.id,
        async (db) =>
          loadSidebarBootstrap(db, {
            workspaceId: ctx.workspace.id,
            userId,
            userRole,
          })
      );

      return {
        workspace: {
          id: ctx.workspace.id,
          name: ctx.workspace.name,
          slug: ctx.workspace.slug,
          role: userRole,
          currentUser: {
            id: userId,
            name: ctx.user?.name ?? null,
            email: ctx.user?.email ?? '',
          },
        },
        spaces,
        pagesBySpaceId,
      };
    }),

  // ─── Create a workspace ────────────────────────────────────────────────
  create: protectedProcedure
    .input(createWorkspaceSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }

      // Check if slug is already taken
      const existing = await adminDb.query.workspaces.findFirst({
        where: eq(workspaces.slug, input.slug),
      });

      if (existing) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'A workspace with this slug already exists',
        });
      }

      const storageBackend = input.storageBackend;
      const gitRepoPath =
        storageBackend === 'git' ? buildWorkspaceGitRepoPath(input.slug) : null;
      const s3Prefix =
        storageBackend === 's3' ? `workspaces/${input.slug}` : null;

      // Create workspace
      const [workspace] = await adminDb
        .insert(workspaces)
        .values({
          name: input.name,
          slug: input.slug,
          storageBackend,
          gitRepoPath,
          s3Prefix,
        })
        .returning();

      // Add creator as owner
      await adminDb.insert(workspaceMembers).values({
        workspaceId: workspace.id,
        userId,
        role: 'owner',
      });

      // Initialize storage backend
      if (storageBackend === 's3') {
        await createWorkspaceStorageBackend(workspace).initialize();
      } else {
        const backend = createStorageBackend({
          type: 'git',
          repoPath: gitRepoPath!,
        });
        await backend.initialize();
      }

      return workspace;
    }),

  // ─── Update workspace settings ─────────────────────────────────────────
  update: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        name: z.string().min(1).max(100).optional(),
        icon: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to update workspace settings',
        });
      }

      const updates: Partial<typeof workspaces.$inferInsert> = {};
      if (input.name !== undefined) updates.name = input.name;
      if (input.icon !== undefined) updates.icon = input.icon;

      if (Object.keys(updates).length === 0) {
        return ctx.workspace;
      }

      const [updated] = await adminDb
        .update(workspaces)
        .set(updates)
        .where(eq(workspaces.id, ctx.workspace.id))
        .returning();

      return updated;
    }),

  // ─── List all members of the workspace ─────────────────────────────────
  members: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx }) => {
      if ((ctx.membership.role as WorkspaceRole) === 'guest') {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Guests cannot list workspace members',
        });
      }

      return withWorkspace(ctx.workspace.id, async (db) => {
        const members = await db
          .select({
            id: workspaceMembers.userId,
            email: users.email,
            name: users.name,
            avatarUrl: users.avatarUrl,
            role: workspaceMembers.role,
            joinedAt: workspaceMembers.joinedAt,
          })
          .from(workspaceMembers)
          .innerJoin(users, eq(workspaceMembers.userId, users.id))
          .where(eq(workspaceMembers.workspaceId, ctx.workspace.id));

        return members.map((m) => ({
          id: m.id,
          email: m.email,
          name: m.name,
          avatarUrl: m.avatarUrl,
          role: m.role as WorkspaceRole,
          joinedAt: m.joinedAt,
        }));
      });
    }),

  // ─── Invite a user to the workspace ────────────────────────────────────
  invite: workspaceProcedure
    .input(
      inviteMemberSchema.extend({
        workspaceId: z.string().uuid(),
        replaceExisting: z.boolean().default(false),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to invite members',
        });
      }

      // Only owners can assign admin roles
      if (
        input.role === 'admin' &&
        !hasMinRole(ctx.membership.role as WorkspaceRole, 'owner')
      ) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only workspace owners can assign admin roles',
        });
      }

      const normalizedEmail = input.email.trim().toLowerCase();

      // Check if a user with this email is already a member of this workspace
      // without exposing user profile details or silently adding memberships.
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
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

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
            role: input.role,
            tokenHash,
            encryptedToken,
            invitedBy: ctx.user?.id ?? null,
            expiresAt,
          })
          .returning();

        return inserted;
      });

      return {
        id: created.id,
        email: created.email,
        role: created.role as WorkspaceInvitationRole,
        token,
        expiresAt: created.expiresAt,
      };
    }),

  // ─── List pending invitations for the workspace ────────────────────────
  listInvitations: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to view invitations',
        });
      }

      return withWorkspace(ctx.workspace.id, async (db) => {
        const rows = await db
          .select({
            id: workspaceInvitations.id,
            email: workspaceInvitations.email,
            role: workspaceInvitations.role,
            encryptedToken: workspaceInvitations.encryptedToken,
            expiresAt: workspaceInvitations.expiresAt,
            createdAt: workspaceInvitations.createdAt,
            invitedBy: workspaceInvitations.invitedBy,
          })
          .from(workspaceInvitations)
          .where(
            and(
              eq(workspaceInvitations.workspaceId, ctx.workspace.id),
              isNull(workspaceInvitations.acceptedAt),
              gt(workspaceInvitations.expiresAt, new Date())
            )
          )
          .orderBy(desc(workspaceInvitations.createdAt));

        return rows.map((row) => ({
          id: row.id,
          email: row.email,
          role: row.role as WorkspaceInvitationRole,
          token: decryptInviteToken(
            row.encryptedToken,
            ctx.workspace.id,
            row.id
          ),
          expiresAt: row.expiresAt,
          createdAt: row.createdAt,
          invitedBy: row.invitedBy,
        }));
      });
    }),

  // ─── Regenerate a pending invitation link ──────────────────────────────
  regenerateInvitation: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        invitationId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to regenerate invitations',
        });
      }

      const token = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(token);
      const encryptedToken = encryptInviteToken(
        token,
        ctx.workspace.id,
        input.invitationId
      );
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

      const updated = await withWorkspace(ctx.workspace.id, async (db) => {
        const [row] = await db
          .update(workspaceInvitations)
          .set({
            tokenHash,
            encryptedToken,
            expiresAt,
          })
          .where(
            and(
              eq(workspaceInvitations.id, input.invitationId),
              eq(workspaceInvitations.workspaceId, ctx.workspace.id),
              isNull(workspaceInvitations.acceptedAt)
            )
          )
          .returning();

        return row;
      });

      if (!updated) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Invitation not found',
        });
      }

      return {
        id: updated.id,
        email: updated.email,
        role: updated.role as WorkspaceInvitationRole,
        token,
        expiresAt: updated.expiresAt,
      };
    }),

  // ─── Revoke a pending invitation ───────────────────────────────────────
  revokeInvitation: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        invitationId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to revoke invitations',
        });
      }

      const deleted = await withWorkspace(ctx.workspace.id, async (db) => {
        return db
          .delete(workspaceInvitations)
          .where(
            and(
              eq(workspaceInvitations.id, input.invitationId),
              eq(workspaceInvitations.workspaceId, ctx.workspace.id),
              isNull(workspaceInvitations.acceptedAt)
            )
          )
          .returning({ id: workspaceInvitations.id });
      });

      if (deleted.length === 0) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Invitation not found',
        });
      }

      return { success: true };
    }),

  // ─── List pending invitations for the authenticated user ───────────────
  myInvitations: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.user?.id;
    if (!userId) {
      throw new TRPCError({
        code: 'UNAUTHORIZED',
        message: 'You must be logged in to perform this action',
      });
    }

    const user = await adminDb.query.users.findFirst({
      where: eq(users.id, userId),
    });

    if (!user?.email || !user.emailVerified) {
      return [];
    }

    const normalizedEmail = user.email.trim().toLowerCase();
    const rows = await adminDb
      .select({
        id: workspaceInvitations.id,
        workspaceId: workspaceInvitations.workspaceId,
        workspaceName: workspaces.name,
        workspaceSlug: workspaces.slug,
        role: workspaceInvitations.role,
        expiresAt: workspaceInvitations.expiresAt,
        createdAt: workspaceInvitations.createdAt,
      })
      .from(workspaceInvitations)
      .innerJoin(
        workspaces,
        eq(workspaceInvitations.workspaceId, workspaces.id)
      )
      .where(
        and(
          sql`lower(${workspaceInvitations.email}) = ${normalizedEmail}`,
          isNull(workspaceInvitations.acceptedAt),
          gt(workspaceInvitations.expiresAt, new Date())
        )
      )
      .orderBy(desc(workspaceInvitations.createdAt));

    return rows.map((row) => ({
      ...row,
      role: row.role as WorkspaceInvitationRole,
    }));
  }),

  // ─── Accept a workspace invitation by token ────────────────────────────
  acceptInvite: protectedProcedure
    .input(z.object({ token: z.string().min(1).max(256) }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }

      const user = await adminDb.query.users.findFirst({
        where: eq(users.id, userId),
      });

      if (!user?.email) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'User account not found',
        });
      }

      if (!user.emailVerified) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'A verified email address is required to accept invitations',
        });
      }

      const normalizedUserEmail = user.email.trim().toLowerCase();
      const tokenHash = hashInvitationToken(input.token);

      return adminDb.transaction(async (tx) => {
        const invitation = await tx.query.workspaceInvitations.findFirst({
          where: eq(workspaceInvitations.tokenHash, tokenHash),
        });

        if (!invitation) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Invitation not found',
          });
        }

        if (invitation.acceptedAt) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Invitation has already been accepted',
          });
        }

        if (invitation.expiresAt < new Date()) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Invitation has expired',
          });
        }

        if (invitation.email.trim().toLowerCase() !== normalizedUserEmail) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'This invitation was issued for a different email address',
          });
        }

        const [accepted] = await tx
          .update(workspaceInvitations)
          .set({ acceptedAt: new Date() })
          .where(
            and(
              eq(workspaceInvitations.id, invitation.id),
              isNull(workspaceInvitations.acceptedAt)
            )
          )
          .returning();

        if (!accepted) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Invitation has already been accepted',
          });
        }

        await tx
          .insert(workspaceMembers)
          .values({
            workspaceId: invitation.workspaceId,
            userId: user.id,
            role: invitation.role,
          })
          .onConflictDoNothing();

        const workspace = await tx.query.workspaces.findFirst({
          where: eq(workspaces.id, invitation.workspaceId),
        });

        if (!workspace) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Workspace not found',
          });
        }

        return {
          workspaceId: workspace.id,
          workspaceSlug: workspace.slug,
          workspaceName: workspace.name,
          role: invitation.role as WorkspaceInvitationRole,
        };
      });
    }),

  // ─── Accept a workspace invitation by ID (for authenticated dashboard) ──
  acceptInviteById: protectedProcedure
    .input(z.object({ invitationId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }

      const user = await adminDb.query.users.findFirst({
        where: eq(users.id, userId),
      });

      if (!user?.email) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'User account not found',
        });
      }

      if (!user.emailVerified) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'A verified email address is required to accept invitations',
        });
      }

      const normalizedUserEmail = user.email.trim().toLowerCase();

      return adminDb.transaction(async (tx) => {
        const invitation = await tx.query.workspaceInvitations.findFirst({
          where: eq(workspaceInvitations.id, input.invitationId),
        });

        if (!invitation) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Invitation not found',
          });
        }

        if (invitation.acceptedAt) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Invitation has already been accepted',
          });
        }

        if (invitation.expiresAt < new Date()) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Invitation has expired',
          });
        }

        if (invitation.email.trim().toLowerCase() !== normalizedUserEmail) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'This invitation was issued for a different email address',
          });
        }

        const [accepted] = await tx
          .update(workspaceInvitations)
          .set({ acceptedAt: new Date() })
          .where(
            and(
              eq(workspaceInvitations.id, invitation.id),
              isNull(workspaceInvitations.acceptedAt)
            )
          )
          .returning();

        if (!accepted) {
          throw new TRPCError({
            code: 'CONFLICT',
            message: 'Invitation has already been accepted',
          });
        }

        await tx
          .insert(workspaceMembers)
          .values({
            workspaceId: invitation.workspaceId,
            userId: user.id,
            role: invitation.role,
          })
          .onConflictDoNothing();

        const workspace = await tx.query.workspaces.findFirst({
          where: eq(workspaces.id, invitation.workspaceId),
        });

        if (!workspace) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Workspace not found',
          });
        }

        return {
          workspaceId: workspace.id,
          workspaceSlug: workspace.slug,
          workspaceName: workspace.name,
          role: invitation.role as WorkspaceInvitationRole,
        };
      });
    }),

  // ─── Update a workspace member's role ───────────────────────────────────
  updateMemberRole: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        userId: z.string().uuid(),
        role: z.enum(['admin', 'member', 'guest']),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const actorRole = ctx.membership.role as WorkspaceRole;
      if (!hasMinRole(actorRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to update member roles',
        });
      }

      if (input.userId === ctx.user?.id) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'You cannot change your own role',
        });
      }

      const targetMembership = await adminDb.query.workspaceMembers.findFirst({
        where: and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.userId)
        ),
      });

      if (!targetMembership) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Member not found in this workspace',
        });
      }

      if (targetMembership.role === 'owner') {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Cannot change the workspace owner role',
        });
      }

      if (
        (input.role === 'admin' || targetMembership.role === 'admin') &&
        !hasMinRole(actorRole, 'owner')
      ) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only workspace owners can assign or modify admin roles',
        });
      }

      const [updated] = await adminDb
        .update(workspaceMembers)
        .set({ role: input.role })
        .where(
          and(
            eq(workspaceMembers.workspaceId, ctx.workspace.id),
            eq(workspaceMembers.userId, input.userId)
          )
        )
        .returning();

      return {
        id: updated.userId,
        role: updated.role as WorkspaceRole,
      };
    }),

  // ─── Remove a member from the workspace ────────────────────────────────
  removeMember: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        userId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to remove members',
        });
      }

      if (input.userId === ctx.user?.id) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'You cannot remove yourself from the workspace',
        });
      }

      // Find the target membership
      const targetMembership = await adminDb.query.workspaceMembers.findFirst({
        where: and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.userId)
        ),
      });

      if (!targetMembership) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Member not found in this workspace',
        });
      }

      // Cannot remove the owner
      if (targetMembership.role === 'owner') {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Cannot remove the workspace owner',
        });
      }

      // Only owners can remove admins
      if (
        targetMembership.role === 'admin' &&
        !hasMinRole(ctx.membership.role as WorkspaceRole, 'owner')
      ) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Only workspace owners can remove admins',
        });
      }

      // Clean up workspace membership along with all workspace-scoped space
      // memberships, page permissions, and API keys so re-inviting at a lower
      // role never resurrects old access.
      await adminDb.transaction(async (tx) => {
        await tx
          .delete(spaceMembers)
          .where(
            and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.userId, input.userId)
            )
          );

        await tx
          .delete(pagePermissions)
          .where(
            and(
              eq(pagePermissions.workspaceId, ctx.workspace.id),
              eq(pagePermissions.principalId, input.userId),
              eq(pagePermissions.principalType, 'user')
            )
          );

        await tx
          .update(apiKeys)
          .set({ revokedAt: sql`now()` })
          .where(
            and(
              eq(apiKeys.workspaceId, ctx.workspace.id),
              eq(apiKeys.userId, input.userId)
            )
          );

        await tx
          .delete(workspaceMembers)
          .where(
            and(
              eq(workspaceMembers.workspaceId, ctx.workspace.id),
              eq(workspaceMembers.userId, input.userId)
            )
          );
      });

      return { success: true };
    }),
});
