import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import pg from 'pg';

import {
  adminDb,
  withWorkspace,
  workspaces,
  workspaceMembers,
  users,
  spaceMembers,
  pages,
  pagePermissions,
  comments,
} from '../../packages/db/src/index';
import { createStorageBackend } from '../../packages/storage/src/index';
import { getPageAncestors } from '@/server/access';
import { createCallerFactory } from '@/server/trpc';
import { appRouter } from '@/server/routers/_app';

const createCaller = createCallerFactory(appRouter);

function makeCaller(user: { id: string; email: string; name?: string | null }) {
  return createCaller({
    session: {
      user: {
        id: user.id,
        email: user.email,
        name: user.name ?? 'Test User',
      },
      expires: new Date(Date.now() + 3600_000).toISOString(),
    } as never,
    user: {
      id: user.id,
      email: user.email,
      name: user.name ?? 'Test User',
    } as never,
    req: null,
  });
}

interface QueryTrace {
  txCount: number;
  sqlQueryCount: number;
  sqlStatements: string[];
}

async function traceWorkspaceQueries<T>(
  fn: () => Promise<T>
): Promise<{ result: T; trace: QueryTrace }> {
  const origQuery = pg.Client.prototype.query;
  const inTx = new WeakSet<object>();
  let txCount = 0;
  let sqlQueryCount = 0;
  const sqlStatements: string[] = [];

  (pg.Client.prototype as unknown as { query: unknown }).query = function (
    this: object,
    ...args: unknown[]
  ) {
    const first = args[0];
    const text =
      typeof first === 'string'
        ? first
        : first && typeof first === 'object' && 'text' in first
          ? String((first as { text: unknown }).text)
          : '';
    const trimmed = text.trim();

    if (trimmed === 'BEGIN') {
      txCount += 1;
      inTx.add(this);
    } else if (trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
      inTx.delete(this);
    } else if (
      inTx.has(this) &&
      !trimmed.startsWith("SELECT set_config('app.current_workspace_id'")
    ) {
      sqlQueryCount += 1;
      sqlStatements.push(trimmed);
    }

    return (origQuery as (...a: unknown[]) => unknown).apply(this, args);
  };

  try {
    const result = await fn();
    return {
      result,
      trace: { txCount, sqlQueryCount, sqlStatements },
    };
  } finally {
    pg.Client.prototype.query = origQuery;
  }
}

