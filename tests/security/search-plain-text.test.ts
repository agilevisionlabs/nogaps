import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { TRPCError } from '@trpc/server';

import {
  MAX_SEARCH_PLAIN_TEXT_LENGTH,
  buildSearchExcerpt,
  parsePage,
  serializePage,
  stripMarkdownForExcerpt,
} from '../../packages/markdown/src/index';
import { GitBackend } from '../../packages/storage/src/index';
import { buildAccessiblePagesFilter } from '@/server/access';
import type { Database } from '@nogaps/db';

const REPO_ROOT = path.resolve(__dirname, '../..');

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1
  );
  return sorted[Math.max(0, idx)];
}

/**
 * Minimal Drizzle-like mock DB for unit-testing `buildAccessiblePagesFilter`
 * with `requireSpaceAccess: true` without requiring a live PostgreSQL server.
 */
function createMockDb(config: {
  spaceRow?: {
    id: string;
    workspaceId: string;
    visibility: 'open' | 'private';
    name: string;
    slug: string;
    gitPath: string;
    sortOrder: number;
    icon: string | null;
    description: string | null;
    createdAt: Date;
  } | null;
  spaceRole?: 'viewer' | 'editor' | 'admin' | null;
  grantedPages?: Array<{ id: string; space_id: string }>;
}) {
  let selectCall = 0;
  const mock = {
    select() {
      const callIndex = selectCall++;
      return {
        from() {
          return {
            async where() {
              if (callIndex === 0) {
                return config.spaceRow ? [config.spaceRow] : [];
              }
              if (callIndex === 1) {
                return config.spaceRole ? [{ role: config.spaceRole }] : [];
              }
              return [];
            },
          };
        },
      };
    },
    async execute() {
      return { rows: config.grantedPages ?? [] };
    },
  };
  return mock as unknown as Database;
}

