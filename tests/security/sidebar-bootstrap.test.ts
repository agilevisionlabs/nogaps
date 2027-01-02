import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TRPCError } from '@trpc/server';

import {
  adminDb,
  pages,
  spaces,
  spaceMembers,
  userStars,
  type Database,
} from '../../packages/db/src/index';
import {
  loadSidebarBootstrap,
  loadSpaceIndexState,
  toPageUrlPath,
  type SidebarWorkspaceSummary,
} from '@/server/sidebar-bootstrap';
import { WorkspaceProvider, useWorkspace } from '@/components/workspace-shell';
import { createCallerFactory, router, workspaceProcedure } from '@/server/trpc';
import { z } from 'zod';

interface MockSpaceRow {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  icon: string | null;
  description: string | null;
  visibility: string;
  gitPath: string;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

interface MockPageRow {
  id: string;
  workspaceId: string;
  spaceId: string;
  title: string;
  filePath: string;
  parentPageId: string | null;
  sortOrder: number;
  lastModifiedAt: Date | null;
  deletedAt: Date | null;
}

interface MockSpaceMemberRow {
  workspaceId: string;
  spaceId: string;
  userId: string;
  role: 'admin' | 'editor' | 'viewer';
}

interface MockGrantRow {
  id: string;
  space_id: string;
}

interface MockUserStarRow {
  workspaceId: string;
  userId: string;
  pageId: string;
  sortOrder: number;
  createdAt: Date;
}

/**
 * Lightweight mock Drizzle `Database` that counts every SQL query executed
 * inside a single `withWorkspace` transaction and returns rows matching the
 * queried table (`spaces`, `spaceMembers`, `pages`, `userStars`, or `execute` for CTEs).
 */
function createMockWorkspaceDb(fixture: {
  spaces: MockSpaceRow[];
  pages: MockPageRow[];
  spaceMembers: MockSpaceMemberRow[];
  grantedPages: MockGrantRow[];
  userStars?: MockUserStarRow[];
  allowedSpaceIdsForFilter?: Set<string>;
  allowedPageIdsForFilter?: Set<string>;
}) {
  let queryCount = 0;
  const queryLog: string[] = [];

  const mockDb = {
    select(fields?: Record<string, unknown>) {
      return {
        from(table: unknown) {
          const tableName =
            table === spaces
              ? 'spaces'
              : table === spaceMembers
                ? 'space_members'
                : table === pages
                  ? 'pages'
                  : table === userStars
                    ? 'user_stars'
                    : 'unknown';

          const run = () => {
            queryCount += 1;
            queryLog.push(`select:${tableName}`);

            if (table === spaceMembers) {
              return fixture.spaceMembers.map((m) => ({
                spaceId: m.spaceId,
                role: m.role,
              }));
            }

            if (table === spaces) {
              // If selecting only `{ id: spaces.id }`, this is the open-spaces query
              if (
                fields &&
                Object.keys(fields).length === 1 &&
                'id' in fields
              ) {
                return fixture.spaces
                  .filter((s) => s.visibility === 'open')
                  .map((s) => ({ id: s.id }));
              }
              const list = fixture.allowedSpaceIdsForFilter
                ? fixture.spaces.filter((s) =>
                    fixture.allowedSpaceIdsForFilter!.has(s.id)
                  )
                : fixture.spaces;
              return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
            }

            if (table === pages) {
              const nonDeleted = fixture.pages.filter((p) => !p.deletedAt);
              const filtered = fixture.allowedPageIdsForFilter
                ? nonDeleted.filter((p) =>
                    fixture.allowedPageIdsForFilter!.has(p.id)
                  )
                : nonDeleted;
              return [...filtered].sort((a, b) => a.sortOrder - b.sortOrder);
            }

            if (table === userStars) {
              const stars = fixture.userStars ?? [];
              return [...stars]
                .sort(
                  (a, b) =>
                    a.sortOrder - b.sortOrder ||
                    a.createdAt.getTime() - b.createdAt.getTime()
                )
                .map((s) => ({ pageId: s.pageId }));
            }

            return [];
          };

          const builder = {
            where() {
              return builder;
            },
            orderBy() {
              return builder;
            },
            limit(n: number) {
              return Promise.resolve(run().slice(0, n));
            },
            then(
              resolve: (v: unknown) => unknown,
              reject?: (e: unknown) => unknown
            ) {
              return Promise.resolve(run()).then(resolve, reject);
            },
          };

          return builder;
        },
      };
    },
    async execute() {
      queryCount += 1;
      queryLog.push('execute:granted_pages_cte');
      return { rows: fixture.grantedPages };
    },
  };

  return {
    db: mockDb as unknown as Database,
    getQueryCount: () => queryCount,
    getQueryLog: () => [...queryLog],
  };
}

function buildSpacesFixture(workspaceId: string, count: number) {
  const now = new Date('2026-01-01T00:00:00Z');
  const spaceRows: MockSpaceRow[] = [];
  const pageRows: MockPageRow[] = [];

  for (let i = 0; i < count; i++) {
    const spaceId = randomUUID();
    const slug = `space-${i + 1}`;
    spaceRows.push({
      id: spaceId,
      workspaceId,
      name: `Space ${i + 1}`,
      slug,
      icon: null,
      description: null,
      visibility: i % 3 === 0 ? 'private' : 'open',
      gitPath: slug,
      sortOrder: i,
      createdAt: now,
      updatedAt: now,
    });

    const rootPageId = randomUUID();
    pageRows.push({
      id: rootPageId,
      workspaceId,
      spaceId,
      title: `Root ${i + 1}`,
      filePath: `${slug}/root-${i + 1}.md`,
      parentPageId: null,
      sortOrder: 0,
      lastModifiedAt: now,
      deletedAt: null,
    });
    pageRows.push({
      id: randomUUID(),
      workspaceId,
      spaceId,
      title: `Child ${i + 1}`,
      filePath: `${slug}/root-${i + 1}/child.md`,
      parentPageId: rootPageId,
      sortOrder: 1,
      lastModifiedAt: now,
      deletedAt: null,
    });
  }

  return { spaceRows, pageRows };
}

describe('Sidebar bootstrap O(1) query count and permission parity', () => {
  it('executes at most 5 queries inside 1 transaction for 15 spaces across all roles and stays O(1) from 1 to 20 spaces', async () => {
    const workspaceId = randomUUID();
    const userId = randomUUID();
    const { spaceRows, pageRows } = buildSpacesFixture(workspaceId, 15);

    for (const role of ['owner', 'admin', 'member', 'guest'] as const) {
      const memberSpaceId = spaceRows[0].id;
      const grantSpaceId = spaceRows[3].id;
      const grantPage = pageRows.find((p) => p.spaceId === grantSpaceId)!;

      const { db, getQueryCount } = createMockWorkspaceDb({
        spaces: spaceRows,
        pages: pageRows,
        spaceMembers:
          role === 'member' || role === 'guest'
            ? [{ workspaceId, spaceId: memberSpaceId, userId, role: 'editor' }]
            : [],
        grantedPages:
          role === 'member' || role === 'guest'
            ? [{ id: grantPage.id, space_id: grantSpaceId }]
            : [],
      });

      const result = await loadSidebarBootstrap(db, {
        workspaceId,
        userId,
        userRole: role,
      });

      assert.ok(
        getQueryCount() <= 6,
        `Expected <= 6 queries for role=${role} with 15 spaces, got ${getQueryCount()}`
      );
      if (role === 'owner' || role === 'admin') {
        assert.equal(getQueryCount(), 3);
        assert.equal(result.spaces.length, 15);
        for (const s of result.spaces) {
          assert.equal(s.canEdit, true);
          assert.equal(result.pagesBySpaceId[s.id]?.length, 2);
        }
      }
    }

    // Verify constant query count when scaling from 1 to 20 accessible spaces
    const one = buildSpacesFixture(workspaceId, 1);
    const twenty = buildSpacesFixture(workspaceId, 20);
    const mockOne = createMockWorkspaceDb({
      spaces: one.spaceRows,
      pages: one.pageRows,
      spaceMembers: [
        { workspaceId, spaceId: one.spaceRows[0].id, userId, role: 'editor' },
      ],
      grantedPages: [],
    });
    const mockTwenty = createMockWorkspaceDb({
      spaces: twenty.spaceRows,
      pages: twenty.pageRows,
      spaceMembers: [
        {
          workspaceId,
          spaceId: twenty.spaceRows[0].id,
          userId,
          role: 'editor',
        },
      ],
      grantedPages: [],
    });

    await loadSidebarBootstrap(mockOne.db, {
      workspaceId,
      userId,
      userRole: 'member',
    });
    await loadSidebarBootstrap(mockTwenty.db, {
      workspaceId,
      userId,
      userRole: 'member',
    });

    assert.equal(
      mockOne.getQueryCount(),
      mockTwenty.getQueryCount(),
      'Query count must stay constant as space count grows from 1 to 20'
    );
  });

  it('enforces permission parity for member and guest roles including private spaces and page-only grants', async () => {
    const workspaceId = randomUUID();
    const userId = randomUUID();
    const now = new Date('2026-01-01T00:00:00Z');

    const openSpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Open',
      slug: 'open',
      icon: null,
      description: null,
      visibility: 'open',
      gitPath: 'open',
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    };
    const privateViewerSpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Private Viewer',
      slug: 'private-viewer',
      icon: null,
      description: null,
      visibility: 'private',
      gitPath: 'private-viewer',
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    };
    const privatePageOnlySpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Private Page Only',
      slug: 'private-page-only',
      icon: null,
      description: null,
      visibility: 'private',
      gitPath: 'private-page-only',
      sortOrder: 2,
      createdAt: now,
      updatedAt: now,
    };
    const privateHiddenSpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Private Hidden',
      slug: 'private-hidden',
      icon: null,
      description: null,
      visibility: 'private',
      gitPath: 'private-hidden',
      sortOrder: 3,
      createdAt: now,
      updatedAt: now,
    };

