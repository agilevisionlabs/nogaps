import { and, eq, or, sql, type SQL } from 'drizzle-orm';

import { pages, type Database } from '@nogaps/db';

/**
 * Escapes PostgreSQL LIKE wildcard characters (`\`, `%`, `_`) so prefixes
 * match literally when paired with `ESCAPE '\'`.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * Builds a prefix-scoped SQL predicate for `pages.file_path` using an escaped
 * `LIKE` pattern. Combined with the `workspace_id` equality predicate, this
 * filters non-matching paths server-side to avoid unnecessary heap fetches and
 * reduce rows transferred over the wire (note: a B-tree range scan on
 * `LIKE 'prefix%'` requires `text_pattern_ops` or `C` collation).
 */
export function buildPageFilePathPrefixFilter(prefix: string): SQL {
  return sql`${pages.filePath} LIKE ${`${escapeLikePattern(prefix)}%`} ESCAPE '\\'`;
}

/**
 * Selects a unique markdown file path in `directory` using the numbering
 * scheme `base.md`, `base-2.md`, `base-3.md`, ...
 */
export function pickUniquePageFilePath(
  directory: string,
  baseSlug: string,
  existingPaths: ReadonlySet<string>
): string {
  const basePath = `${directory}/${baseSlug}.md`;
  if (!existingPaths.has(basePath)) {
    return basePath;
  }

  let counter = 2;
  while (existingPaths.has(`${directory}/${baseSlug}-${counter}.md`)) {
    counter++;
  }
  return `${directory}/${baseSlug}-${counter}.md`;
}

/**
 * Resolves a unique page `filePath` within a workspace using a single
 * prefix-scoped query against `pages.file_path`.
 *
 * Intentionally includes soft-deleted rows so deduplication matches the
 * non-partial unique index `pages_workspace_id_file_path_idx`.
 */
export async function resolveUniquePageFilePath(
  db: Database,
  opts: {
    workspaceId: string;
    directory: string;
    baseSlug: string;
  }
): Promise<string> {
  const basePath = `${opts.directory}/${opts.baseSlug}.md`;
  const suffixPattern = `${escapeLikePattern(`${opts.directory}/${opts.baseSlug}-`)}%.md`;

  const existingRows = await db
    .select({ filePath: pages.filePath })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, opts.workspaceId),
        or(
          eq(pages.filePath, basePath),
          sql`${pages.filePath} LIKE ${suffixPattern} ESCAPE '\\'`
        )
      )
    );

  const existingPaths = new Set(existingRows.map((row) => row.filePath));
  return pickUniquePageFilePath(opts.directory, opts.baseSlug, existingPaths);
}

/**
 * Loads all `pages.file_path` values in a workspace matching the given literal
 * prefix (including soft-deleted rows to match the non-partial unique index).
 */
export async function loadUsedFilePathsByPrefix(
  db: Database,
  workspaceId: string,
  prefix: string
): Promise<Set<string>> {
  const rows = await db
    .select({ filePath: pages.filePath })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, workspaceId),
        buildPageFilePathPrefixFilter(prefix)
      )
    );

  return new Set(rows.map((row) => row.filePath));
}
