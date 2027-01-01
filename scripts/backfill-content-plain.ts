/**
 * Backfill `pages.content_plain` for existing pages that were created before
 * plain-text search content storage was introduced.
 *
 * Usage:
 *   pnpm db:backfill-search-plain [--dry-run] [--batch-size=100]
 */

import { config } from 'dotenv';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { and, eq, isNull } from 'drizzle-orm';

import * as schema from '../packages/db/src/schema';
import { parsePage } from '../packages/markdown/src/parse';
import { stripMarkdownForExcerpt } from '../packages/markdown/src/extract';
import { createWorkspaceStorageBackend } from '../apps/web/server/storage-backend';

config({
  path: path.resolve(process.cwd(), 'apps/web/.env.local'),
  quiet: true,
});
config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true });

function parseArgs(argv: string[]) {
  const dryRun = argv.includes('--dry-run');
  const batchArg = argv.find((arg) => arg.startsWith('--batch-size='));
  const parsedBatch = batchArg
    ? Number.parseInt(batchArg.split('=')[1], 10)
    : 100;
  const batchSize =
    Number.isFinite(parsedBatch) && parsedBatch > 0 ? parsedBatch : 100;
  return { dryRun, batchSize };
}

async function main() {
  const { dryRun, batchSize } = parseArgs(process.argv.slice(2));
  const databaseUrl =
    process.env.DATABASE_ADMIN_URL?.trim() || process.env.DATABASE_URL?.trim();

  if (!databaseUrl) {
    throw new Error(
      'DATABASE_ADMIN_URL or DATABASE_URL environment variable is required'
    );
  }

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });

  let totalProcessed = 0;
  let totalUpdated = 0;
  let totalSkipped = 0;

  try {
    const allWorkspaces = await db.select().from(schema.workspaces);
    console.log(
      `[backfill-content-plain] Scanning ${allWorkspaces.length} workspace(s) (dryRun=${dryRun}, batchSize=${batchSize})`
    );

    for (const workspace of allWorkspaces) {
      let backend;
      try {
        backend = createWorkspaceStorageBackend(workspace);
      } catch (err) {
        console.warn(
          `[backfill-content-plain] Skipping workspace ${workspace.slug} (${workspace.id}):`,
          err instanceof Error ? err.message : err
        );
        continue;
      }

      const pendingPages = await db
        .select({
          id: schema.pages.id,
          filePath: schema.pages.filePath,
        })
        .from(schema.pages)
        .where(
          and(
            eq(schema.pages.workspaceId, workspace.id),
            isNull(schema.pages.contentPlain)
          )
        );

      if (pendingPages.length === 0) {
        continue;
      }

      console.log(
        `[backfill-content-plain] Workspace "${workspace.slug}": ${pendingPages.length} page(s) to backfill`
      );

      for (let i = 0; i < pendingPages.length; i += batchSize) {
        const batch = pendingPages.slice(i, i + batchSize);
        for (const page of batch) {
          totalProcessed += 1;
          try {
            const raw = await backend.readFile(page.filePath);
            const parsed = parsePage(raw.toString('utf-8'));
            const contentPlain = stripMarkdownForExcerpt(parsed.content);

            if (!dryRun) {
              await db
                .update(schema.pages)
                .set({ contentPlain })
                .where(
                  and(
                    eq(schema.pages.id, page.id),
                    eq(schema.pages.workspaceId, workspace.id)
                  )
                );
            }
            totalUpdated += 1;
          } catch (err) {
            totalSkipped += 1;
            console.warn(
              `[backfill-content-plain] Failed to read/update page ${page.id} (${page.filePath}):`,
              err instanceof Error ? err.message : err
            );
          }
        }
      }
    }

    console.log(
      `[backfill-content-plain] Done. processed=${totalProcessed} updated=${totalUpdated} skipped=${totalSkipped}`
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error('[backfill-content-plain] Fatal error:', err);
  process.exit(1);
});
