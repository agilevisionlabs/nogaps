import { z } from 'zod';
import { and, asc, eq, sql, isNull, desc } from 'drizzle-orm';

import { router, workspaceProcedure } from '../trpc';
import { withWorkspace } from '@nogaps/db';
import { pages, spaces } from '@nogaps/db';
import { buildSearchExcerpt } from '@nogaps/markdown';
import { searchSchema } from '@nogaps/shared';
import type { WorkspaceRole } from '@nogaps/shared';
import { buildAccessiblePagesFilter } from '../access';

// ─── Router ─────────────────────────────────────────────────────────────────

export const searchRouter = router({
  query: workspaceProcedure
    .input(searchSchema.extend({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      const limit = input.limit ?? 50;
      const offset = input.offset ?? 0;
      const results = await withWorkspace(ctx.workspace.id, async (db) => {
        const accessFilter = await buildAccessiblePagesFilter(db, {
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          spaceId: input.spaceId,
          requireSpaceAccess: Boolean(input.spaceId),
        });

        if (!accessFilter.allowed) {
          return [];
        }

        const tsQuery = sql`plainto_tsquery('english', ${input.query})`;

        const conditions = [
          eq(pages.workspaceId, ctx.workspace.id),
          eq(spaces.workspaceId, ctx.workspace.id),
          sql`${pages.contentTsv} @@ ${tsQuery}`,
          isNull(pages.deletedAt),
        ];

        if (accessFilter.condition) {
          conditions.push(accessFilter.condition);
        }

        return db
          .select({
            id: pages.id,
            title: pages.title,
            filePath: pages.filePath,
            spaceId: pages.spaceId,
            spaceName: spaces.name,
            contentPlain: pages.contentPlain,
            rank: sql<number>`ts_rank(${pages.contentTsv}, ${tsQuery})`,
          })
          .from(pages)
          .innerJoin(spaces, eq(pages.spaceId, spaces.id))
          .where(and(...conditions))
          .orderBy(
            desc(sql`ts_rank(${pages.contentTsv}, ${tsQuery})`),
            asc(pages.id)
          )
          .limit(limit)
          .offset(offset);
      });

      return results.map((row) => ({
        id: row.id,
        title: row.title,
        filePath: row.filePath,
        spaceId: row.spaceId,
        spaceName: row.spaceName,
        excerpt: buildSearchExcerpt(row.contentPlain, input.query),
        rank: row.rank,
      }));
    }),
});
