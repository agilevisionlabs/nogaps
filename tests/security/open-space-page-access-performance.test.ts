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
  workspaces,
  workspaceMembers,
  users,
  spaces,
  spaceMembers,
  pages,
  pagePermissions,
} from '../../packages/db/src/index';
import {
  requirePageAccessById,
  requirePageAccessByPath,
  requirePageAccessByIds,
} from '@/server/access';

interface TracedStatement {
  text: string;
  values: unknown[];
}

interface QueryTrace {
  txCount: number;
  sqlQueryCount: number;
  sqlStatements: string[];
  statements: TracedStatement[];
}

async function traceWorkspaceQueries<T>(
  fn: () => Promise<T>
): Promise<{ result: T; trace: QueryTrace }> {
  const origQuery = pg.Client.prototype.query;
  const inTx = new WeakSet<object>();
  let txCount = 0;
  let sqlQueryCount = 0;
  const sqlStatements: string[] = [];
  const statements: TracedStatement[] = [];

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
    const values = Array.isArray(args[1])
      ? args[1]
      : first &&
          typeof first === 'object' &&
          'values' in first &&
          Array.isArray((first as { values: unknown }).values)
        ? (first as { values: unknown[] }).values
        : [];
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
      statements.push({ text: trimmed, values });
    }

    return (origQuery as (...a: unknown[]) => unknown).apply(this, args);
  };

  try {
    const result = await fn();
    return {
      result,
      trace: { txCount, sqlQueryCount, sqlStatements, statements },
    };
  } finally {
    pg.Client.prototype.query = origQuery;
  }
}

function countMatchingQueries(trace: QueryTrace, pattern: RegExp): number {
  return trace.sqlStatements.filter((sqlText) => pattern.test(sqlText)).length;
}

