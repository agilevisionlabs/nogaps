import { z } from 'zod';
import { and, eq, sql } from 'drizzle-orm';

import { userStars, withWorkspace } from '@nogaps/db';
import type { WorkspaceRole } from '@nogaps/shared';
import { router, workspaceProcedure } from '../trpc';
import { requirePageAccessById } from '../access';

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
});