describe('page.getByPath single-transaction & recursive CTE regression suite', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdGitDirs: string[] = [];

  async function createTestUser(label: string, name?: string) {
    const email = `gbp-${label}-${randomUUID().slice(0, 8)}@example.com`;
    const [u] = await adminDb
      .insert(users)
      .values({
        email,
        name: name ?? `GBP ${label}`,
        emailVerified: new Date(),
      })
      .returning();
    createdUserIds.push(u.id);
    return u;
  }

  async function createTestWorkspace(ownerId: string) {
    const slug = `gbp-${randomUUID().slice(0, 8)}`;
    const gitRepoPath = path.resolve(process.env.GIT_REPOS_PATH!, slug);
    createdGitDirs.push(gitRepoPath);

    const [ws] = await adminDb
      .insert(workspaces)
      .values({
        name: `Workspace ${slug}`,
        slug,
        storageBackend: 'git',
        gitRepoPath,
      })
      .returning();
    createdWorkspaceIds.push(ws.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: ownerId,
      role: 'owner',
    });

    await createStorageBackend({
      type: 'git',
      repoPath: gitRepoPath,
    }).initialize();

    return { ws, gitRepoPath };
  }

  after(async () => {
    for (const wsId of createdWorkspaceIds) {
      await adminDb
        .delete(workspaces)
        .where(eq(workspaces.id, wsId))
        .catch(() => {});
    }
    for (const uId of createdUserIds) {
      await adminDb
        .delete(users)
        .where(eq(users.id, uId))
        .catch(() => {});
    }
    for (const dir of createdGitDirs) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('executes <= 1 transaction and constant <= 4 SQL queries from depth 2 to 10 across roles and path modes', async () => {
    const owner = await createTestUser('owner', 'Owner Author');
    const openMember = await createTestUser('open-member');
    const spaceMemberViewer = await createTestUser('space-viewer');
    const pageOnlyMember = await createTestUser('page-only');
    const guestLeafOnly = await createTestUser('guest-leaf');
    const guestAncestor = await createTestUser('guest-anc');
    const guestSpaceMember = await createTestUser('guest-space');
    const outsiderGuest = await createTestUser('guest-outsider');

    const { ws, gitRepoPath } = await createTestWorkspace(owner.id);

    await adminDb.insert(workspaceMembers).values([
      { workspaceId: ws.id, userId: openMember.id, role: 'member' },
      { workspaceId: ws.id, userId: spaceMemberViewer.id, role: 'member' },
      { workspaceId: ws.id, userId: pageOnlyMember.id, role: 'member' },
      { workspaceId: ws.id, userId: guestLeafOnly.id, role: 'guest' },
      { workspaceId: ws.id, userId: guestAncestor.id, role: 'guest' },
      { workspaceId: ws.id, userId: guestSpaceMember.id, role: 'guest' },
      { workspaceId: ws.id, userId: outsiderGuest.id, role: 'guest' },
    ]);

    const ownerCaller = makeCaller(owner);
    const openMemberCaller = makeCaller(openMember);
    const spaceViewerCaller = makeCaller(spaceMemberViewer);
    const pageOnlyCaller = makeCaller(pageOnlyMember);
    const guestLeafCaller = makeCaller(guestLeafOnly);
    const guestAncCaller = makeCaller(guestAncestor);
    const guestSpaceCaller = makeCaller(guestSpaceMember);
    const outsiderGuestCaller = makeCaller(outsiderGuest);

    const openSpace = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Open Docs',
      slug: 'open-docs',
      visibility: 'open',
    });
    const privateSpace = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Private Docs',
      slug: 'priv-docs',
      visibility: 'private',
    });

    await adminDb.insert(spaceMembers).values([
      {
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        userId: spaceMemberViewer.id,
        role: 'viewer',
      },
      {
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        userId: guestSpaceMember.id,
        role: 'viewer',
      },
    ]);

    // Build a 10-level nested chain in privateSpace
    const privChain: Array<{
      id: string;
      title: string;
      filePath: string;
      slug: string;
    }> = [];
    let parentId: string | undefined;
    for (let i = 1; i <= 10; i++) {
      const created = await ownerCaller.page.create({
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        parentPageId: parentId,
        title: `Priv Level ${i}`,
        content: `Content for private level ${i}`,
      });
      privChain.push({
        id: created.id,
        title: created.title,
        filePath: created.filePath,
        slug: `priv-level-${i}`,
      });
      parentId = created.id;
    }

    // Build a 10-level nested chain in openSpace
    const openChain: Array<{
      id: string;
      title: string;
      filePath: string;
      slug: string;
    }> = [];
    let openParentId: string | undefined;
    for (let i = 1; i <= 10; i++) {
      const created = await ownerCaller.page.create({
        workspaceId: ws.id,
        spaceId: openSpace.id,
        parentPageId: openParentId,
        title: `Open Level ${i}`,
        content: `Content for open level ${i}`,
      });
      openChain.push({
        id: created.id,
        title: created.title,
        filePath: created.filePath,
        slug: `open-level-${i}`,
      });
      openParentId = created.id;
    }

    // Strip frontmatter authors from privChain[9] on disk to exercise fallback author lookup
    const leafDiskPath = path.join(gitRepoPath, privChain[9]!.filePath);
    await fs.writeFile(
      leafDiskPath,
      '---\ntitle: Priv Level 10\n---\nBody without frontmatter authors\n',
      'utf-8'
    );

    // Add 2 active comments and 1 soft-deleted comment on privChain[9]
    await adminDb.insert(comments).values([
      {
        workspaceId: ws.id,
        pageId: privChain[9]!.id,
        authorId: owner.id,
        body: 'Active comment 1',
      },
      {
        workspaceId: ws.id,
        pageId: privChain[9]!.id,
        authorId: owner.id,
        body: 'Active comment 2',
      },
      {
        workspaceId: ws.id,
        pageId: privChain[9]!.id,
        authorId: owner.id,
        body: 'Deleted comment',
        deletedAt: new Date(),
      },
    ]);

    // Permissions:
    // - spaceMemberViewer: space viewer + editor grant on level 8 -> effectiveLevel should elevate to 'editor'
    // - pageOnlyMember: page-only viewer grant at level 5 (index 4) -> sees ancestors 5..9 (indices 4..8)
    // - guestLeafOnly: viewer grant on leaf only (level 10, index 9) -> sees []
    // - guestAncestor: viewer grant at level 4 (index 3) -> sees ancestors 4..9 (indices 3..8)
    await adminDb.insert(pagePermissions).values([
      {
        workspaceId: ws.id,
        pageId: privChain[7]!.id,
        principalId: spaceMemberViewer.id,
        principalType: 'user',
        level: 'editor',
      },
      {
        workspaceId: ws.id,
        pageId: privChain[4]!.id,
        principalId: pageOnlyMember.id,
        principalType: 'user',
        level: 'viewer',
      },
      {
        workspaceId: ws.id,
        pageId: privChain[9]!.id,
        principalId: guestLeafOnly.id,
        principalType: 'user',
        level: 'viewer',
      },
      {
        workspaceId: ws.id,
        pageId: privChain[3]!.id,
        principalId: guestAncestor.id,
        principalType: 'user',
        level: 'viewer',
      },
    ]);

    const assertNoWorkspaceGrantScan = (trace: QueryTrace) => {
      for (const sqlText of trace.sqlStatements) {
        assert.ok(
          !sqlText.includes('WITH RECURSIVE granted AS'),
          `Expected no workspace-wide getGrantedPagesAndDescendants CTE, got: ${sqlText}`
        );
      }
    };

    const privHierDepth2 = `priv-docs/${privChain
      .slice(0, 2)
      .map((c) => c.slug)
      .join('/')}.md`;
    const privHierDepth10 = `priv-docs/${privChain
      .map((c) => c.slug)
      .join('/')}.md`;
    const openHierDepth10 = `open-docs/${openChain
      .map((c) => c.slug)
      .join('/')}.md`;

    // 1. Admin / Owner: depth 2 vs depth 10 hierarchical URL -> constant query count (2), 1 tx
    const adminD2 = await traceWorkspaceQueries(() =>
      ownerCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth2,
      })
    );
    const adminD10 = await traceWorkspaceQueries(() =>
      ownerCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth10,
      })
    );

    assert.equal(adminD2.trace.txCount, 1);
    assert.equal(adminD10.trace.txCount, 1);
    assert.equal(adminD10.trace.sqlQueryCount, adminD2.trace.sqlQueryCount);
    assert.ok(adminD10.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(adminD10.trace);
    assert.equal(adminD10.result.id, privChain[9]!.id);
    assert.equal(adminD10.result.commentCount, 2);
    assert.deepEqual(adminD10.result.frontmatter.authors, ['Owner Author']);
    assert.deepEqual(
      adminD10.result.ancestors.map((a) => a.id),
      privChain.slice(0, 9).map((c) => c.id)
    );

    // 2. Open-space member: sees all 9 ancestors, 1 tx, <= 4 queries, no workspace scan
    const openMemberRes = await traceWorkspaceQueries(() =>
      openMemberCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: openHierDepth10,
      })
    );
    assert.equal(openMemberRes.trace.txCount, 1);
    assert.ok(openMemberRes.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(openMemberRes.trace);
    assert.deepEqual(
      openMemberRes.result.ancestors.map((a) => a.id),
      openChain.slice(0, 9).map((c) => c.id)
    );

    // 3. Space member (private space viewer + ancestor editor grant): sees all 9 ancestors & effectiveLevel='editor'
    const spaceViewerRes = await traceWorkspaceQueries(() =>
      spaceViewerCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth10,
      })
    );
    assert.equal(spaceViewerRes.trace.txCount, 1);
    assert.ok(spaceViewerRes.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(spaceViewerRes.trace);
    assert.equal(spaceViewerRes.result.effectiveLevel, 'editor');
    assert.equal(spaceViewerRes.result.canEdit, true);
    assert.deepEqual(
      spaceViewerRes.result.ancestors.map((a) => a.id),
      privChain.slice(0, 9).map((c) => c.id)
    );

    // 4. Page-only member (granted at level 5): sees levels 5..9 via downward inheritance, constant queries
    const pageOnlyD6 = await traceWorkspaceQueries(() =>
      pageOnlyCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: `priv-docs/${privChain
          .slice(0, 6)
          .map((c) => c.slug)
          .join('/')}.md`,
      })
    );
    const pageOnlyD10 = await traceWorkspaceQueries(() =>
      pageOnlyCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth10,
      })
    );
    assert.equal(pageOnlyD6.trace.txCount, 1);
    assert.equal(pageOnlyD10.trace.txCount, 1);
    assert.equal(
      pageOnlyD10.trace.sqlQueryCount,
      pageOnlyD6.trace.sqlQueryCount
    );
    assert.ok(pageOnlyD10.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(pageOnlyD10.trace);
    assert.deepEqual(
      pageOnlyD10.result.ancestors.map((a) => a.id),
      privChain.slice(4, 9).map((c) => c.id)
    );

    // 5. Guest (leaf-only grant): sees [] ancestors, 1 tx, <= 4 queries
    const guestLeafRes = await traceWorkspaceQueries(() =>
      guestLeafCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth10,
      })
    );
    assert.equal(guestLeafRes.trace.txCount, 1);
    assert.ok(guestLeafRes.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(guestLeafRes.trace);
    assert.deepEqual(guestLeafRes.result.ancestors, []);

    // 6. Guest (ancestor grant at level 4): sees levels 4..9 via downward inheritance
    const guestAncRes = await traceWorkspaceQueries(() =>
      guestAncCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth10,
      })
    );
    assert.equal(guestAncRes.trace.txCount, 1);
    assert.ok(guestAncRes.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(guestAncRes.trace);
    assert.deepEqual(
      guestAncRes.result.ancestors.map((a) => a.id),
      privChain.slice(3, 9).map((c) => c.id)
    );

    // 7. Guest (space member): sees all 9 ancestors
    const guestSpaceRes = await traceWorkspaceQueries(() =>
      guestSpaceCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: privHierDepth10,
      })
    );
    assert.equal(guestSpaceRes.trace.txCount, 1);
    assert.ok(guestSpaceRes.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(guestSpaceRes.trace);
    assert.deepEqual(
      guestSpaceRes.result.ancestors.map((a) => a.id),
      privChain.slice(0, 9).map((c) => c.id)
    );

    // 8. Unauthorized guest: throws NOT_FOUND (not FORBIDDEN) in 1 tx
    await assert.rejects(
      () =>
        outsiderGuestCaller.page.getByPath({
          workspaceId: ws.id,
          filePath: privHierDepth10,
        }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    // 9. Slug-history fallback: rename leaf, resolve stale path in 1 tx and <= 4 queries
    const oldLeafPath = privChain[9]!.filePath;
    await ownerCaller.page.update({
      workspaceId: ws.id,
      pageId: privChain[9]!.id,
      title: 'Priv Level 10 Renamed',
      content: 'Renamed body',
    });

    const slugHistRes = await traceWorkspaceQueries(() =>
      pageOnlyCaller.page.getByPath({
        workspaceId: ws.id,
        filePath: oldLeafPath,
      })
    );
    assert.equal(slugHistRes.trace.txCount, 1);
    assert.ok(slugHistRes.trace.sqlQueryCount <= 4);
    assertNoWorkspaceGrantScan(slugHistRes.trace);
    assert.equal(slugHistRes.result.id, privChain[9]!.id);
    assert.equal(
      slugHistRes.result.canonicalFilePath,
      'priv-docs/priv-level-10-renamed.md'
    );
    assert.deepEqual(
      slugHistRes.result.ancestors.map((a) => a.id),
      privChain.slice(4, 9).map((c) => c.id)
    );

    // 10. getPageAncestors respects deleted_at IS NULL and returns ordered fields
    await adminDb
      .update(pages)
      .set({ deletedAt: new Date() })
      .where(eq(pages.id, privChain[2]!.id));

    const truncatedAncestors = await withWorkspace(ws.id, (db) =>
      getPageAncestors(db, ws.id, privChain[9]!.id, privChain[8]!.id)
    );
    // Stops before deleted level 3 (index 2), returning levels 4..9 (indices 3..8)
    assert.deepEqual(
      truncatedAncestors.map((a) => a.id),
      privChain.slice(3, 9).map((c) => c.id)
    );
    assert.equal(truncatedAncestors[0]!.depth, 6);
    assert.equal(truncatedAncestors[truncatedAncestors.length - 1]!.depth, 1);
  });
});
