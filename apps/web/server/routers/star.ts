import { z } from 'zod';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';

import { pages, userStars, withWorkspace } from '@nogaps/db';
import type { WorkspaceRole } from '@nogaps/shared';
import { router, workspaceProcedure } from '../trpc';
import { buildAccessiblePagesFilter, requirePageAccessById } from '../access';

export const starRouter = router({
  /**
   * Toggle a per-user star on a page. Requires `view_page` access to the
   * target non-deleted page (any workspace role including viewer or guest).
   */
  toggle: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.user!.id!;
      const userRole = ctx.membership.role as WorkspaceRole;

      return withWorkspace(ctx.workspace.id, async (db) => {
        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId,
          userRole,
          pageId: input.pageId,
          action: 'view_page',
        });

        const [existing] = await db
          .select({ id: userStars.id })
          .from(userStars)
          .where(
            and(
              eq(userStars.workspaceId, ctx.workspace.id),
              eq(userStars.userId, userId),
              eq(userStars.pageId, input.pageId)
            )
          )
          .limit(1);

        if (existing) {
          await db
            .delete(userStars)
            .where(
              and(
                eq(userStars.workspaceId, ctx.workspace.id),
                eq(userStars.userId, userId),
                eq(userStars.pageId, input.pageId)
              )
            );
          return { starred: false, pageId: input.pageId };
        }

        const [maxRow] = await db
          .select({
            maxSortOrder: sql<number>`COALESCE(MAX(${userStars.sortOrder}), -1)`,
          })
          .from(userStars)
          .where(
            and(
              eq(userStars.workspaceId, ctx.workspace.id),
              eq(userStars.userId, userId)
            )
          );

        const nextSortOrder = Number(maxRow?.maxSortOrder ?? -1) + 1;

        await db
          .insert(userStars)
          .values({
            workspaceId: ctx.workspace.id,
            userId,
            pageId: input.pageId,
            sortOrder: nextSortOrder,
          })
          .onConflictDoNothing();

        return { starred: true, pageId: input.pageId };
      });
    }),

  /**
   * Reorder the current user's starred pages. Verifies `view_page` access to
   * every provided page ID before updating `sort_order`.
   */
  reorder: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        pageIds: z.array(z.string().uuid()).max(500),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.user!.id!;
      const userRole = ctx.membership.role as WorkspaceRole;
      const uniquePageIds = Array.from(new Set(input.pageIds));

      return withWorkspace(ctx.workspace.id, async (db) => {
        if (uniquePageIds.length === 0) {
          return { starredPageIds: [] as string[] };
        }

        const pageFilter = await buildAccessiblePagesFilter(db, {
          workspaceId: ctx.workspace.id,
          userId,
          userRole,
        });

        if (!pageFilter.allowed) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Page not found',
          });
        }

        const conditions = [
          eq(pages.workspaceId, ctx.workspace.id),
          isNull(pages.deletedAt),
          inArray(pages.id, uniquePageIds),
        ];
        if (pageFilter.condition) {
          conditions.push(pageFilter.condition);
        }

        const accessibleRows = await db
          .select({ id: pages.id })
          .from(pages)
          .where(and(...conditions));

        if (accessibleRows.length !== uniquePageIds.length) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Page not found',
          });
        }

        for (let i = 0; i < uniquePageIds.length; i++) {
          await db
            .update(userStars)
            .set({ sortOrder: i })
            .where(
              and(
                eq(userStars.workspaceId, ctx.workspace.id),
                eq(userStars.userId, userId),
                eq(userStars.pageId, uniquePageIds[i]!)
              )
            );
        }

        const orderedStars = await db
          .select({ pageId: userStars.pageId })
          .from(userStars)
          .where(
            and(
              eq(userStars.workspaceId, ctx.workspace.id),
              eq(userStars.userId, userId)
            )
          )
          .orderBy(asc(userStars.sortOrder), asc(userStars.createdAt));

        const accessibleSet = new Set(accessibleRows.map((row) => row.id));
        const starredPageIds = orderedStars
          .map((row) => row.pageId)
          .filter((pageId) => accessibleSet.has(pageId));

        return { starredPageIds };
      });
    }),
});