describe('Search plain-text storage, excerpt formatting, and merged space access', () => {
  it('stripMarkdownForExcerpt strips markdown syntax and collapses whitespace', () => {
    const markdown = [
      '# Architecture Overview',
      '',
      'See [the docs](https://example.com) and ![diagram](https://example.com/a.png).',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '> Quoted **bold** and _italic_ and ~~old~~ `code`',
      '',
      '- [x] Completed task',
      '- Bullet item',
      '1. Numbered item',
      '',
      '---',
      '',
      '<div>HTML content</div>',
      '',
      '| Col A | Col B |',
      '| val1 | val2 |',
    ].join('\n');

    const plain = stripMarkdownForExcerpt(markdown);
    assert.equal(
      plain,
      'Architecture Overview See the docs and diagram. const x = 1; Quoted bold and italic and old code Completed task Bullet item Numbered item HTML content Col A Col B val1 val2'
    );
  });

  it('stripMarkdownForExcerpt caps length cleanly without splitting surrogate pairs', () => {
    const longBody = 'word '.repeat(20_000);
    const capped = stripMarkdownForExcerpt(longBody);
    assert.ok(capped.length <= MAX_SEARCH_PLAIN_TEXT_LENGTH);
    assert.ok(capped.length > MAX_SEARCH_PLAIN_TEXT_LENGTH - 10);

    // Surrogate pair boundary check: 4 ASCII chars + emoji (2 UTF-16 code units)
    const withEmoji = 'abcd\u{1F680}efgh';
    const boundaryCapped = stripMarkdownForExcerpt(withEmoji, 5);
    assert.equal(boundaryCapped, 'abcd');
    // Ensure no lone high surrogate at end
    const lastCode = boundaryCapped.charCodeAt(boundaryCapped.length - 1);
    assert.ok(lastCode < 0xd800 || lastCode > 0xdbff);
  });

  it('buildSearchExcerpt preserves 160-char windowing, word boundaries, ellipses, and null fallback', () => {
    // Null/empty fallback for unbackfilled or empty pages
    assert.equal(buildSearchExcerpt(null, 'search'), null);
    assert.equal(buildSearchExcerpt(undefined, 'search'), null);
    assert.equal(buildSearchExcerpt('', 'search'), null);
    assert.equal(buildSearchExcerpt('   \n\t  ', 'search'), null);

    // Short text returned verbatim
    assert.equal(
      buildSearchExcerpt('Short plain text body.', 'plain'),
      'Short plain text body.'
    );

    // No match in body -> truncated to 159 chars + ellipsis
    const noMatchBody = Array.from(
      { length: 40 },
      (_, i) => `paragraph${i}`
    ).join(' ');
    const noMatchExcerpt = buildSearchExcerpt(noMatchBody, 'nonexistent');
    assert.ok(noMatchExcerpt);
    assert.ok(noMatchExcerpt.endsWith('\u2026'));
    assert.ok(noMatchExcerpt.length <= 160);

    // Match in middle -> leading and trailing ellipses at word boundaries
    const prefix = 'alpha beta gamma delta epsilon '.repeat(8);
    const target = 'PostgreSQL fulltext indexing eliminates storage reads';
    const suffix = ' zeta eta theta iota kappa'.repeat(8);
    const excerpt = buildSearchExcerpt(
      `${prefix}${target}${suffix}`,
      'indexing storage'
    );
    assert.ok(excerpt);
    assert.ok(excerpt.startsWith('\u2026'));
    assert.ok(excerpt.endsWith('\u2026'));
    assert.ok(excerpt.includes('indexing'));
    assert.ok(excerpt.length <= 162); // max 160 slice + 2 ellipsis chars
  });

  it('buildAccessiblePagesFilter with requireSpaceAccess enforces NOT_FOUND and scopes granted pages in one tx', async () => {
    const workspaceId = '00000000-0000-4000-8000-000000000001';
    const spaceId = '00000000-0000-4000-8000-000000000002';
    const userId = '00000000-0000-4000-8000-000000000003';
    const baseSpace = {
      id: spaceId,
      workspaceId,
      name: 'Private Space',
      slug: 'private-space',
      gitPath: 'private-space',
      sortOrder: 0,
      icon: null,
      description: null,
      createdAt: new Date(),
    };

    // 1. Nonexistent space -> NOT_FOUND even for admin
    await assert.rejects(
      () =>
        buildAccessiblePagesFilter(createMockDb({ spaceRow: null }), {
          workspaceId,
          userId,
          userRole: 'admin',
          spaceId,
          requireSpaceAccess: true,
        }),
      (err: unknown) =>
        err instanceof TRPCError &&
        err.code === 'NOT_FOUND' &&
        err.message === 'Space not found'
    );

    // 2. Admin on existing private space -> allowed with space condition
    const adminFilter = await buildAccessiblePagesFilter(
      createMockDb({ spaceRow: { ...baseSpace, visibility: 'private' } }),
      {
        workspaceId,
        userId,
        userRole: 'admin',
        spaceId,
        requireSpaceAccess: true,
      }
    );
    assert.equal(adminFilter.allowed, true);
    assert.ok(adminFilter.condition);

    // 3. Member on private space with no membership and no shared pages -> NOT_FOUND
    await assert.rejects(
      () =>
        buildAccessiblePagesFilter(
          createMockDb({
            spaceRow: { ...baseSpace, visibility: 'private' },
            spaceRole: null,
            grantedPages: [],
          }),
          {
            workspaceId,
            userId,
            userRole: 'member',
            spaceId,
            requireSpaceAccess: true,
          }
        ),
      (err: unknown) =>
        err instanceof TRPCError &&
        err.code === 'NOT_FOUND' &&
        err.message === 'Space not found'
    );

    // 4. Guest on open space with no space membership and no shared pages -> NOT_FOUND
    await assert.rejects(
      () =>
        buildAccessiblePagesFilter(
          createMockDb({
            spaceRow: { ...baseSpace, visibility: 'open' },
            spaceRole: null,
            grantedPages: [],
          }),
          {
            workspaceId,
            userId,
            userRole: 'guest',
            spaceId,
            requireSpaceAccess: true,
          }
        ),
      (err: unknown) =>
        err instanceof TRPCError &&
        err.code === 'NOT_FOUND' &&
        err.message === 'Space not found'
    );

    // 5. Guest with an explicitly granted page in private space -> allowed with page-scoped condition
    const guestSharedFilter = await buildAccessiblePagesFilter(
      createMockDb({
        spaceRow: { ...baseSpace, visibility: 'private' },
        spaceRole: null,
        grantedPages: [
          {
            id: '00000000-0000-4000-8000-000000000099',
            space_id: spaceId,
          },
        ],
      }),
      {
        workspaceId,
        userId,
        userRole: 'guest',
        spaceId,
        requireSpaceAccess: true,
      }
    );
    assert.equal(guestSharedFilter.allowed, true);
    assert.ok(guestSharedFilter.condition);
  });

  it('search.ts uses 0 storage reads, 1 withWorkspace transaction, and all write paths populate contentPlain', async () => {
    const searchSource = await fs.readFile(
      path.join(REPO_ROOT, 'apps/web/server/routers/search.ts'),
      'utf-8'
    );

    assert.equal(searchSource.includes('createWorkspaceStorageBackend'), false);
    assert.equal(searchSource.includes('readFile'), false);
    assert.equal(searchSource.includes('parsePage'), false);
    assert.equal(searchSource.includes('requireSpaceNavigationAccess'), false);
    assert.equal(searchSource.includes('pages.contentPlain'), true);
    assert.equal(
      searchSource.includes('requireSpaceAccess: Boolean(input.spaceId)'),
      true
    );

    const withWorkspaceMatches = searchSource.match(/\bwithWorkspace\(/g) ?? [];
    assert.equal(withWorkspaceMatches.length, 1);

    const writePathFiles = [
      'apps/web/server/routers/page.ts',
      'apps/web/server/mcp/tools/pages.ts',
      'apps/web/app/api/v1/pages/route.ts',
      'apps/web/app/api/v1/pages/[id]/route.ts',
      'apps/web/app/api/dev/test-workspace/route.ts',
      'apps/web/app/api/dev/test-page/route.ts',
      'scripts/seed-local.ts',
    ];

    for (const relPath of writePathFiles) {
      const src = await fs.readFile(path.join(REPO_ROOT, relPath), 'utf-8');
      const tsvCount = (src.match(/contentTsv:\s*sql`/g) ?? []).length;
      const plainCount = (
        src.match(/contentPlain:\s*stripMarkdownForExcerpt\(/g) ?? []
      ).length;
      assert.ok(tsvCount > 0, `${relPath} should have contentTsv writes`);
      assert.equal(
        plainCount,
        tsvCount,
        `${relPath} should populate contentPlain at every contentTsv write (${plainCount} !== ${tsvCount})`
      );
    }
  });

  it('50-match benchmark confirms 0 storage reads, identical excerpts, and reduced p50/p95 latency', async () => {
    const tmpDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-search-bench-')
    );

    try {
      const backend = new GitBackend({ repoPath: tmpDir });

      const docs: Array<{ filePath: string; contentPlain: string }> = [];
      const markdownTemplate = (i: number) =>
        [
          `# Runbook ${i}: Incident Response`,
          '',
          `This operational guide covers **PostgreSQL** failover procedures and [monitoring dashboards](https://ops.example.com/${i}).`,
          '',
          '## Checklist',
          '',
          '- [x] Verify replication lag',
          '- [ ] Promote standby replica',
          '',
          '```sql',
          'SELECT pg_is_in_recovery(), now();',
          '```',
          '',
          'Detailed context paragraph: ' +
            `Service node ${i} handles search indexing and latency reduction across shards. `.repeat(
              35
            ),
        ].join('\n');

      for (let i = 0; i < 50; i++) {
        const filePath = `docs/runbook-${i}.md`;
        const body = markdownTemplate(i);
        const serialized = serializePage(
          {
            title: `Runbook ${i}`,
            created: '2026-01-01T00:00:00.000Z',
            updated: '2026-01-01T00:00:00.000Z',
          },
          body
        );
        await backend.writeFile(filePath, Buffer.from(serialized, 'utf-8'), {
          authorId: 'bench',
          authorName: 'Bench',
          authorEmail: 'bench@local',
          message: `Add runbook ${i}`,
        });
        docs.push({
          filePath,
          contentPlain: stripMarkdownForExcerpt(body),
        });
      }

      const query = 'indexing latency';
      const iterations = 15;
      const oldTimes: number[] = [];
      const newTimes: number[] = [];

      let oldExcerpts: Array<string | null> = [];
      let newExcerpts: Array<string | null> = [];
      let readCount = 0;
      const origReadFile = backend.readFile.bind(backend);
      backend.readFile = async (filePath: string) => {
        readCount += 1;
        return origReadFile(filePath);
      };

      for (let iter = 0; iter < iterations; iter++) {
        readCount = 0;
        const t0 = performance.now();
        oldExcerpts = await Promise.all(
          docs.map(async (doc) => {
            const raw = await backend.readFile(doc.filePath);
            const parsed = parsePage(raw.toString('utf-8'));
            return buildSearchExcerpt(
              stripMarkdownForExcerpt(parsed.content),
              query
            );
          })
        );
        oldTimes.push(performance.now() - t0);
        assert.equal(readCount, 50);

        readCount = 0;
        const t1 = performance.now();
        newExcerpts = docs.map((doc) =>
          buildSearchExcerpt(doc.contentPlain, query)
        );
        newTimes.push(performance.now() - t1);
        assert.equal(readCount, 0);
      }

      assert.deepEqual(newExcerpts, oldExcerpts);

      oldTimes.sort((a, b) => a - b);
      newTimes.sort((a, b) => a - b);
      const oldP50 = percentile(oldTimes, 50);
      const oldP95 = percentile(oldTimes, 95);
      const newP50 = percentile(newTimes, 50);
      const newP95 = percentile(newTimes, 95);

      console.log(
        `[search-bench 50 matches] old(readFile+parse+strip): p50=${oldP50.toFixed(2)}ms p95=${oldP95.toFixed(2)}ms | new(contentPlain): p50=${newP50.toFixed(3)}ms p95=${newP95.toFixed(3)}ms`
      );

      assert.ok(
        newP50 < oldP50,
        `Expected new p50 (${newP50}ms) < old p50 (${oldP50}ms)`
      );
      assert.ok(
        newP95 < oldP95,
        `Expected new p95 (${newP95}ms) < old p95 (${oldP95}ms)`
      );
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