describe('open-space member page authorization short-circuit', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdGitDirs: string[] = [];

  async function createTestUser(label: string) {
    const email = `osauth-${label}-${randomUUID().slice(0, 8)}@example.com`;
    const [u] = await adminDb
      .insert(users)
      .values({
        email,
        name: `OSAuth ${label}`,
        emailVerified: new Date(),
      })
      .returning();
    createdUserIds.push(u.id);
    return u;
  }

  async function createTestWorkspace(ownerId: string) {
    const slug = `osauth-${randomUUID().slice(0, 8)}`;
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

    return ws;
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

  it('skips space_members and recursive ancestor CTE for open-space members while preserving guest, private, and mixed-batch authorization', async () => {
    const owner = await createTestUser('owner');
    const member = await createTestUser('member');
    const privateViewerMember = await createTestUser('priv-viewer');
    const privateAncestorEditorMember = await createTestUser('priv-anc-editor');
    const ungrantedGuest = await createTestUser('guest-none');
    const openSpaceViewerGuest = await createTestUser('guest-open-viewer');
    const openPageEditorGuest = await createTestUser('guest-open-page-editor');

    const ws = await createTestWorkspace(owner.id);

    await adminDb.insert(workspaceMembers).values([
      { workspaceId: ws.id, userId: member.id, role: 'member' },
      { workspaceId: ws.id, userId: privateViewerMember.id, role: 'member' },
      {
        workspaceId: ws.id,
        userId: privateAncestorEditorMember.id,
        role: 'member',
      },
      { workspaceId: ws.id, userId: ungrantedGuest.id, role: 'guest' },
      { workspaceId: ws.id, userId: openSpaceViewerGuest.id, role: 'guest' },
      { workspaceId: ws.id, userId: openPageEditorGuest.id, role: 'guest' },
    ]);

    const [openSpace] = await adminDb
      .insert(spaces)
      .values({
        workspaceId: ws.id,
        name: 'Open Space',
        slug: 'open-space',
        visibility: 'open',
        gitPath: 'open-space',
      })
      .returning();

    const [privateSpace] = await adminDb
      .insert(spaces)
      .values({
        workspaceId: ws.id,
        name: 'Private Space',
        slug: 'private-space',
        visibility: 'private',
        gitPath: 'private-space',
      })
      .returning();

    const [openPage1] = await adminDb
      .insert(pages)
      .values({
        workspaceId: ws.id,
        spaceId: openSpace.id,
        title: 'Open Page 1',
        filePath: 'open-space/open-page-1.md',
        createdBy: owner.id,
        updatedBy: owner.id,
      })
      .returning();

    const [openPage2] = await adminDb
      .insert(pages)
      .values({
        workspaceId: ws.id,
        spaceId: openSpace.id,
        parentPageId: openPage1.id,
        title: 'Open Page 2',
        filePath: 'open-space/open-page-2.md',
        createdBy: owner.id,
        updatedBy: owner.id,
      })
      .returning();

    const [privParent] = await adminDb
      .insert(pages)
      .values({
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        title: 'Private Parent',
        filePath: 'private-space/private-parent.md',
        createdBy: owner.id,
        updatedBy: owner.id,
      })
      .returning();

    const [privChild] = await adminDb
      .insert(pages)
      .values({
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        parentPageId: privParent.id,
        title: 'Private Child',
        filePath: 'private-space/private-child.md',
        createdBy: owner.id,
        updatedBy: owner.id,
      })
      .returning();

    await adminDb.insert(spaceMembers).values([
      {
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        userId: privateViewerMember.id,
        role: 'viewer',
      },
      {
        workspaceId: ws.id,
        spaceId: openSpace.id,
        userId: openSpaceViewerGuest.id,
        role: 'viewer',
      },
    ]);

    await adminDb.insert(pagePermissions).values([
      {
        workspaceId: ws.id,
        pageId: privParent.id,
        principalId: privateAncestorEditorMember.id,
        principalType: 'user',
        level: 'editor',
      },
      {
        workspaceId: ws.id,
        pageId: openPage1.id,
        principalId: openPageEditorGuest.id,
        principalType: 'user',
        level: 'editor',
      },
    ]);

    const spaceMembersPattern = /from\s+"?space_members"?/i;
    const recursiveAncestorsPattern = /WITH\s+RECURSIVE\s+ancestors\s+AS/i;

    // 1. Open-space member: requirePageAccessById skips space_members & recursive CTE
    const byIdOpen = await traceWorkspaceQueries(() =>
      requirePageAccessById({
        workspaceId: ws.id,
        userId: member.id,
        userRole: 'member',
        pageId: openPage2.id,
        action: 'edit_page',
      })
    );
    assert.equal(byIdOpen.result.page.id, openPage2.id);
    assert.equal(byIdOpen.result.space.id, openSpace.id);
    assert.equal(byIdOpen.result.effectiveLevel, 'editor');
    assert.equal(byIdOpen.trace.txCount, 1);
    assert.equal(byIdOpen.trace.sqlQueryCount, 1);
    assert.equal(countMatchingQueries(byIdOpen.trace, spaceMembersPattern), 0);
    assert.equal(
      countMatchingQueries(byIdOpen.trace, recursiveAncestorsPattern),
      0
    );

    // 2. Open-space member: requirePageAccessByPath skips space_members & recursive CTE
    const byPathOpen = await traceWorkspaceQueries(() =>
      requirePageAccessByPath({
        workspaceId: ws.id,
        userId: member.id,
        userRole: 'member',
        filePath: openPage2.filePath,
        action: 'manage_sharing',
      })
    );
    assert.equal(byPathOpen.result.page.id, openPage2.id);
    assert.equal(byPathOpen.result.space.id, openSpace.id);
    assert.equal(byPathOpen.result.effectiveLevel, 'editor');
    assert.equal(byPathOpen.trace.txCount, 1);
    assert.equal(byPathOpen.trace.sqlQueryCount, 1);
    assert.equal(
      countMatchingQueries(byPathOpen.trace, spaceMembersPattern),
      0
    );
    assert.equal(
      countMatchingQueries(byPathOpen.trace, recursiveAncestorsPattern),
      0
    );

    // 3. Open-space member: requirePageAccessByIds skips space_members & recursive CTE
    const byIdsOpen = await traceWorkspaceQueries(() =>
      requirePageAccessByIds({
        workspaceId: ws.id,
        userId: member.id,
        userRole: 'member',
        pageIds: [openPage2.id, openPage1.id, openPage2.id],
        action: 'edit_page',
      })
    );
    assert.deepEqual(
      byIdsOpen.result.map((r) => ({
        id: r.page.id,
        effectiveLevel: r.effectiveLevel,
      })),
      [
        { id: openPage2.id, effectiveLevel: 'editor' },
        { id: openPage1.id, effectiveLevel: 'editor' },
      ]
    );
    assert.equal(byIdsOpen.trace.txCount, 1);
    assert.equal(byIdsOpen.trace.sqlQueryCount, 1);
    assert.equal(countMatchingQueries(byIdsOpen.trace, spaceMembersPattern), 0);
    assert.equal(
      countMatchingQueries(byIdsOpen.trace, recursiveAncestorsPattern),
      0
    );

    // 4. Private-space member: still runs space_members & recursive CTE and enforces permissions
    await assert.rejects(
      () =>
        requirePageAccessById({
          workspaceId: ws.id,
          userId: member.id,
          userRole: 'member',
          pageId: privChild.id,
          action: 'view_page',
        }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    const privViewerRes = await traceWorkspaceQueries(() =>
      requirePageAccessByPath({
        workspaceId: ws.id,
        userId: privateViewerMember.id,
        userRole: 'member',
        filePath: privChild.filePath,
        action: 'view_page',
      })
    );
    assert.equal(privViewerRes.result.effectiveLevel, 'viewer');
    assert.equal(
      countMatchingQueries(privViewerRes.trace, spaceMembersPattern),
      1
    );
    assert.equal(
      countMatchingQueries(privViewerRes.trace, recursiveAncestorsPattern),
      1
    );

    await assert.rejects(
      () =>
        requirePageAccessByPath({
          workspaceId: ws.id,
          userId: privateViewerMember.id,
          userRole: 'member',
          filePath: privChild.filePath,
          action: 'edit_page',
        }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    const privAncEditorRes = await traceWorkspaceQueries(() =>
      requirePageAccessById({
        workspaceId: ws.id,
        userId: privateAncestorEditorMember.id,
        userRole: 'member',
        pageId: privChild.id,
        action: 'edit_page',
      })
    );
    assert.equal(privAncEditorRes.result.effectiveLevel, 'editor');
    assert.equal(
      countMatchingQueries(privAncEditorRes.trace, spaceMembersPattern),
      1
    );
    assert.equal(
      countMatchingQueries(privAncEditorRes.trace, recursiveAncestorsPattern),
      1
    );

    // 5. Guest in open space: still runs space_members & recursive CTE and enforces permissions
    await assert.rejects(
      () =>
        requirePageAccessById({
          workspaceId: ws.id,
          userId: ungrantedGuest.id,
          userRole: 'guest',
          pageId: openPage1.id,
          action: 'view_page',
        }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    const guestOpenViewerRes = await traceWorkspaceQueries(() =>
      requirePageAccessByPath({
        workspaceId: ws.id,
        userId: openSpaceViewerGuest.id,
        userRole: 'guest',
        filePath: openPage2.filePath,
        action: 'view_page',
      })
    );
    assert.equal(guestOpenViewerRes.result.effectiveLevel, 'viewer');
    assert.equal(
      countMatchingQueries(guestOpenViewerRes.trace, spaceMembersPattern),
      1
    );
    assert.equal(
      countMatchingQueries(guestOpenViewerRes.trace, recursiveAncestorsPattern),
      1
    );

    await assert.rejects(
      () =>
        requirePageAccessById({
          workspaceId: ws.id,
          userId: openSpaceViewerGuest.id,
          userRole: 'guest',
          pageId: openPage2.id,
          action: 'edit_page',
        }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Guest with ancestor page_permissions 'editor' on openPage1 inherits 'editor' on openPage2,
    // but still cannot manage_sharing
    const guestPageEditorRes = await traceWorkspaceQueries(() =>
      requirePageAccessByIds({
        workspaceId: ws.id,
        userId: openPageEditorGuest.id,
        userRole: 'guest',
        pageIds: [openPage2.id, openPage1.id],
        action: 'edit_page',
      })
    );
    assert.deepEqual(
      guestPageEditorRes.result.map((r) => ({
        id: r.page.id,
        effectiveLevel: r.effectiveLevel,
      })),
      [
        { id: openPage2.id, effectiveLevel: 'editor' },
        { id: openPage1.id, effectiveLevel: 'editor' },
      ]
    );
    assert.equal(
      countMatchingQueries(guestPageEditorRes.trace, spaceMembersPattern),
      1
    );
    assert.equal(
      countMatchingQueries(guestPageEditorRes.trace, recursiveAncestorsPattern),
      1
    );

    await assert.rejects(
      () =>
        requirePageAccessById({
          workspaceId: ws.id,
          userId: openPageEditorGuest.id,
          userRole: 'guest',
          pageId: openPage2.id,
          action: 'manage_sharing',
        }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // 6. Mixed open-and-private batch in requirePageAccessByIds:
    // Preserves uniquePageIds ordering and scopes space_members + CTE to private rows only.
    const mixedBatchRes = await traceWorkspaceQueries(() =>
      requirePageAccessByIds({
        workspaceId: ws.id,
        userId: privateViewerMember.id,
        userRole: 'member',
        pageIds: [openPage2.id, privChild.id, openPage1.id],
        action: 'view_page',
      })
    );
    assert.deepEqual(
      mixedBatchRes.result.map((r) => ({
        id: r.page.id,
        effectiveLevel: r.effectiveLevel,
      })),
      [
        { id: openPage2.id, effectiveLevel: 'editor' },
        { id: privChild.id, effectiveLevel: 'viewer' },
        { id: openPage1.id, effectiveLevel: 'editor' },
      ]
    );
    assert.equal(
      countMatchingQueries(mixedBatchRes.trace, spaceMembersPattern),
      1
    );
    assert.equal(
      countMatchingQueries(mixedBatchRes.trace, recursiveAncestorsPattern),
      1
    );

    const spaceMembersStmt = mixedBatchRes.trace.statements.find((s) =>
      spaceMembersPattern.test(s.text)
    );
    assert.ok(spaceMembersStmt);
    assert.ok(spaceMembersStmt.values.includes(privateSpace.id));
    assert.ok(!spaceMembersStmt.values.includes(openSpace.id));

    const cteStmt = mixedBatchRes.trace.statements.find((s) =>
      recursiveAncestorsPattern.test(s.text)
    );
    assert.ok(cteStmt);
    assert.ok(cteStmt.values.includes(privChild.id));
    assert.ok(!cteStmt.values.includes(openPage1.id));
    assert.ok(!cteStmt.values.includes(openPage2.id));

    // Mixed batch still rejects when the private page lacks required action
    await assert.rejects(
      () =>
        requirePageAccessByIds({
          workspaceId: ws.id,
          userId: privateViewerMember.id,
          userRole: 'member',
          pageIds: [openPage1.id, privChild.id],
          action: 'edit_page',
        }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Mixed batch still rejects with NOT_FOUND when member has zero access to the private page
    await assert.rejects(
      () =>
        requirePageAccessByIds({
          workspaceId: ws.id,
          userId: member.id,
          userRole: 'member',
          pageIds: [openPage1.id, privChild.id],
          action: 'view_page',
        }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );
  });
});
