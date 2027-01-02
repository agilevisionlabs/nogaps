import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PgDialect } from 'drizzle-orm/pg-core';

import {
  buildPageFilePathPrefixFilter,
  escapeLikePattern,
  loadUsedFilePathsByPrefix,
  pickUniquePageFilePath,
  resolveUniquePageFilePath,
} from '../../apps/web/server/page-slug';

const pgDialect = new PgDialect();

function createMockDb(rows: Array<{ filePath: string }>) {
  const capturedWhereSql: Array<{ sql: string; params: unknown[] }> = [];
  let selectCalls = 0;

  const db = {
    select() {
      selectCalls += 1;
      const chain = {
        from() {
          return chain;
        },
        where(condition: Parameters<typeof pgDialect.sqlToQuery>[0]) {
          capturedWhereSql.push(pgDialect.sqlToQuery(condition));
          return Promise.resolve(rows);
        },
      };
      return chain;
    },
  };

  return {
    db: db as unknown as Parameters<typeof resolveUniquePageFilePath>[0],
    capturedWhereSql,
    getSelectCalls: () => selectCalls,
  };
}

describe('page-slug shared prefix lookup helper', () => {
  it('escapes PostgreSQL LIKE wildcards (%, _, \\) literally', () => {
    assert.equal(escapeLikePattern('docs/hello-world'), 'docs/hello-world');
    assert.equal(
      escapeLikePattern('team_a/100%_done\\draft'),
      'team\\_a/100\\%\\_done\\\\draft'
    );
  });

  it('preserves exact slug numbering (base.md, base-2.md, base-3.md)', () => {
    assert.equal(
      pickUniquePageFilePath('docs', 'guide', new Set()),
      'docs/guide.md'
    );
    assert.equal(
      pickUniquePageFilePath('docs', 'guide', new Set(['docs/guide.md'])),
      'docs/guide-2.md'
    );
    assert.equal(
      pickUniquePageFilePath(
        'docs',
        'guide',
        new Set(['docs/guide.md', 'docs/guide-2.md'])
      ),
      'docs/guide-3.md'
    );
    assert.equal(
      pickUniquePageFilePath(
        'docs',
        'guide',
        new Set(['docs/guide.md', 'docs/guide-3.md'])
      ),
      'docs/guide-2.md'
    );
  });

  it('buildPageFilePathPrefixFilter emits escaped LIKE predicate', () => {
    const query = pgDialect.sqlToQuery(
      buildPageFilePathPrefixFilter('team_a/50%/')
    );
    assert.match(query.sql, /LIKE .* ESCAPE '\\'/);
    assert.deepEqual(query.params, ['team\\_a/50\\%/%']);
  });

  it('resolveUniquePageFilePath runs a single prefix-scoped query without filtering deleted_at', async () => {
    const mock = createMockDb([
      { filePath: 'team_a/100%/guide.md' },
      { filePath: 'team_a/100%/guide-2.md' },
    ]);

    const resolved = await resolveUniquePageFilePath(mock.db, {
      workspaceId: '11111111-1111-4111-8111-111111111111',
      directory: 'team_a/100%',
      baseSlug: 'guide',
    });

    assert.equal(resolved, 'team_a/100%/guide-3.md');
    assert.equal(mock.getSelectCalls(), 1);
    assert.equal(mock.capturedWhereSql.length, 1);

    const where = mock.capturedWhereSql[0]!;
    assert.match(where.sql, /LIKE .* ESCAPE '\\'/);
    assert.equal(
      where.sql.includes('deleted_at'),
      false,
      'Prefix lookup must include soft-deleted rows to match non-partial unique index'
    );
    assert.ok(where.params.includes('team_a/100%/guide.md'));
    assert.ok(where.params.includes('team\\_a/100\\%/guide-%.md'));
  });

  it('loadUsedFilePathsByPrefix returns Set of matching paths with escaped prefix', async () => {
    const mock = createMockDb([
      { filePath: 'space_1/a.md' },
      { filePath: 'space_1/b.md' },
    ]);

    const used = await loadUsedFilePathsByPrefix(
      mock.db,
      '11111111-1111-4111-8111-111111111111',
      'space_1/'
    );

    assert.equal(mock.getSelectCalls(), 1);
    assert.deepEqual([...used].sort(), ['space_1/a.md', 'space_1/b.md']);
    const where = mock.capturedWhereSql[0]!;
    assert.match(where.sql, /LIKE .* ESCAPE '\\'/);
    assert.equal(where.sql.includes('deleted_at'), false);
    assert.ok(where.params.includes('space\\_1/%'));
  });

  it('enforces shared prefix lookup and batched revalidation contracts across page mutation endpoints', async () => {
    const [pageRouterSrc, restRouteSrc, mcpPagesSrc, revalidationSrc] =
      await Promise.all([
        fs.readFile(
          path.resolve(process.cwd(), 'apps/web/server/routers/page.ts'),
          'utf-8'
        ),
        fs.readFile(
          path.resolve(process.cwd(), 'apps/web/app/api/v1/pages/route.ts'),
          'utf-8'
        ),
        fs.readFile(
          path.resolve(process.cwd(), 'apps/web/server/mcp/tools/pages.ts'),
          'utf-8'
        ),
        fs.readFile(
          path.resolve(
            process.cwd(),
            'apps/web/server/published-revalidation.ts'
          ),
          'utf-8'
        ),
      ]);

    assert.match(pageRouterSrc, /resolveUniquePageFilePath/);
    assert.match(pageRouterSrc, /loadUsedFilePathsByPrefix/);
    assert.match(pageRouterSrc, /recordSlugHistoryBatch/);
    assert.match(pageRouterSrc, /revalidatePublishedSlugsForPages/);
    assert.equal(
      pageRouterSrc.includes('while (true)'),
      false,
      'pageRouter.update must not use a sequential while (true) transaction loop'
    );
    assert.equal(
      pageRouterSrc.includes(
        'pageMovePlan.map((moved) => revalidatePublishedSlugsForPage'
      ),
      false,
      'pageRouter.move must not fan out Promise.all revalidatePublishedSlugsForPage calls'
    );

    assert.match(restRouteSrc, /resolveUniquePageFilePath/);
    assert.match(mcpPagesSrc, /resolveUniquePageFilePath/);

    assert.match(
      revalidationSrc,
      /export async function revalidatePublishedSlugsForPages/
    );
    assert.match(revalidationSrc, /inArray\(shareLinks\.pageId/);
    assert.match(
      revalidationSrc,
      /export async function revalidatePublishedSlugsForPage[\s\S]*revalidatePublishedSlugsForPages\(\[pageId\]\)/
    );
  });
});