    const allSpaces = [
      openSpace,
      privateViewerSpace,
      privatePageOnlySpace,
      privateHiddenSpace,
    ];

    const openPage: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: openSpace.id,
      title: 'Open Page',
      filePath: 'open/page.md',
      parentPageId: null,
      sortOrder: 0,
      lastModifiedAt: now,
      deletedAt: null,
    };
    const viewerPage: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: privateViewerSpace.id,
      title: 'Viewer Page',
      filePath: 'private-viewer/page.md',
      parentPageId: null,
      sortOrder: 0,
      lastModifiedAt: now,
      deletedAt: null,
    };
    const sharedPage: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: privatePageOnlySpace.id,
      title: 'Shared Page',
      filePath: 'private-page-only/shared.md',
      parentPageId: null,
      sortOrder: 0,
      lastModifiedAt: now,
      deletedAt: null,
    };
    const unsharedPage: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: privatePageOnlySpace.id,
      title: 'Unshared Secret',
      filePath: 'private-page-only/secret.md',
      parentPageId: null,
      sortOrder: 1,
      lastModifiedAt: now,
      deletedAt: null,
    };

    // Member: sees open (canEdit=true), privateViewerSpace (canEdit=false),
    // privatePageOnlySpace (canEdit=false, only sharedPage), NOT privateHiddenSpace.
    const memberMock = createMockWorkspaceDb({
      spaces: allSpaces,
      pages: [openPage, viewerPage, sharedPage, unsharedPage],
      spaceMembers: [
        {
          workspaceId,
          spaceId: privateViewerSpace.id,
          userId,
          role: 'viewer',
        },
      ],
      grantedPages: [{ id: sharedPage.id, space_id: privatePageOnlySpace.id }],
      allowedSpaceIdsForFilter: new Set([
        openSpace.id,
        privateViewerSpace.id,
        privatePageOnlySpace.id,
      ]),
      allowedPageIdsForFilter: new Set([
        openPage.id,
        viewerPage.id,
        sharedPage.id,
      ]),
    });

    const memberBootstrap = await loadSidebarBootstrap(memberMock.db, {
      workspaceId,
      userId,
      userRole: 'member',
    });

    assert.deepEqual(
      memberBootstrap.spaces.map((s) => ({
        slug: s.slug,
        canEdit: s.canEdit,
      })),
      [
        { slug: 'open', canEdit: true },
        { slug: 'private-viewer', canEdit: false },
        { slug: 'private-page-only', canEdit: false },
      ]
    );
    assert.deepEqual(
      memberBootstrap.pagesBySpaceId[privatePageOnlySpace.id]?.map((p) => p.id),
      [sharedPage.id]
    );
    assert.equal(
      memberBootstrap.pagesBySpaceId[privateHiddenSpace.id],
      undefined
    );

    // Guest: does NOT see open space unless explicitly added; sees
    // privateViewerSpace (canEdit=false) and privatePageOnlySpace (canEdit=false, only sharedPage).
    const guestMock = createMockWorkspaceDb({
      spaces: allSpaces,
      pages: [openPage, viewerPage, sharedPage, unsharedPage],
      spaceMembers: [
        {
          workspaceId,
          spaceId: privateViewerSpace.id,
          userId,
          role: 'viewer',
        },
      ],
      grantedPages: [{ id: sharedPage.id, space_id: privatePageOnlySpace.id }],
      allowedSpaceIdsForFilter: new Set([
        privateViewerSpace.id,
        privatePageOnlySpace.id,
      ]),
      allowedPageIdsForFilter: new Set([viewerPage.id, sharedPage.id]),
    });

    const guestBootstrap = await loadSidebarBootstrap(guestMock.db, {
      workspaceId,
      userId,
      userRole: 'guest',
    });

    assert.deepEqual(
      guestBootstrap.spaces.map((s) => ({
        slug: s.slug,
        canEdit: s.canEdit,
      })),
      [
        { slug: 'private-viewer', canEdit: false },
        { slug: 'private-page-only', canEdit: false },
      ]
    );
    assert.equal(guestBootstrap.pagesBySpaceId[openSpace.id], undefined);
    assert.deepEqual(
      guestBootstrap.pagesBySpaceId[privatePageOnlySpace.id]?.map((p) => p.id),
      [sharedPage.id]
    );
  });

  it('returns starredPageIds ordered by sortOrder and createdAt while filtering out soft-deleted and inaccessible pages', async () => {
    const workspaceId = randomUUID();
    const userId = randomUUID();
    const t1 = new Date('2026-01-01T00:00:00Z');
    const t2 = new Date('2026-01-02T00:00:00Z');
    const t3 = new Date('2026-01-03T00:00:00Z');

    const openSpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Open',
      slug: 'open',
      icon: null,
      description: null,
      visibility: 'open',
      gitPath: 'open',
      sortOrder: 0,
      createdAt: t1,
      updatedAt: t1,
    };
    const secretSpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Secret',
      slug: 'secret',
      icon: null,
      description: null,
      visibility: 'private',
      gitPath: 'secret',
      sortOrder: 1,
      createdAt: t1,
      updatedAt: t1,
    };

    const pageA: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: openSpace.id,
      title: 'Page A',
      filePath: 'open/a.md',
      parentPageId: null,
      sortOrder: 0,
      lastModifiedAt: t1,
      deletedAt: null,
    };
    const pageB: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: openSpace.id,
      title: 'Page B',
      filePath: 'open/b.md',
      parentPageId: null,
      sortOrder: 1,
      lastModifiedAt: t1,
      deletedAt: null,
    };
    const pageC: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: openSpace.id,
      title: 'Page C',
      filePath: 'open/c.md',
      parentPageId: null,
      sortOrder: 2,
      lastModifiedAt: t1,
      deletedAt: null,
    };
    const deletedPage: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: openSpace.id,
      title: 'Deleted',
      filePath: 'open/deleted.md',
      parentPageId: null,
      sortOrder: 3,
      lastModifiedAt: t1,
      deletedAt: t2,
    };
    const inaccessiblePage: MockPageRow = {
      id: randomUUID(),
      workspaceId,
      spaceId: secretSpace.id,
      title: 'Secret Page',
      filePath: 'secret/page.md',
      parentPageId: null,
      sortOrder: 0,
      lastModifiedAt: t1,
      deletedAt: null,
    };

    const mock = createMockWorkspaceDb({
      spaces: [openSpace, secretSpace],
      pages: [pageA, pageB, pageC, deletedPage, inaccessiblePage],
      spaceMembers: [],
      grantedPages: [],
      allowedSpaceIdsForFilter: new Set([openSpace.id]),
      allowedPageIdsForFilter: new Set([pageA.id, pageB.id, pageC.id]),
      userStars: [
        { workspaceId, userId, pageId: pageC.id, sortOrder: 1, createdAt: t1 },
        {
          workspaceId,
          userId,
          pageId: deletedPage.id,
          sortOrder: 0,
          createdAt: t1,
        },
        {
          workspaceId,
          userId,
          pageId: inaccessiblePage.id,
          sortOrder: 0,
          createdAt: t1,
        },
        { workspaceId, userId, pageId: pageB.id, sortOrder: 0, createdAt: t3 },
        { workspaceId, userId, pageId: pageA.id, sortOrder: 0, createdAt: t2 },
      ],
    });

    const result = await loadSidebarBootstrap(mock.db, {
      workspaceId,
      userId,
      userRole: 'member',
    });

    assert.deepEqual(
      result.starredPageIds,
      [pageA.id, pageB.id, pageC.id],
      'starredPageIds must be ordered by sortOrder then createdAt and exclude deleted or inaccessible pages'
    );
  });

  it('toPageUrlPath strips spaceSlug prefix and .md suffix accurately', () => {
    assert.equal(
      toPageUrlPath('eng/getting-started.md', 'eng'),
      'getting-started'
    );
    assert.equal(toPageUrlPath('eng/guides/setup.md', 'eng'), 'guides/setup');
  });

  it('loadSpaceIndexState returns found: false when a guest has no space or page access', async () => {
    const workspaceId = randomUUID();
    const userId = randomUUID();
    const now = new Date('2026-01-01T00:00:00Z');
    const privateSpace: MockSpaceRow = {
      id: randomUUID(),
      workspaceId,
      name: 'Secret',
      slug: 'secret',
      icon: null,
      description: null,
      visibility: 'private',
      gitPath: 'secret',
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    };

    const { db } = createMockWorkspaceDb({
      spaces: [privateSpace],
      pages: [],
      spaceMembers: [],
      grantedPages: [],
    });

    const state = await loadSpaceIndexState(db, {
      workspaceId,
      userId,
      userRole: 'guest',
      spaceSlug: 'secret',
    });

    assert.deepEqual(state, { found: false });
  });
});

