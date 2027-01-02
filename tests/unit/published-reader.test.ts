import '../security/_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  loadPublishedPage,
  loadShareLinkPageByToken,
  type PublishedPageDeps,
} from '../../apps/web/server/published-page';
import { formatPublishedDate } from '../../apps/web/components/published/published-document-shell';

function createAncestorHarness(opts: {
  parentPageId: string | null;
  ancestorRows?: Array<{
    id: string;
    title: string;
    published_slug: string | null;
    depth: number;
  }>;
  markdown?: string;
}) {
  const workspaceId = '11111111-1111-4111-8111-111111111111';
  const spaceId = '22222222-2222-4222-8222-222222222222';
  const pageId = '33333333-3333-4333-8333-333333333333';
  let executeCalls = 0;

  const link = {
    id: '44444444-4444-4444-8444-444444444444',
    workspaceId,
    pageId,
    spaceId: null,
    token: 'tok-reader-1',
    mode: 'published',
    publishedSlug: 'acme/guides/auth/tokens',
    customDomain: null,
    scope: 'page',
    passwordHash: null,
    allowIndexing: true,
    expiresAt: null,
    createdBy: '55555555-5555-4555-8555-555555555555',
    createdAt: new Date('2026-05-01T00:00:00.000Z'),
  };

  const workspace = {
    id: workspaceId,
    name: 'Acme Engineering',
    slug: 'acme',
  };

  const page = {
    id: pageId,
    workspaceId,
    spaceId,
    parentPageId: opts.parentPageId,
    filePath: 'guides/auth/tokens.md',
    title: 'API Authentication',
    sortOrder: 0,
    deletedAt: null,
    createdAt: new Date('2026-05-01T00:00:00.000Z'),
    lastModifiedAt: new Date('2026-05-15T12:00:00.000Z'),
  };

  function makeSelectChain(rows: unknown[]) {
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
  }

  const fakeAdminDb = {
    select() {
      return makeSelectChain([{ link, workspace }]);
    },
  };

  const fakeWithWorkspace = async <T>(
    _wsId: string,
    fn: (db: unknown) => Promise<T>
  ): Promise<T> => {
    let selectIdx = 0;
    const fakeTxDb = {
      select() {
        const idx = selectIdx++;
        return makeSelectChain(idx === 0 ? [page] : []);
      },
      async execute() {
        executeCalls += 1;
        return { rows: opts.ancestorRows ?? [] };
      },
    };
    return fn(fakeTxDb);
  };

  const fakeStorage = () => ({
    readFile: async () =>
      Buffer.from(
        opts.markdown ??
          '---\nauthors:\n  - Maya Chen\n  - Devon Park\n---\n\n## Issuing Access Tokens\n\nBody text.\n\n## Refreshing Credentials\n\nMore body text.'
      ),
  });

  const deps: PublishedPageDeps = {
    adminDb: fakeAdminDb as unknown as PublishedPageDeps['adminDb'],
    withWorkspace:
      fakeWithWorkspace as unknown as PublishedPageDeps['withWorkspace'],
    createStorageBackend:
      fakeStorage as unknown as PublishedPageDeps['createStorageBackend'],
    now: () => new Date('2026-06-01T00:00:00.000Z'),
  };

  return { deps, getExecuteCalls: () => executeCalls };
}

describe('Published reader breadcrumbs, outline, and metadata helpers', () => {
  it('resolves published ancestor breadcrumbs root-to-parent and deduplicates entries', async () => {
    const rootId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const parentId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

    const harness = createAncestorHarness({
      parentPageId: parentId,
      ancestorRows: [
        {
          id: rootId,
          title: 'Platform Guides',
          published_slug: 'acme/guides',
          depth: 2,
        },
        // Duplicate link for the same ancestor should be deduplicated
        {
          id: rootId,
          title: 'Platform Guides',
          published_slug: 'acme/guides-alt',
          depth: 2,
        },
        {
          id: parentId,
          title: 'Security & Auth',
          published_slug: 'acme/guides/auth',
          depth: 1,
        },
        // Self-slug should be filtered defensively
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          title: 'Self',
          published_slug: 'acme/guides/auth/tokens',
          depth: 1,
        },
      ],
    });

    const result = await loadPublishedPage(
      'acme/guides/auth/tokens',
      undefined,
      {
        deps: harness.deps,
      }
    );

    assert.equal(result.status, 'ok');
    assert.equal(harness.getExecuteCalls(), 1);
    if (result.status === 'ok') {
      assert.deepEqual(result.breadcrumbs, [
        {
          id: rootId,
          title: 'Platform Guides',
          slug: 'acme/guides',
          href: '/pub/acme/guides',
        },
        {
          id: parentId,
          title: 'Security & Auth',
          slug: 'acme/guides/auth',
          href: '/pub/acme/guides/auth',
        },
      ]);
      assert.deepEqual(result.headings, [
        {
          id: 'issuing-access-tokens',
          text: 'Issuing Access Tokens',
          level: 2,
        },
        {
          id: 'refreshing-credentials',
          text: 'Refreshing Credentials',
          level: 2,
        },
      ]);
      assert.equal(result.readingTimeMinutes, 1);
    }
  });

  it('skips ancestor CTE query for root pages and omits breadcrumbs from share-link loads', async () => {
    const rootHarness = createAncestorHarness({ parentPageId: null });
    const pubResult = await loadPublishedPage(
      'acme/guides/auth/tokens',
      undefined,
      { deps: rootHarness.deps }
    );
    assert.equal(pubResult.status, 'ok');
    assert.equal(rootHarness.getExecuteCalls(), 0);
    if (pubResult.status === 'ok') {
      assert.deepEqual(pubResult.breadcrumbs, []);
    }

    const nestedHarness = createAncestorHarness({
      parentPageId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
    const shareResult = await loadShareLinkPageByToken('tok-reader-1', {
      deps: nestedHarness.deps,
    });
    assert.equal(shareResult.status, 'ok');
    assert.equal(nestedHarness.getExecuteCalls(), 0);
    if (shareResult.status === 'ok') {
      assert.equal('breadcrumbs' in shareResult, false);
      assert.equal(shareResult.headings.length, 2);
      assert.equal(shareResult.readingTimeMinutes, 1);
    }
  });

  it('formatPublishedDate formats ISO dates deterministically in UTC', () => {
    assert.equal(
      formatPublishedDate('2027-01-01T00:00:00.000Z'),
      'Jan 1, 2027'
    );
    assert.equal(formatPublishedDate(null), null);
    assert.equal(formatPublishedDate('not-a-date'), null);
  });
});
