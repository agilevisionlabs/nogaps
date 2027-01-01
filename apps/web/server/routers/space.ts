import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { eq, and, inArray, isNull, sql } from 'drizzle-orm';
import { router, workspaceProcedure } from '../trpc';
import {
  adminDb,
  withWorkspace,
  pages,
  spaces,
  spaceMembers,
  workspaceMembers,
  users,
} from '@nogaps/db';
import { createSpaceSchema } from '@nogaps/shared';
import { createEventEmitter } from '../webhooks/trpc-helper';
import {
  canPerformAction,
  hasMinRole,
  resolveEffectiveLevel,
} from '@nogaps/permissions';
import type {
  EffectiveLevel,
  SpaceRole,
  SpaceVisibility,
  WorkspaceRole,
} from '@nogaps/shared';
import { createWorkspaceStorageBackend } from '../storage-backend';
import { listAccessibleSpaces, requireSpaceNavigationAccess } from '../access';

export const spaceRouter = router({
  // ─── List accessible spaces ───────────────────────────────────────────
  list: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user!.id!;
      return withWorkspace(ctx.workspace.id, async (db) => {
        const accessibleSpaces = await listAccessibleSpaces(db, {
          workspaceId: ctx.workspace.id,
          userId,
          userRole,
        });

        if (accessibleSpaces.length === 0) {
          return [];
        }

        const pageCountRows = await db
          .select({
            spaceId: pages.spaceId,
            count: sql<number>`count(*)::int`,
          })
          .from(pages)
          .where(
            and(
              eq(pages.workspaceId, ctx.workspace.id),
              isNull(pages.deletedAt),
              inArray(
                pages.spaceId,
                accessibleSpaces.map((s) => s.id)
              )
            )
          )
          .groupBy(pages.spaceId);

        const pageCountBySpaceId = new Map<string, number>(
          pageCountRows.map((row) => [row.spaceId, Number(row.count)])
        );

        if (hasMinRole(userRole, 'admin')) {
          return accessibleSpaces.map((space) => ({
            ...space,
            pageCount: pageCountBySpaceId.get(space.id) ?? 0,
            effectiveLevel: 'admin' as EffectiveLevel,
            canEdit: true,
          }));
        }

        const memberRows = await db
          .select({ spaceId: spaceMembers.spaceId, role: spaceMembers.role })
          .from(spaceMembers)
          .where(
            and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.userId, userId)
            )
          );
        const spaceRoleById = new Map<string, SpaceRole>(
          memberRows.map((row) => [row.spaceId, row.role as SpaceRole])
        );

        return accessibleSpaces.map((space) => {
          const effectiveLevel = resolveEffectiveLevel({
            workspaceRole: userRole,
            spaceVisibility: (space.visibility === 'private'
              ? 'private'
              : 'open') as SpaceVisibility,
            spaceRole: spaceRoleById.get(space.id) ?? null,
          });
          return {
            ...space,
            pageCount: pageCountBySpaceId.get(space.id) ?? 0,
            effectiveLevel,
            canEdit: canPerformAction(effectiveLevel, 'edit_page'),
          };
        });
      });
    }),

  // ─── Get a space by slug ───────────────────────────────────────────────
  getBySlug: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        slug: z.string(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user!.id!;
      const space = await withWorkspace(ctx.workspace.id, async (db) => {
        return db.query.spaces.findFirst({
          where: and(
            eq(spaces.workspaceId, ctx.workspace.id),
            eq(spaces.slug, input.slug)
          ),
        });
      });

      if (!space) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Space not found',
        });
      }

      const { space: authorizedSpace } = await requireSpaceNavigationAccess({
        workspaceId: ctx.workspace.id,
        userId,
        userRole,
        spaceId: space.id,
      });

      let effectiveLevel: EffectiveLevel | null;
      if (hasMinRole(userRole, 'admin')) {
        effectiveLevel = 'admin';
      } else {
        const memberRow = await withWorkspace(ctx.workspace.id, async (db) => {
          return db.query.spaceMembers.findFirst({
            where: and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.spaceId, authorizedSpace.id),
              eq(spaceMembers.userId, userId)
            ),
          });
        });
        effectiveLevel = resolveEffectiveLevel({
          workspaceRole: userRole,
          spaceVisibility: (authorizedSpace.visibility === 'private'
            ? 'private'
            : 'open') as SpaceVisibility,
          spaceRole: (memberRow?.role as SpaceRole | undefined) ?? null,
        });
      }

      return {
        ...authorizedSpace,
        effectiveLevel,
        canEdit: canPerformAction(effectiveLevel, 'edit_page'),
      };
    }),

  // ─── Create a space ────────────────────────────────────────────────────
  create: workspaceProcedure
    .input(
      createSpaceSchema.extend({
        workspaceId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = ctx.user;

      if (!actor?.id) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      const actorId = actor.id;

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to create spaces',
        });
      }

      // Check for duplicate slug within the workspace
      const existing = await withWorkspace(ctx.workspace.id, async (db) => {
        return db.query.spaces.findFirst({
          where: and(
            eq(spaces.workspaceId, ctx.workspace.id),
            eq(spaces.slug, input.slug)
          ),
        });
      });

      if (existing) {
        throw new TRPCError({
          code: 'CONFLICT',
          message: 'A space with this slug already exists in this workspace',
        });
      }

      // Determine the git path for this space
      const gitPath = input.slug;

      // Get the max sort order
      const maxOrder = await withWorkspace(ctx.workspace.id, async (db) => {
        const result = await db
          .select({
            maxOrder: sql<number>`COALESCE(MAX(${spaces.sortOrder}), 0)`,
          })
          .from(spaces)
          .where(eq(spaces.workspaceId, ctx.workspace.id));
        return result[0]?.maxOrder ?? 0;
      });

      // Create the directory structure in the storage backend before
      // persisting the space row. Storage writes are not transactional, so
      // this avoids leaving behind a DB record when the repo is missing or
      // uninitialized.
      const backend = createWorkspaceStorageBackend(ctx.workspace);

      const commitMeta = {
        authorId: actorId,
        authorName: actor.name ?? actor.email ?? 'Unknown',
        authorEmail: actor.email ?? '',
        message: `Create space: ${input.name}`,
      };

      // Write the initial files for the space
      await backend.writeFile(
        `${gitPath}/_space.yaml`,
        Buffer.from(
          `name: ${input.name}\nslug: ${input.slug}\nvisibility: ${input.visibility}\n`
        ),
        commitMeta
      );

      await backend.writeFile(
        `${gitPath}/index.md`,
        Buffer.from(`# ${input.name}\n\n${input.description ?? ''}\n`),
        commitMeta
      );

      // Insert space using workspace-scoped connection after storage writes succeed.
      const [space] = await withWorkspace(ctx.workspace.id, async (db) => {
        const [created] = await db
          .insert(spaces)
          .values({
            workspaceId: ctx.workspace.id,
            name: input.name,
            slug: input.slug,
            icon: input.icon,
            description: input.description,
            visibility: input.visibility,
            gitPath,
            sortOrder: maxOrder + 1,
          })
          .returning();

        return [created];
      });

      const spaceEmitter = createEventEmitter(ctx.workspace.id);
      spaceEmitter.emit({
        type: 'space.created',
        data: { id: space.id, name: space.name, slug: space.slug },
      });
      spaceEmitter.flush();

      return space;
    }),

  // ─── Update a space ────────────────────────────────────────────────────
  update: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        spaceId: z.string().uuid(),
        name: z.string().trim().min(1).max(100).optional(),
        icon: z.string().max(32).nullable().optional(),
        description: z.string().max(500).nullable().optional(),
        visibility: z.enum(['open', 'private']).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const actor = ctx.user;

      if (!actor?.id) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to update space settings',
        });
      }

      // Verify the space belongs to this workspace
      const space = await withWorkspace(ctx.workspace.id, async (db) => {
        return db.query.spaces.findFirst({
          where: and(
            eq(spaces.id, input.spaceId),
            eq(spaces.workspaceId, ctx.workspace.id)
          ),
        });
      });

      if (!space) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Space not found',
        });
      }

      const updates: Partial<typeof spaces.$inferInsert> = {};
      if (input.name !== undefined) updates.name = input.name;
      if (input.icon !== undefined) {
        const trimmedIcon = input.icon?.trim() ?? '';
        updates.icon = trimmedIcon.length > 0 ? trimmedIcon : null;
      }
      if (input.description !== undefined) {
        const trimmedDescription = input.description?.trim() ?? '';
        updates.description =
          trimmedDescription.length > 0 ? trimmedDescription : null;
      }
      if (input.visibility !== undefined) updates.visibility = input.visibility;

      if (Object.keys(updates).length === 0) {
        return space;
      }

      const nextName = updates.name ?? space.name;
      const nextVisibility = updates.visibility ?? space.visibility;

      if (nextName !== space.name || nextVisibility !== space.visibility) {
        const backend = createWorkspaceStorageBackend(ctx.workspace);
        await backend.writeFile(
          `${space.gitPath}/_space.yaml`,
          Buffer.from(
            `name: ${nextName}\nslug: ${space.slug}\nvisibility: ${nextVisibility}\n`
          ),
          {
            authorId: actor.id,
            authorName: actor.name ?? actor.email ?? 'Unknown',
            authorEmail: actor.email ?? '',
            message: `Update space: ${nextName}`,
          }
        );
      }

      const [updated] = await withWorkspace(ctx.workspace.id, async (db) => {
        return db
          .update(spaces)
          .set(updates)
          .where(
            and(
              eq(spaces.id, input.spaceId),
              eq(spaces.workspaceId, ctx.workspace.id)
            )
          )
          .returning();
      });

      return updated;
    }),

  // ─── Delete a space ────────────────────────────────────────────────────
  delete: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        spaceId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to delete spaces',
        });
      }

      // Verify the space belongs to this workspace
      const space = await withWorkspace(ctx.workspace.id, async (db) => {
        return db.query.spaces.findFirst({
          where: and(
            eq(spaces.id, input.spaceId),
            eq(spaces.workspaceId, ctx.workspace.id)
          ),
        });
      });

      if (!space) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Space not found',
        });
      }

      await withWorkspace(ctx.workspace.id, async (db) => {
        await db
          .delete(spaces)
          .where(
            and(
              eq(spaces.id, input.spaceId),
              eq(spaces.workspaceId, ctx.workspace.id)
            )
          );
      });

      return { success: true };
    }),

  // ─── Reorder spaces ───────────────────────────────────────────────────
  reorder: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        spaceIds: z.array(z.string().uuid()).max(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to reorder spaces',
        });
      }

      await withWorkspace(ctx.workspace.id, async (db) => {
        const updates = input.spaceIds.map((spaceId, index) =>
          db
            .update(spaces)
            .set({ sortOrder: index })
            .where(
              and(
                eq(spaces.id, spaceId),
                eq(spaces.workspaceId, ctx.workspace.id)
              )
            )
        );
        await Promise.all(updates);
      });

      return { success: true };
    }),

  // ─── List space members ───────────────────────────────────────────────
  listMembers: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        spaceId: z.string().uuid(),
      })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to view space members',
        });
      }

      return withWorkspace(ctx.workspace.id, async (db) => {
        const space = await db.query.spaces.findFirst({
          where: and(
            eq(spaces.id, input.spaceId),
            eq(spaces.workspaceId, ctx.workspace.id)
          ),
        });

        if (!space) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Space not found',
          });
        }

        return db
          .select({
            spaceId: spaceMembers.spaceId,
            userId: spaceMembers.userId,
            role: spaceMembers.role,
            createdAt: spaceMembers.createdAt,
            email: users.email,
            name: users.name,
            avatarUrl: users.avatarUrl,
          })
          .from(spaceMembers)
          .innerJoin(users, eq(spaceMembers.userId, users.id))
          .where(
            and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.spaceId, input.spaceId)
            )
          );
      });
    }),

  // ─── Add space member ─────────────────────────────────────────────────
  addMember: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        spaceId: z.string().uuid(),
        userId: z.string().uuid(),
        role: z.enum(['editor', 'viewer']),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to manage space members',
        });
      }

      // Verify target user belongs to this workspace
      const wsMember = await adminDb.query.workspaceMembers.findFirst({
        where: and(
          eq(workspaceMembers.workspaceId, ctx.workspace.id),
          eq(workspaceMembers.userId, input.userId)
        ),
      });

      if (!wsMember) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'User is not a member of this workspace',
        });
      }

      // Verify space exists
      const space = await withWorkspace(ctx.workspace.id, async (db) => {
        return db.query.spaces.findFirst({
          where: and(
            eq(spaces.id, input.spaceId),
            eq(spaces.workspaceId, ctx.workspace.id)
          ),
        });
      });

      if (!space) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Space not found',
        });
      }

      const [member] = await withWorkspace(ctx.workspace.id, async (db) => {
        return db
          .insert(spaceMembers)
          .values({
            workspaceId: ctx.workspace.id,
            spaceId: input.spaceId,
            userId: input.userId,
            role: input.role,
          })
          .onConflictDoUpdate({
            target: [spaceMembers.spaceId, spaceMembers.userId],
            set: { role: input.role },
          })
          .returning();
      });

      return member;
    }),

  // ─── Remove space member ──────────────────────────────────────────────
  removeMember: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        spaceId: z.string().uuid(),
        userId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      if (!hasMinRole(userRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'You must be an admin to manage space members',
        });
      }

      await withWorkspace(ctx.workspace.id, async (db) => {
        await db
          .delete(spaceMembers)
          .where(
            and(
              eq(spaceMembers.workspaceId, ctx.workspace.id),
              eq(spaceMembers.spaceId, input.spaceId),
              eq(spaceMembers.userId, input.userId)
            )
          );
      });

      return { success: true };
    }),
});