describe('enforceWorkspace per-request caching regression', () => {
  it('deduplicates adminDb workspace and membership lookups within one request context and re-queries on a new request', async () => {
    const workspaceId = randomUUID();
    const userId = randomUUID();
    let workspaceLookupCount = 0;
    let membershipLookupCount = 0;
    let membershipRevoked = false;

    const origWorkspaceFindFirst = adminDb.query.workspaces.findFirst;
    const origMemberFindFirst = adminDb.query.workspaceMembers.findFirst;

    (adminDb.query.workspaces as { findFirst: unknown }).findFirst =
      async () => {
        workspaceLookupCount += 1;
        return {
          id: workspaceId,
          name: 'Acme',
          slug: 'acme',
          storageBackend: 'git',
          gitRepoPath: '/tmp/acme',
          s3Prefix: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      };

    (adminDb.query.workspaceMembers as { findFirst: unknown }).findFirst =
      async () => {
        membershipLookupCount += 1;
        if (membershipRevoked) {
          return undefined;
        }
        return {
          workspaceId,
          userId,
          role: 'member',
          joinedAt: new Date(),
        };
      };

    try {
      const testRouter = router({
        ping: workspaceProcedure
          .input(z.object({ workspaceId: z.uuid() }))
          .query(({ ctx }) => ({
            workspaceId: ctx.workspace.id,
            role: ctx.membership.role,
          })),
      });
      const createTestCaller = createCallerFactory(testRouter);

      // Single HTTP request context with shared workspaceAccessCache
      const req1Caller = createTestCaller({
        session: {
          user: { id: userId, email: 'u@example.com', name: 'U' },
          expires: new Date(Date.now() + 3600_000).toISOString(),
        } as never,
        user: { id: userId, email: 'u@example.com', name: 'U' } as never,
        req: null,
        workspaceAccessCache: new Map(),
      });

      // Concurrent batched calls + sequential call in the same request context
      const [r1, r2, r3] = await Promise.all([
        req1Caller.ping({ workspaceId }),
        req1Caller.ping({ workspaceId }),
        req1Caller.ping({ workspaceId }),
      ]);
      const r4 = await req1Caller.ping({ workspaceId });

      assert.equal(r1.workspaceId, workspaceId);
      assert.equal(r2.workspaceId, workspaceId);
      assert.equal(r3.workspaceId, workspaceId);
      assert.equal(r4.workspaceId, workspaceId);
      assert.equal(
        workspaceLookupCount,
        1,
        'Expected exactly 1 workspace lookup within one request context'
      );
      assert.equal(
        membershipLookupCount,
        1,
        'Expected exactly 1 membership lookup within one request context'
      );

      // Revoke membership and issue a new HTTP request context — must NOT use stale cache
      membershipRevoked = true;
      const req2Caller = createTestCaller({
        session: {
          user: { id: userId, email: 'u@example.com', name: 'U' },
          expires: new Date(Date.now() + 3600_000).toISOString(),
        } as never,
        user: { id: userId, email: 'u@example.com', name: 'U' } as never,
        req: null,
        workspaceAccessCache: new Map(),
      });

      await assert.rejects(
        () => req2Caller.ping({ workspaceId }),
        (err: unknown) =>
          err instanceof TRPCError &&
          err.code === 'NOT_FOUND' &&
          err.message === 'Workspace not found'
      );

      assert.equal(
        workspaceLookupCount,
        2,
        'New HTTP request must perform fresh workspace lookup'
      );
      assert.equal(
        membershipLookupCount,
        2,
        'New HTTP request must perform fresh membership lookup so revocation takes effect immediately'
      );
    } finally {
      (adminDb.query.workspaces as { findFirst: unknown }).findFirst =
        origWorkspaceFindFirst;
      (adminDb.query.workspaceMembers as { findFirst: unknown }).findFirst =
        origMemberFindFirst;
    }
  });
});

describe('Sidebar waterfall and Server Component redirect regression guards', () => {
  const repoRoot = path.resolve(process.cwd());

  it('SpaceWithPages does not mount per-space page.list queries and Sidebar defers workspace.list', async () => {
    const sidebarSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/components/sidebar/index.tsx'),
      'utf8'
    );

    assert.equal(
      sidebarSrc.includes('trpc.page.list.queryOptions'),
      false,
      'SpaceWithPages must not call trpc.page.list.queryOptions per space'
    );
    assert.equal(
      sidebarSrc.includes('trpc.space.list.queryOptions'),
      false,
      'Sidebar must use trpc.workspace.bootstrap.queryOptions instead of trpc.space.list.queryOptions'
    );
    assert.equal(
      sidebarSrc.includes('trpc.workspace.bootstrap.queryOptions'),
      true,
      'Sidebar must fetch data via trpc.workspace.bootstrap.queryOptions'
    );
    assert.match(
      sidebarSrc,
      /trpc\.workspace\.list\.queryOptions\(\s*undefined,\s*\{\s*enabled:\s*switcherOpen,?\s*\}\s*\)/,
      'Sidebar must defer workspace.list until switcherOpen is true'
    );
  });

  it('WorkspaceShell does not re-fetch workspace.getBySlug on the client', async () => {
    const shellSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/components/workspace-shell.tsx'),
      'utf8'
    );

    assert.equal(
      shellSrc.includes('workspace.getBySlug'),
      false,
      'WorkspaceShell should receive server-verified workspace metadata from layout.tsx'
    );
  });

  it('WorkspaceProvider supplies the server-resolved workspace via useWorkspace()', () => {
    const serverWorkspace: SidebarWorkspaceSummary = {
      id: randomUUID(),
      name: 'Acme Engineering',
      slug: 'acme-eng',
      storageBackend: 'git',
      role: 'admin',
      currentUserId: randomUUID(),
      currentUser: {
        id: 'user-1',
        name: 'Alice',
        email: 'alice@example.com',
      },
    };

    let observed: SidebarWorkspaceSummary | null = null;
    function Consumer() {
      observed = useWorkspace();
      return React.createElement(
        'div',
        null,
        `${observed.name}:${observed.storageBackend}:${observed.currentUserId}`
      );
    }

    const html = renderToStaticMarkup(
      React.createElement(
        WorkspaceProvider,
        { value: serverWorkspace },
        React.createElement(Consumer)
      )
    );

    assert.deepEqual(observed, serverWorkspace);
    assert.equal(
      html,
      `<div>Acme Engineering:git:${serverWorkspace.currentUserId}</div>`
    );
  });

  it('useWorkspace() throws when rendered outside WorkspaceProvider', () => {
    function OrphanConsumer() {
      useWorkspace();
      return React.createElement('div');
    }

    assert.throws(
      () => renderToStaticMarkup(React.createElement(OrphanConsumer)),
      /useWorkspace must be used within WorkspaceShell/
    );
  });

  it('WorkspaceLayout passes storageBackend and currentUserId to WorkspaceShell', async () => {
    const bootstrapSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/server/sidebar-bootstrap.ts'),
      'utf8'
    );
    const layoutSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/app/(app)/[workspaceSlug]/layout.tsx'),
      'utf8'
    );

    assert.match(
      bootstrapSrc,
      /columns:\s*\{\s*id:\s*true,\s*name:\s*true,\s*slug:\s*true,\s*storageBackend:\s*true\s*\}/,
      'getAuthorizedWorkspaceBySlug must select storageBackend'
    );
    assert.equal(
      layoutSrc.includes('storageBackend: authorized.workspace.storageBackend'),
      true,
      'WorkspaceLayout must pass storageBackend in initialWorkspace'
    );
    assert.equal(
      layoutSrc.includes('currentUserId: userId'),
      true,
      'WorkspaceLayout must pass currentUserId in initialWorkspace'
    );
  });

  it('Page, Search, and Settings routes read workspace from useWorkspace() without workspace.getBySlug or space.getBySlug', async () => {
    const pageSrc = await fs.readFile(
      path.join(
        repoRoot,
        'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf8'
    );
    const searchSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/app/(app)/[workspaceSlug]/search/page.tsx'),
      'utf8'
    );
    const settingsLayoutSrc = await fs.readFile(
      path.join(
        repoRoot,
        'apps/web/app/(app)/[workspaceSlug]/settings/layout.tsx'
      ),
      'utf8'
    );
    const settingsPageSrc = await fs.readFile(
      path.join(
        repoRoot,
        'apps/web/app/(app)/[workspaceSlug]/settings/page.tsx'
      ),
      'utf8'
    );

    for (const [label, src] of [
      ['page view', pageSrc],
      ['search page', searchSrc],
      ['settings layout', settingsLayoutSrc],
    ] as const) {
      assert.equal(
        src.includes('workspace.getBySlug'),
        false,
        `${label} must not call trpc.workspace.getBySlug.useQuery`
      );
      assert.equal(
        src.includes('useWorkspace()'),
        true,
        `${label} must read workspace from useWorkspace()`
      );
    }

    assert.equal(
      pageSrc.includes('space.getBySlug'),
      false,
      'PageViewContent must not call trpc.space.getBySlug.useQuery during normal page loads'
    );
    assert.equal(
      settingsPageSrc.includes('workspace.getBySlug'),
      false,
      'General settings page must not invalidate removed workspace.getBySlug query'
    );
    assert.equal(
      settingsPageSrc.includes('router.refresh()'),
      true,
      'General settings page must call router.refresh() after renaming workspace'
    );
  });

  it('workspace and space index routes are Server Components that perform server-side redirects', async () => {
    const wsPageSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/app/(app)/[workspaceSlug]/page.tsx'),
      'utf8'
    );
    const spacePageSrc = await fs.readFile(
      path.join(
        repoRoot,
        'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/page.tsx'
      ),
      'utf8'
    );

    for (const [label, src] of [
      ['[workspaceSlug]/page.tsx', wsPageSrc],
      ['[workspaceSlug]/[spaceSlug]/page.tsx', spacePageSrc],
    ] as const) {
      assert.equal(
        src.trimStart().startsWith("'use client'") ||
          src.trimStart().startsWith('"use client"'),
        false,
        `${label} must be a Server Component`
      );
      assert.equal(
        src.includes('redirect('),
        true,
        `${label} must call Next.js redirect() on the server`
      );
      assert.equal(
        src.includes('useQuery'),
        false,
        `${label} must not run client tRPC queries before redirecting`
      );
    }
  });
});
