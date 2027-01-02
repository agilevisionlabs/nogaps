import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getTableColumns } from 'drizzle-orm';
import pg from 'pg';

import {
  PAGE_METADATA_COLUMNS,
  pages,
  withWorkspace,
  type PageMetadata,
} from '@nogaps/db';
import { stripMarkdownForExcerpt } from '@nogaps/markdown';
import {
  requirePageAccessById,
  requirePageAccessByIds,
  requirePageAccessByPath,
} from '@/server/access';
import {
  loadPublishedPage,
  type PublishedPageDeps,
} from '@/server/published-page';

const REPO_ROOT = path.resolve(__dirname, '../..');

type QueryArg = string | { text?: string; rowMode?: string };

function getSqlText(arg: QueryArg): string {
  if (typeof arg === 'string') return arg;
  return arg?.text ?? '';
}

describe('Page metadata column projection (PAGE_METADATA_COLUMNS)', () => {
  it('exports PAGE_METADATA_COLUMNS with every pages column except contentPlain and contentTsv', () => {
    const allColumns = Object.keys(getTableColumns(pages)).sort();
    const projectedColumns = Object.keys(PAGE_METADATA_COLUMNS).sort();

    assert.equal('contentPlain' in PAGE_METADATA_COLUMNS, false);
    assert.equal('contentTsv' in PAGE_METADATA_COLUMNS, false);

    const expected = allColumns.filter(
      (col) => col !== 'contentPlain' && col !== 'contentTsv'
    );
    assert.deepEqual(projectedColumns, expected);

    // Compile-time guard: PAGE_METADATA_COLUMNS keys must match PageMetadata keys
    type ExtraProjected = Exclude<
      keyof typeof PAGE_METADATA_COLUMNS,
      keyof PageMetadata
    >;
    type MissingProjected = Exclude<
      keyof PageMetadata,
      keyof typeof PAGE_METADATA_COLUMNS
    >;
    const keyParityCheck: [ExtraProjected, MissingProjected] extends [
      never,
      never,
    ]
      ? true
      : never = true;
    assert.equal(keyParityCheck, true);
  });

  it('requirePageAccessById, requirePageAccessByPath, and requirePageAccessByIds omit content_plain and content_tsv from SQL and returned page objects', async () => {
    const origConnect = pg.Pool.prototype.connect;
    const capturedPageQueries: string[] = [];

    const wsId = randomUUID();
    const spaceId = randomUUID();
    const pageId = randomUUID();
    const pageId2 = randomUUID();
    const userId = randomUUID();
    const now = new Date();

    const makePageTuple = (id: string, filePath: string, title: string) => [
      id,
      wsId,
      spaceId,
      null, // parentPageId
      filePath,
      title,
      'rev-1', // lastRevisionId
      now, // lastModifiedAt
      userId, // lastModifiedBy
      0, // sortOrder
      null, // deletedAt
      now, // createdAt
    ];

    const spaceTuple = [
      spaceId,
      wsId,
      'Engineering',
      'engineering',
      null,
      null,
      'open',
      'engineering',
      0,
      now,
    ];

    pg.Pool.prototype.connect = (async () => ({
      query: async (sqlArg: QueryArg) => {
        const text = getSqlText(sqlArg);
        if (text.includes('from "pages" inner join "spaces"')) {
          capturedPageQueries.push(text);
          if (text.includes('in (')) {
            return {
              rows: [
                [
                  ...makePageTuple(pageId, 'engineering/one.md', 'One'),
                  ...spaceTuple,
                ],
                [
                  ...makePageTuple(pageId2, 'engineering/two.md', 'Two'),
                  ...spaceTuple,
                ],
              ],
            };
          }
          return {
            rows: [
              [
                ...makePageTuple(pageId, 'engineering/one.md', 'One'),
                ...spaceTuple,
              ],
            ],
          };
        }
        return { rows: [] };
      },
      release: () => {},
    })) as unknown as typeof pg.Pool.prototype.connect;

    try {
      await withWorkspace(wsId, async () => {
        const byId = await requirePageAccessById({
          workspaceId: wsId,
          userId,
          userRole: 'admin',
          pageId,
          action: 'view_page',
        });
        const byPath = await requirePageAccessByPath({
          workspaceId: wsId,
          userId,
          userRole: 'admin',
          filePath: 'engineering/one.md',
          action: 'view_page',
        });
        const byIds = await requirePageAccessByIds({
          workspaceId: wsId,
          userId,
          userRole: 'admin',
          pageIds: [pageId, pageId2],
          action: 'edit_page',
        });

        for (const page of [
          byId.page,
          byPath.page,
          ...byIds.map((r) => r.page),
        ]) {
          assert.equal('contentPlain' in page, false);
          assert.equal('contentTsv' in page, false);
          assert.equal(page.workspaceId, wsId);
          assert.equal(page.spaceId, spaceId);
        }
        assert.equal(byId.page.id, pageId);
        assert.equal(byPath.page.filePath, 'engineering/one.md');
        assert.equal(byIds.length, 2);
      });

      assert.equal(capturedPageQueries.length, 3);
      for (const querySql of capturedPageQueries) {
        assert.equal(
          querySql.includes('content_plain'),
          false,
          `Unexpected content_plain in SQL: ${querySql}`
        );
        assert.equal(
          querySql.includes('content_tsv'),
          false,
          `Unexpected content_tsv in SQL: ${querySql}`
        );
        assert.equal(querySql.includes('"pages"."file_path"'), true);
        assert.equal(querySql.includes('"pages"."title"'), true);
      }
    } finally {
      pg.Pool.prototype.connect = origConnect;
    }
  });

  it('loadPublishedPage projects PAGE_METADATA_COLUMNS instead of selecting full pages rows', async () => {
    const selectedFields: Array<Record<string, unknown> | undefined> = [];
    const wsId = randomUUID();
    const spaceId = randomUUID();
    const pageId = randomUUID();
    const linkId = randomUUID();
    const now = new Date();

    const createChain = (rows: unknown[]) => {
      const chain = {
        from() {
          return chain;
        },
        innerJoin() {
          return chain;
        },
        where() {
          return chain;
        },
        orderBy() {
          return chain;
        },
        limit() {
          return chain;
        },
        then(
          onFulfilled: (value: unknown[]) => unknown,
          onRejected?: (reason: unknown) => unknown
        ) {
          return Promise.resolve(rows).then(onFulfilled, onRejected);
        },
      };
      return chain;
    };

    const deps: PublishedPageDeps = {
      adminDb: {
        select() {
          return createChain([
            {
              link: {
                id: linkId,
                workspaceId: wsId,
                pageId,
                token: 'tok-1',
                mode: 'published',
                scope: 'page',
                publishedSlug: 'docs-page',
                allowIndexing: true,
                passwordHash: null,
                expiresAt: null,
                createdAt: now,
              },
              workspace: {
                id: wsId,
                name: 'Acme',
                slug: 'acme',
                storageBackend: 'git',
                gitRepoPath: '/tmp/unused',
                s3Prefix: null,
                createdAt: now,
              },
            },
          ]);
        },
      } as unknown as PublishedPageDeps['adminDb'],
      withWorkspace: (async (_workspaceId, fn) => {
        let queryIdx = 0;
        const fakeDb = {
          select(fields?: Record<string, unknown>) {
            selectedFields.push(fields);
            const idx = queryIdx++;
            if (idx === 0) {
              const pageRow: PageMetadata = {
                id: pageId,
                workspaceId: wsId,
                spaceId,
                parentPageId: null,
                filePath: 'docs/page.md',
                title: 'Docs Page',
                lastRevisionId: 'rev-1',
                lastModifiedAt: now,
                lastModifiedBy: null,
                sortOrder: 0,
                deletedAt: null,
                createdAt: now,
              };
              return createChain([pageRow]);
            }
            return createChain([]);
          },
        };
        return fn(fakeDb as never);
      }) as PublishedPageDeps['withWorkspace'],
      createStorageBackend: () =>
        ({
          readFile: async () =>
            Buffer.from('---\ntitle: Docs Page\n---\n\n# Hello\n', 'utf-8'),
        }) as never,
      now: () => now,
    };

    const res = await loadPublishedPage('docs-page', undefined, { deps });
    assert.equal(res.status, 'ok');
    assert.ok(selectedFields.length >= 1);
    assert.equal(selectedFields[0], PAGE_METADATA_COLUMNS);
    assert.equal('contentPlain' in (selectedFields[0] ?? {}), false);
    assert.equal('contentTsv' in (selectedFields[0] ?? {}), false);
  });

  it('non-search page routes, routers, MCP tools, and loaders use PAGE_METADATA_COLUMNS while search endpoints retain full-text columns', async () => {
    const projectedFiles = [
      'apps/web/server/access.ts',
      'apps/web/server/routers/page.ts',
      'apps/web/app/api/v1/pages/route.ts',
      'apps/web/app/api/v1/pages/[id]/route.ts',
      'apps/web/server/mcp/tools/pages.ts',
      'apps/web/server/published-page.ts',
      'apps/web/server/routers/sharing.ts',
    ];

    for (const relPath of projectedFiles) {
      const src = await fs.readFile(path.join(REPO_ROOT, relPath), 'utf-8');
      assert.equal(
        src.includes('PAGE_METADATA_COLUMNS'),
        true,
        `${relPath} should use PAGE_METADATA_COLUMNS`
      );
      assert.equal(
        /\.select\(\{\s*page:\s*pages\b/.test(src),
        false,
        `${relPath} must not select full pages table in { page: pages }`
      );
      assert.equal(
        /\.select\(\)\s*\.from\(pages\)/.test(src),
        false,
        `${relPath} must not run unprojected db.select().from(pages)`
      );
    }

    // Ensure no raw `.returning()` without projection on pages mutations
    const pagesMutationFiles = [
      'apps/web/server/routers/page.ts',
      'apps/web/app/api/v1/pages/route.ts',
      'apps/web/app/api/v1/pages/[id]/route.ts',
      'apps/web/server/mcp/tools/pages.ts',
    ];
    for (const relPath of pagesMutationFiles) {
      const src = await fs.readFile(path.join(REPO_ROOT, relPath), 'utf-8');
      assert.equal(
        /\.returning\(\s*\)/.test(src),
        false,
        `${relPath} must pass PAGE_METADATA_COLUMNS to .returning()`
      );
    }

    // Ensure search endpoints continue to use contentTsv and contentPlain
    const searchRouter = await fs.readFile(
      path.join(REPO_ROOT, 'apps/web/server/routers/search.ts'),
      'utf-8'
    );
    assert.equal(searchRouter.includes('pages.contentTsv'), true);
    assert.equal(searchRouter.includes('pages.contentPlain'), true);

    const v1Search = await fs.readFile(
      path.join(REPO_ROOT, 'apps/web/app/api/v1/search/route.ts'),
      'utf-8'
    );
    assert.equal(v1Search.includes('pages.contentTsv'), true);

    const mcpSearch = await fs.readFile(
      path.join(REPO_ROOT, 'apps/web/server/mcp/tools/search.ts'),
      'utf-8'
    );
    assert.equal(mcpSearch.includes('pages.contentTsv'), true);
  });

  it('benchmark: omitting contentPlain and contentTsv cuts large page API payloads by over 50%', () => {
    const paragraph =
      '## Architecture Decision Record\n\n' +
      'This service projects **lightweight page metadata** from PostgreSQL while reading canonical Markdown documents from object or Git storage. ' +
      'Avoiding unprojected `pages` reads prevents PostgreSQL TOAST decompression and eliminates duplicate full-text serialization on every page load.\n\n';
    const largeMarkdown = paragraph.repeat(160); // ~50 KB markdown document
    const contentPlain = stripMarkdownForExcerpt(largeMarkdown);
    // Simulate PostgreSQL tsvector text serialization (~0.8x-1.2x plain text)
    const contentTsv = contentPlain
      .toLowerCase()
      .split(/\s+/)
      .map((w, i) => `'${w.replace(/[^a-z0-9]/g, '')}':${i + 1}`)
      .join(' ');

    const metadata: PageMetadata = {
      id: randomUUID(),
      workspaceId: randomUUID(),
      spaceId: randomUUID(),
      parentPageId: null,
      filePath: 'architecture/large-adr.md',
      title: 'Large Architecture Decision Record',
      lastRevisionId: 'abc123def456',
      lastModifiedAt: new Date(),
      lastModifiedBy: randomUUID(),
      sortOrder: 0,
      deletedAt: null,
      createdAt: new Date(),
    };

    const fullRowPayload = Buffer.byteLength(
      JSON.stringify({
        ...metadata,
        contentPlain,
        contentTsv,
        content: largeMarkdown,
        frontmatter: { title: metadata.title },
      }),
      'utf-8'
    );

    const projectedPayload = Buffer.byteLength(
      JSON.stringify({
        ...metadata,
        content: largeMarkdown,
        frontmatter: { title: metadata.title },
      }),
      'utf-8'
    );

    const reductionPct =
      ((fullRowPayload - projectedPayload) / fullRowPayload) * 100;

    console.log(
      `[page-metadata-bench] full=${fullRowPayload}B projected=${projectedPayload}B reduction=${reductionPct.toFixed(1)}%`
    );

    assert.ok(
      projectedPayload < fullRowPayload * 0.5,
      `Expected >50% payload reduction, got ${reductionPct.toFixed(1)}% (${fullRowPayload}B -> ${projectedPayload}B)`
    );
  });
});
