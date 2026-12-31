import { and, eq, isNull, sql } from 'drizzle-orm';
import { RE2JS } from 're2js';
import { z } from 'zod';
import { pages } from '@nogaps/db';

import {
  buildAccessiblePagesFilter,
  requirePageAccessById,
} from '@/server/access';
import { buildLineStructure, extractOutline } from '../markdown-structure';
import {
  errorText,
  jsonText,
  runWithWorkspace,
  runWithWorkspaceSession,
  type McpServer,
  type ToolSessionCtx,
} from '../runtime';

async function loadPageContent(
  ctx: ToolSessionCtx,
  pageId: string
): Promise<{ title: string; content: string } | null> {
  const lookup = await ctx.withDb(async (db) => {
    const workspace = await ctx.getWorkspace(db);
    try {
      const { page } = await requirePageAccessById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pageId,
        action: 'view_page',
      });
      return { page, workspace };
    } catch {
      return null;
    }
  });

  if (!lookup) return null;

  const { parsePage } = await import('@nogaps/markdown');
  const raw = await ctx
    .storage(lookup.workspace)
    .readFile(lookup.page.filePath);
  const parsed = parsePage(raw.toString('utf-8'));
  return { title: lookup.page.title, content: parsed.content };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function registerSearchTools(server: McpServer) {
  server.registerTool(
    'search_pages',
    {
      title: 'Search pages',
      description:
        'Full-text search across accessible page titles and content in the workspace. Returns matching pages ordered by relevance.',
      inputSchema: z.object({
        q: z.string().min(1).max(200).describe('Search query (plain text)'),
        spaceId: z
          .string()
          .uuid()
          .optional()
          .describe('Limit search to a single space'),
        limit: z.number().int().min(1).max(100).default(20),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ q, spaceId, limit }, { http }) =>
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
            sql`${pages.contentTsv} @@ plainto_tsquery('english', ${q})`,
          ];
          if (accessFilter.condition) conditions.push(accessFilter.condition);

          const rows = await db
            .select({
              id: pages.id,
              title: pages.title,
              spaceId: pages.spaceId,
              filePath: pages.filePath,
              lastModifiedAt: pages.lastModifiedAt,
              rank: sql<number>`ts_rank(${pages.contentTsv}, plainto_tsquery('english', ${q}))`,
            })
            .from(pages)
            .where(and(...conditions))
            .orderBy(
              sql`ts_rank(${pages.contentTsv}, plainto_tsquery('english', ${q})) DESC`
            )
            .limit(limit);

          return jsonText(rows);
        }
      )
  );

  server.registerTool(
    'page_head',
    {
      title: 'Page head',
      description:
        'Read the first N lines of a page. Useful for previewing without loading full content.',
      inputSchema: z.object({
        id: z.string().uuid(),
        lines: z.number().int().min(1).max(2000).default(50),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, lines }, { http }) =>
      runWithWorkspaceSession(http?.authInfo, async (ctx) => {
        const page = await loadPageContent(ctx, id);
        if (!page) return errorText('Page not found');
        const split = page.content.split('\n');
        return jsonText({
          id,
          title: page.title,
          totalLines: split.length,
          lines: split.slice(0, lines),
        });
      })
  );

  server.registerTool(
    'page_tail',
    {
      title: 'Page tail',
      description: 'Read the last N lines of a page.',
      inputSchema: z.object({
        id: z.string().uuid(),
        lines: z.number().int().min(1).max(2000).default(50),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, lines }, { http }) =>
      runWithWorkspaceSession(http?.authInfo, async (ctx) => {
        const page = await loadPageContent(ctx, id);
        if (!page) return errorText('Page not found');
        const split = page.content.split('\n');
        return jsonText({
          id,
          title: page.title,
          totalLines: split.length,
          lines: split.slice(Math.max(0, split.length - lines)),
        });
      })
  );

  server.registerTool(
    'page_section',
    {
      title: 'Page section by line range',
      description:
        'Read a specific line range from a page (1-indexed, inclusive). Use this to fetch a section after locating it with page_grep.',
      inputSchema: z.object({
        id: z.string().uuid(),
        startLine: z.number().int().min(1),
        endLine: z.number().int().min(1),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, startLine, endLine }, { http }) =>
      runWithWorkspaceSession(http?.authInfo, async (ctx) => {
        if (endLine < startLine)
          return errorText('endLine must be >= startLine');
        if (endLine - startLine + 1 > 2000) {
          return errorText('Line range cannot exceed 2000 lines');
        }
        const page = await loadPageContent(ctx, id);
        if (!page) return errorText('Page not found');
        const split = page.content.split('\n');
        const slice = split.slice(startLine - 1, endLine);
        return jsonText({
          id,
          title: page.title,
          totalLines: split.length,
          startLine,
          endLine: Math.min(endLine, split.length),
          lines: slice,
        });
      })
  );

  server.registerTool(
    'page_outline',
    {
      title: 'Page outline',
      description:
        'List all Markdown headings in a page with their nesting path and 1-indexed startLine/endLine ranges. Use this to navigate long pages before calling page_section.',
      inputSchema: z.object({
        id: z.string().uuid(),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }, { http }) =>
      runWithWorkspaceSession(http?.authInfo, async (ctx) => {
        const page = await loadPageContent(ctx, id);
        if (!page) return errorText('Page not found');
        const totalLines = page.content.split('\n').length;
        const headings = extractOutline(page.content);
        return jsonText({
          id,
          title: page.title,
          totalLines,
          headings,
        });
      })
  );

  server.registerTool(
    'page_grep',
    {
      title: 'Grep within a page',
      description:
        'Search within a single page using a regex or literal string and return matching lines with optional surrounding context, heading path, and parsed GFM table row headers.',
      inputSchema: z.object({
        id: z.string().uuid(),
        pattern: z.string().min(1).max(200),
        regex: z
          .boolean()
          .default(false)
          .describe(
            'If true, treat pattern as a RE2 regex. Otherwise literal.'
          ),
        ignoreCase: z.boolean().default(true),
        contextLines: z
          .number()
          .int()
          .min(0)
          .max(20)
          .default(0)
          .describe('Lines of context to include before/after each match'),
        maxMatches: z.number().int().min(1).max(500).default(50),
      }),
      annotations: { readOnlyHint: true },
    },
    async (
      { id, pattern, regex, ignoreCase, contextLines, maxMatches },
      { http }
    ) =>
      runWithWorkspaceSession(http?.authInfo, async (ctx) => {
        const page = await loadPageContent(ctx, id);
        if (!page) return errorText('Page not found');

        let re: RE2JS;
        try {
          re = RE2JS.compile(
            regex ? pattern : escapeRegex(pattern),
            ignoreCase ? RE2JS.CASE_INSENSITIVE : 0
          );
        } catch (err) {
          return errorText(
            `Invalid regex: ${err instanceof Error ? err.message : String(err)}`
          );
        }

        const split = page.content.split('\n');
        const structure = buildLineStructure(split);
        const matches: Array<{
          lineNumber: number;
          line: string;
          headingPath?: string[];
          tableRow?: Record<string, string>;
          codeLanguage?: string;
          context?: { before: string[]; after: string[] };
        }> = [];

        for (let i = 0; i < split.length && matches.length < maxMatches; i++) {
          if (!re.matcher(split[i]).find()) continue;
          const meta = structure[i];
          const entry: (typeof matches)[number] = {
            lineNumber: i + 1,
            line: split[i],
          };
          if (meta && meta.headingPath.length > 0) {
            entry.headingPath = meta.headingPath;
          }
          if (meta?.tableRow) {
            entry.tableRow = meta.tableRow;
          }
          if (meta?.codeLanguage) {
            entry.codeLanguage = meta.codeLanguage;
          }
          if (contextLines > 0) {
            entry.context = {
              before: split.slice(Math.max(0, i - contextLines), i),
              after: split.slice(i + 1, i + 1 + contextLines),
            };
          }
          matches.push(entry);
        }

        return jsonText({
          id,
          title: page.title,
          totalLines: split.length,
          matchCount: matches.length,
          truncated: matches.length === maxMatches,
          matches,
        });
      })
  );

  server.registerTool(
    'page_search',
    {
      title: 'Substring search within a page',
      description:
        'Find all occurrences of a substring within a page and return character offsets plus the line each match falls on. Use page_grep for line-oriented matches with context.',
      inputSchema: z.object({
        id: z.string().uuid(),
        query: z.string().min(1),
        ignoreCase: z.boolean().default(true),
        maxMatches: z.number().int().min(1).max(500).default(100),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id, query, ignoreCase, maxMatches }, { http }) =>
      runWithWorkspaceSession(http?.authInfo, async (ctx) => {
        const page = await loadPageContent(ctx, id);
        if (!page) return errorText('Page not found');

        const haystack = ignoreCase ? page.content.toLowerCase() : page.content;
        const needle = ignoreCase ? query.toLowerCase() : query;

        const offsets: number[] = [];
        let from = 0;
        while (offsets.length < maxMatches) {
          const idx = haystack.indexOf(needle, from);
          if (idx === -1) break;
          offsets.push(idx);
          from = idx + Math.max(1, needle.length);
        }

        const lineStarts = [0];
        for (let i = 0; i < page.content.length; i++) {
          if (page.content.charCodeAt(i) === 10) lineStarts.push(i + 1);
        }
        const lineForOffset = (off: number) => {
          let lo = 0;
          let hi = lineStarts.length - 1;
          while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (lineStarts[mid] <= off) lo = mid;
            else hi = mid - 1;
          }
          return lo + 1;
        };

        const matches = offsets.map((off) => ({
          offset: off,
          lineNumber: lineForOffset(off),
        }));

        return jsonText({
          id,
          title: page.title,
          matchCount: matches.length,
          truncated: matches.length === maxMatches,
          matches,
        });
      })
  );
}
