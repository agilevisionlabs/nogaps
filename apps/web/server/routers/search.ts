import { z } from 'zod';
import { and, eq, sql, isNull, desc } from 'drizzle-orm';

import { router, workspaceProcedure } from '../trpc';
import { withWorkspace } from '@nogaps/db';
import { pages, spaces } from '@nogaps/db';
import { parsePage } from '@nogaps/markdown';
import { searchSchema } from '@nogaps/shared';
import type { WorkspaceRole } from '@nogaps/shared';
import {
  buildAccessiblePagesFilter,
  requireSpaceNavigationAccess,
} from '../access';
import { createWorkspaceStorageBackend } from '../storage-backend';

function stripMarkdownForExcerpt(markdown: string): string {
  return markdown
    .replace(/^```[^\n]*\n?/gm, '')
    .replace(/^~~~[^\n]*\n?/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/^([-*_]){3,}\s*$/gm, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildSearchExcerpt(
  markdownBody: string,
  query: string,
  maxLength = 160
): string | null {
  const plain = stripMarkdownForExcerpt(markdownBody);
  if (!plain) return null;

  if (plain.length <= maxLength) {
    return plain;
  }

  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  const lowerPlain = plain.toLowerCase();

  let matchIndex = -1;
  for (const term of terms) {
    const idx = lowerPlain.indexOf(term);
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }

  if (matchIndex === -1) {
    return plain.slice(0, maxLength - 1).trimEnd() + '\u2026';
  }

  let start = Math.max(0, matchIndex - Math.floor(maxLength / 3));
  if (start > 0) {
    const nextSpace = plain.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }

  let end = Math.min(plain.length, start + maxLength);
  if (end < plain.length) {
    const prevSpace = plain.lastIndexOf(' ', end);
    if (prevSpace > start + Math.floor(maxLength / 2)) {
      end = prevSpace;
    }
  }

  const slice = plain.slice(start, end).trim();
  if (!slice) return null;

  const prefix = start > 0 ? '\u2026' : '';
  const suffix = end < plain.length ? '\u2026' : '';
  return `${prefix}${slice}${suffix}`;
}

// ─── Router ─────────────────────────────────────────────────────────────────

export const searchRouter = router({
  query: workspaceProcedure
    .input(searchSchema.extend({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;

      if (input.spaceId) {
        await requireSpaceNavigationAccess({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          spaceId: input.spaceId,
        });
      }

      const results = await withWorkspace(ctx.workspace.id, async (db) => {
        const accessFilter = await buildAccessiblePagesFilter(db, {
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          spaceId: input.spaceId,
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
            rank: sql<number>`ts_rank(${pages.contentTsv}, ${tsQuery})`,
          })
          .from(pages)
          .innerJoin(spaces, eq(pages.spaceId, spaces.id))
          .where(and(...conditions))
          .orderBy(desc(sql`ts_rank(${pages.contentTsv}, ${tsQuery})`))
          .limit(50);
      });

      if (results.length === 0) {
        return [];
      }

      const backend = createWorkspaceStorageBackend(ctx.workspace);
      return Promise.all(
        results.map(async (row) => {
          let excerpt: string | null = null;
          try {
            const raw = await backend.readFile(row.filePath);
            const parsed = parsePage(raw.toString('utf-8'));
            excerpt = buildSearchExcerpt(parsed.content, input.query);
          } catch {
            excerpt = null;
          }

          return {
            id: row.id,
            title: row.title,
            filePath: row.filePath,
            spaceId: row.spaceId,
            spaceName: row.spaceName,
            excerpt,
            rank: row.rank,
          };
        })
      );
    }),
});
