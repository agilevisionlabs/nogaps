import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';

import middleware from '@/middleware';
import {
  MAX_PUBLISHED_NAV_LINKS,
  loadPublishedPage,
  loadShareLinkPageByToken,
  type PublishedPageDeps,
} from '@/server/published-page';
import { hashPassword } from '@/server/lib/password';
import {
  SHARE_UNLOCK_COOKIE_NAME,
  getPasswordVersion,
  signShareUnlockCookieValue,
} from '@/server/share-unlock-cookie';

type RecordedQuery = {
  scope: 'adminDb' | 'withWorkspace';
  fromTable: unknown;
  joinedTables: unknown[];
  limitValue?: number;
};

function createInstrumentedDeps(opts: {
  adminRow?: {
    link: Record<string, unknown>;
    workspace: Record<string, unknown>;
  } | null;
  pageRow?: Record<string, unknown> | null;
  navRows?: Array<{
    id: string;
    title: string;
    parentPageId: string | null;
    publishedSlug: string | null;
  }>;
  markdown?: string;
}) {
  const queries: RecordedQuery[] = [];
  let withWorkspaceCalls = 0;

  function createSelectChain(
    scope: 'adminDb' | 'withWorkspace',
    resolveRows: (recorded: RecordedQuery) => unknown[]
  ) {
    const recorded: RecordedQuery = {
      scope,
      fromTable: undefined,
      joinedTables: [],
    };
    const chain = {
      from(table: unknown) {
        recorded.fromTable = table;
        return chain;
      },
      innerJoin(table: unknown) {
        recorded.joinedTables.push(table);
        return chain;
      },
      where() {
        return chain;
      },
      orderBy() {
        return chain;
      },
      limit(n: number) {
        recorded.limitValue = n;
        return chain;
      },
      then(
        onFulfilled: (value: unknown[]) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) {
        queries.push(recorded);
        return Promise.resolve(resolveRows(recorded)).then(
          onFulfilled,
          onRejected
        );
      },
    };
    return chain;
  }

  const fakeAdminDb = {
    select() {
      return createSelectChain('adminDb', () =>
        opts.adminRow ? [opts.adminRow] : []
      );
    },
  };

  const fakeWithWorkspace = async <T>(
    _workspaceId: string,
    fn: (db: unknown) => Promise<T>
  ): Promise<T> => {
    withWorkspaceCalls += 1;
    let workspaceQueryIdx = 0;
    const fakeTxDb = {
      select() {
        const idx = workspaceQueryIdx++;
        return createSelectChain('withWorkspace', () => {
          if (idx === 0) {
            return opts.pageRow ? [opts.pageRow] : [];
          }
          return opts.navRows ?? [];
        });
      },
    };
    return fn(fakeTxDb);
  };

  const fakeStorage = () => ({
    readFile: async () =>
      Buffer.from(
        opts.markdown ??
          '---\nauthors:\n  - Alice\n---\n\n# Hello\n\nPublic document body.'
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

  return {
    deps,
    queries,
    getWithWorkspaceCalls: () => withWorkspaceCalls,
  };
}

function makeFixture(overrides?: {
  link?: Record<string, unknown>;
  workspace?: Record<string, unknown>;
  page?: Record<string, unknown>;
}) {
  const workspaceId = '11111111-1111-4111-8111-111111111111';
  const spaceId = '22222222-2222-4222-8222-222222222222';
  const pageId = '33333333-3333-4333-8333-333333333333';
  const createdAt = new Date('2026-05-01T00:00:00.000Z');
  const updatedAt = new Date('2026-05-15T12:00:00.000Z');

  return {
    link: {
      id: '44444444-4444-4444-8444-444444444444',
      workspaceId,
      pageId,
      spaceId: null,
      token: 'tok-abc',
      mode: 'published',
      publishedSlug: 'acme/docs/intro',
      customDomain: null,
      scope: 'page',
      passwordHash: null,
      allowIndexing: true,
      expiresAt: null,
      createdBy: '55555555-5555-4555-8555-555555555555',
      createdAt,
      ...overrides?.link,
    },
    workspace: {
      id: workspaceId,
      name: 'Acme',
      slug: 'acme',
      ...overrides?.workspace,
    },
    page: {
      id: pageId,
      workspaceId,
      spaceId,
      parentPageId: null,
      filePath: 'docs/intro.md',
      title: 'Intro',
      sortOrder: 0,
      deletedAt: null,
      createdAt,
      lastModifiedAt: updatedAt,
      ...overrides?.page,
    },
  };
}

describe('Published Page Origin Caching & Query Consolidation', () => {
  it('public /pub/[workspaceSlug]/[...pagePath]/page.tsx does not call cookies() or loadPublishedNavLinks and declares revalidate = 60', async () => {
    const publicPageSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/app/pub/[workspaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf-8'
    );

    assert.match(publicPageSrc, /export const revalidate = 60;/);
    assert.match(publicPageSrc, /export function generateStaticParams\(\)/);
    assert.equal(
      publicPageSrc.includes("from 'next/headers'"),
      false,
      'Public ISR route must not import from next/headers'
    );
    assert.equal(
      /\bcookies\s*\(/.test(publicPageSrc),
      false,
      'Public ISR route must not call cookies() unconditionally'
    );
    assert.equal(
      publicPageSrc.includes('loadPublishedNavLinks'),
      false,
      'Public route must not call a separate loadPublishedNavLinks query'
    );
  });

  it('dynamic /pub-unlocked/[workspaceSlug]/[...pagePath]/page.tsx is force-dynamic and reads the unlock cookie', async () => {
    const unlockedPageSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/app/pub-unlocked/[workspaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf-8'
    );

    assert.match(unlockedPageSrc, /export const dynamic = 'force-dynamic';/);
    assert.match(unlockedPageSrc, /cookies\(\)/);
    assert.match(unlockedPageSrc, /SHARE_UNLOCK_COOKIE_NAME/);
  });

  it('published-page.ts removes unused spaces join, removes duplicate loadPublishedNavLinks, and bounds nav links with child priority', async () => {
    const loaderSrc = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/server/published-page.ts'),
      'utf-8'
    );

    assert.equal(
      loaderSrc.includes('innerJoin(spaces'),
      false,
      'published-page.ts must not join unused spaces table'
    );
    assert.equal(
      loaderSrc.includes('export async function loadPublishedNavLinks'),
      false,
      'Standalone loadPublishedNavLinks that re-queries shareLinks must be removed'
    );
    assert.match(loaderSrc, /\.limit\(MAX_PUBLISHED_NAV_LINKS\)/);
    assert.match(loaderSrc, /CASE WHEN \$\{pages\.parentPageId\}/);
  });

  it('middleware preserves public cache headers without unlock cookie, rewrites cookie-carrying requests to /pub-unlocked with private no-store, and blocks direct /pub-unlocked access', () => {
    // 1. Public request without unlock cookie -> no rewrite, public 60s cache header
    const publicReq = new NextRequest(
      'https://docs.example.com/pub/acme/docs/intro'
    );
    const publicRes = middleware(publicReq);
    assert.equal(publicRes.headers.get('x-middleware-rewrite'), null);
    assert.equal(
      publicRes.headers.get('cache-control'),
      'public, s-maxage=60, stale-while-revalidate=30'
    );
    assert.equal(publicRes.headers.get('referrer-policy'), 'no-referrer');

    // 2. Request with nogaps_pub_unlock cookie -> internal rewrite to /pub-unlocked/* + private, no-store
    const unlockedReq = new NextRequest(
      'https://docs.example.com/pub/acme/docs/intro',
      {
        headers: {
          cookie: `${SHARE_UNLOCK_COOKIE_NAME}=signed.jwt.value`,
        },
      }
    );
    const unlockedRes = middleware(unlockedReq);
    const rewriteHeader = unlockedRes.headers.get('x-middleware-rewrite');
    assert.ok(rewriteHeader, 'Expected internal rewrite for unlocked request');
    assert.equal(
      new URL(rewriteHeader).pathname,
      '/pub-unlocked/acme/docs/intro'
    );
    assert.equal(unlockedRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(unlockedRes.headers.get('referrer-policy'), 'no-referrer');

    // 3. Token share link /pub/link/* -> no rewrite to /pub-unlocked, private no-store
    const tokenLinkReq = new NextRequest(
      'https://docs.example.com/pub/link/secret-tok',
      {
        headers: {
          cookie: `${SHARE_UNLOCK_COOKIE_NAME}=signed.jwt.value`,
        },
      }
    );
    const tokenLinkRes = middleware(tokenLinkReq);
    assert.equal(tokenLinkRes.headers.get('x-middleware-rewrite'), null);
    assert.equal(
      tokenLinkRes.headers.get('cache-control'),
      'private, no-store'
    );

    // 4. Direct external request to /pub-unlocked/* without unlock cookie -> 404
    const directUnlockedReq = new NextRequest(
      'https://docs.example.com/pub-unlocked/acme/docs/intro'
    );
    const directUnlockedRes = middleware(directUnlockedReq);
    assert.equal(directUnlockedRes.status, 404);
    assert.equal(directUnlockedRes.headers.get('cache-control'), 'no-store');

    // 5. Internal rewritten request to /pub-unlocked/* carrying unlock cookie -> allowed with private, no-store
    const rewrittenUnlockedReq = new NextRequest(
      'https://docs.example.com/pub-unlocked/acme/docs/intro',
      {
        headers: {
          cookie: `${SHARE_UNLOCK_COOKIE_NAME}=signed.jwt.value`,
        },
      }
    );
    const rewrittenUnlockedRes = middleware(rewrittenUnlockedReq);
    assert.equal(rewrittenUnlockedRes.status, 200);
    assert.equal(
      rewrittenUnlockedRes.headers.get('cache-control'),
      'private, no-store'
    );
    assert.equal(
      rewrittenUnlockedRes.headers.get('referrer-policy'),
      'no-referrer'
    );
  });

  it('loadPublishedPage runs 1 adminDb query and 1 withWorkspace transaction (3 queries total) with bounded navLinks', async () => {
    const fixture = makeFixture();
    const childId = '66666666-6666-4666-8666-666666666666';
    const siblingId = '77777777-7777-4777-8777-777777777777';

    const harness = createInstrumentedDeps({
      adminRow: { link: fixture.link, workspace: fixture.workspace },
      pageRow: fixture.page,
      navRows: [
        {
          id: childId,
          title: 'Child Guide',
          parentPageId: fixture.page.id,
          publishedSlug: 'acme/docs/intro/child',
        },
        {
          id: siblingId,
          title: 'Sibling Guide',
          parentPageId: null,
          publishedSlug: 'acme/docs/sibling',
        },
        // Duplicate slug and self-slug should be filtered defensively
        {
          id: siblingId,
          title: 'Sibling Guide',
          parentPageId: null,
          publishedSlug: 'acme/docs/sibling',
        },
        {
          id: fixture.page.id,
          title: 'Intro',
          parentPageId: null,
          publishedSlug: 'acme/docs/intro',
        },
      ],
    });

    const result = await loadPublishedPage('acme/docs/intro', undefined, {
      deps: harness.deps,
    });

    assert.equal(result.status, 'ok');
    assert.equal(harness.getWithWorkspaceCalls(), 1);
    assert.equal(
      harness.queries.length,
      3,
      `Expected 3 queries (1 adminDb + 2 in 1 withWorkspace tx), got ${harness.queries.length}`
    );
    assert.equal(
      harness.queries.filter((q) => q.scope === 'adminDb').length,
      1
    );
    assert.equal(
      harness.queries.filter((q) => q.scope === 'withWorkspace').length,
      2
    );
    assert.equal(harness.queries[2]?.limitValue, MAX_PUBLISHED_NAV_LINKS);
    assert.equal(
      harness.queries[2]?.joinedTables.length,
      1,
      'Nav query should only join pages (no unused spaces join)'
    );

    if (result.status === 'ok') {
      assert.equal(result.title, 'Intro');
      assert.equal(result.workspaceName, 'Acme');
      assert.deepEqual(result.authors, ['Alice']);
      assert.deepEqual(result.navLinks, [
        {
          id: childId,
          title: 'Child Guide',
          slug: 'acme/docs/intro/child',
          href: '/pub/acme/docs/intro/child',
          isChild: true,
        },
        {
          id: siblingId,
          title: 'Sibling Guide',
          slug: 'acme/docs/sibling',
          href: '/pub/acme/docs/sibling',
          isChild: false,
        },
      ]);
    }
  });

  it('loadPublishedPage skips nav query when includeNavLinks is false (2 queries total)', async () => {
    const fixture = makeFixture();
    const harness = createInstrumentedDeps({
      adminRow: { link: fixture.link, workspace: fixture.workspace },
      pageRow: fixture.page,
    });

    const result = await loadPublishedPage('acme/docs/intro', undefined, {
      includeNavLinks: false,
      deps: harness.deps,
    });

    assert.equal(result.status, 'ok');
    assert.equal(harness.getWithWorkspaceCalls(), 1);
    assert.equal(harness.queries.length, 2);
    if (result.status === 'ok') {
      assert.deepEqual(result.navLinks, []);
    }
  });

  it('preserves not-found, expired, unsupported, needs-password, wrong-password, and cookie-unlocked ok states', async () => {
    // not-found
    const missing = createInstrumentedDeps({ adminRow: null });
    assert.deepEqual(
      await loadPublishedPage('acme/missing', undefined, {
        deps: missing.deps,
      }),
      { status: 'not-found' }
    );

    // expired
    const expiredFixture = makeFixture({
      link: { expiresAt: new Date('2026-01-01T00:00:00.000Z') },
    });
    const expired = createInstrumentedDeps({
      adminRow: {
        link: expiredFixture.link,
        workspace: expiredFixture.workspace,
      },
    });
    assert.deepEqual(
      await loadPublishedPage('acme/docs/intro', undefined, {
        deps: expired.deps,
      }),
      { status: 'expired' }
    );
    assert.equal(expired.getWithWorkspaceCalls(), 0);

    // unsupported
    const unsupportedFixture = makeFixture({
      link: { scope: 'space', pageId: null },
    });
    const unsupported = createInstrumentedDeps({
      adminRow: {
        link: unsupportedFixture.link,
        workspace: unsupportedFixture.workspace,
      },
    });
    assert.deepEqual(
      await loadPublishedPage('acme/docs/intro', undefined, {
        deps: unsupported.deps,
      }),
      { status: 'unsupported' }
    );

    // password-protected states
    const pwHash = await hashPassword('secret-pass-123');
    const protectedFixture = makeFixture({
      link: { passwordHash: pwHash },
    });

    const needsPw = createInstrumentedDeps({
      adminRow: {
        link: protectedFixture.link,
        workspace: protectedFixture.workspace,
      },
      pageRow: protectedFixture.page,
    });
    assert.deepEqual(
      await loadPublishedPage('acme/docs/intro', undefined, {
        deps: needsPw.deps,
      }),
      { status: 'needs-password' }
    );
    assert.equal(needsPw.getWithWorkspaceCalls(), 0);

    const wrongPw = createInstrumentedDeps({
      adminRow: {
        link: protectedFixture.link,
        workspace: protectedFixture.workspace,
      },
      pageRow: protectedFixture.page,
    });
    assert.deepEqual(
      await loadPublishedPage('acme/docs/intro', 'bad-pass', {
        deps: wrongPw.deps,
      }),
      { status: 'wrong-password' }
    );

    const validCookie = await signShareUnlockCookieValue({
      kind: 'slug',
      target: 'acme/docs/intro',
      pwVer: getPasswordVersion(pwHash),
    });
    const cookieOk = createInstrumentedDeps({
      adminRow: {
        link: protectedFixture.link,
        workspace: protectedFixture.workspace,
      },
      pageRow: protectedFixture.page,
    });
    const unlockedRes = await loadPublishedPage('acme/docs/intro', undefined, {
      unlockCookieValue: validCookie,
      deps: cookieOk.deps,
    });
    assert.equal(unlockedRes.status, 'ok');
    assert.equal(cookieOk.getWithWorkspaceCalls(), 1);
  });

  it('loadShareLinkPageByToken consolidates workspace lookup into 2 queries and preserves return shape', async () => {
    const fixture = makeFixture({
      link: { mode: 'link', publishedSlug: null, token: 'share-tok-1' },
    });
    const harness = createInstrumentedDeps({
      adminRow: { link: fixture.link, workspace: fixture.workspace },
      pageRow: fixture.page,
    });

    const res = await loadShareLinkPageByToken('share-tok-1', {
      deps: harness.deps,
    });

    assert.equal(res.status, 'ok');
    assert.equal(harness.getWithWorkspaceCalls(), 1);
    assert.equal(harness.queries.length, 2);
    if (res.status === 'ok') {
      assert.equal('passwordHashVersion' in res, false);
      assert.equal('navLinks' in res, false);
      assert.equal(res.title, 'Intro');
    }
  });
});

describe('Unified Public Unlock, Article, and Expired UI Primitives', () => {
  it('sharing.getPublishedPage requests includeNavLinks: true and returns navLinks', async () => {
    const sharingSrc = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/server/routers/sharing.ts'),
      'utf-8'
    );
    const getPublishedIdx = sharingSrc.indexOf(
      'getPublishedPage: publicProcedure'
    );
    assert.notEqual(getPublishedIdx, -1);
    const slice = sharingSrc.slice(getPublishedIdx, getPublishedIdx + 2000);
    assert.match(slice, /includeNavLinks:\s*true/);
    assert.match(slice, /navLinks:\s*result\.navLinks/);
  });

  it('PasswordGate and ShareLinkClient suppress global error toasts, format errors with formatTrpcError, and use shared public primitives without unmounting on pending', async () => {
    const passwordGateSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/app/pub/[workspaceSlug]/[...pagePath]/password-gate.tsx'
      ),
      'utf-8'
    );
    const shareLinkClientSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/app/pub/link/[token]/share-link-client.tsx'
      ),
      'utf-8'
    );

    for (const [name, src] of [
      ['PasswordGate', passwordGateSrc],
      ['ShareLinkClient', shareLinkClientSrc],
    ] as const) {
      assert.match(
        src,
        /meta:\s*\{\s*suppressGlobalErrorToast:\s*true\s*\}/,
        `${name} must suppress global error toasts`
      );
      assert.match(
        src,
        /formatTrpcError\(/,
        `${name} must format errors through formatTrpcError`
      );
      assert.match(
        src,
        /<PasswordUnlockCard\b/,
        `${name} must render shared PasswordUnlockCard`
      );
      assert.match(
        src,
        /<PublicPageShell\b/,
        `${name} must render shared PublicPageShell`
      );
      assert.match(
        src,
        /<PublicStatusScreen\b/,
        `${name} must render shared PublicStatusScreen`
      );
      assert.equal(
        /if\s*\([^)]*isPending\)/.test(src),
        false,
        `${name} must not unmount the form while isPending`
      );
    }

    assert.match(
      passwordGateSrc,
      /navLinks=\{data\.navLinks\}/,
      'PasswordGate must pass navLinks to PublicPageShell immediately on unlock'
    );
  });

  it('PublishedPageView and ShareLinkPage use shared PublicStatusScreen and PublicPageShell', async () => {
    const publishedViewSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/app/pub/[workspaceSlug]/[...pagePath]/published-page-view.tsx'
      ),
      'utf-8'
    );
    const shareLinkPageSrc = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/app/pub/link/[token]/page.tsx'),
      'utf-8'
    );
    const statusScreenSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/components/public/public-status-screen.tsx'
      ),
      'utf-8'
    );

    assert.match(publishedViewSrc, /<PublicPageShell\b/);
    assert.match(publishedViewSrc, /<PublicStatusScreen\b/);
    assert.match(shareLinkPageSrc, /<PublicStatusScreen\b/);
    assert.match(statusScreenSrc, /href="\/"/);
    assert.match(statusScreenSrc, /Go home/);
    assert.match(statusScreenSrc, /href="\/login"/);
    assert.match(statusScreenSrc, /Sign in/);
  });

  it('PasswordUnlockCard supports current-password autofill, visibility toggle, focus management, and inline pending state', async () => {
    const unlockCardSrc = await fs.readFile(
      path.resolve(
        process.cwd(),
        'apps/web/components/public/password-unlock-card.tsx'
      ),
      'utf-8'
    );

    assert.match(unlockCardSrc, /autoComplete="current-password"/);
    assert.match(unlockCardSrc, /aria-pressed=\{showPassword\}/);
    assert.match(unlockCardSrc, /Show password/);
    assert.match(unlockCardSrc, /Hide password/);
    assert.match(unlockCardSrc, /inputRef\.current\?\.focus\(\)/);
    assert.match(unlockCardSrc, /disabled=\{isPending\}/);
    assert.match(unlockCardSrc, /<Loader2/);
  });
});
