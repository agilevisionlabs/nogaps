import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import pg from 'pg';

import {
  adminDb,
  withWorkspace,
  workspaces,
  workspaceMembers,
  workspaceInvitations,
  pagePermissions,
  pageSlugHistory,
  comments,
  commentReactions,
  apiKeys,
  shareLinks,
  users,
} from '../../packages/db/src/index';
import { createStorageBackend } from '../../packages/storage/src/index';
import { createCallerFactory } from '@/server/trpc';
import { appRouter } from '@/server/routers/_app';
import { validateWebhookTargetUrl } from '@/server/webhooks/targets';
import { loadShareLinkPageByToken } from '@/server/published-page';
import {
  SHARE_UNLOCK_COOKIE_NAME,
  buildShareUnlockCookiePath,
  buildShareUnlockSetCookieHeader,
  extractCookieFromHeader,
  getPasswordVersion,
  signShareUnlockCookieValue,
  verifyShareUnlockCookieValue,
} from '@/server/share-unlock-cookie';
import { buildHierarchicalExportPlan } from '@/server/export-utils';
import { hashPassword } from '@/server/lib/password';

const createCaller = createCallerFactory(appRouter);

function makeCaller(
  user: { id: string; email: string; name?: string | null },
  opts?: { req?: Request | null; resHeaders?: Headers }
) {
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
    req: opts?.req ?? null,
    resHeaders: opts?.resHeaders,
  });
}

function makePublicCaller(opts?: {
  req?: Request | null;
  resHeaders?: Headers;
}) {
  return createCaller({
    session: null,
    user: null,
    req: opts?.req ?? null,
    resHeaders: opts?.resHeaders,
  });
}

describe('M1 UX Audit Remediation Contracts', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdGitDirs: string[] = [];

  async function createTestUser(label: string, verified = true) {
    const email = `m1-${label}-${randomUUID().slice(0, 8)}@example.com`;
    const [u] = await adminDb
      .insert(users)
      .values({
        email,
        name: `M1 ${label}`,
        emailVerified: verified ? new Date() : null,
      })
      .returning();
    createdUserIds.push(u.id);
    return u;
  }

  async function createTestWorkspace(slugPrefix: string, ownerId: string) {
    const slug = `m1-${slugPrefix}-${randomUUID().slice(0, 8)}`;
    const gitRepoPath = path.resolve(process.env.GIT_REPOS_PATH!, slug);
    createdGitDirs.push(gitRepoPath);

    const [ws] = await adminDb
      .insert(workspaces)
      .values({
        name: `Workspace ${slug}`,
        slug,
        storageBackend: 'git',
        gitRepoPath,
        s3Prefix: null,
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

  // ─── F-01: Slug History + Hierarchical Path Resolution + RLS ─────────────

  it('F-01: records slug history on rename/move, resolves hierarchical & stale paths, and enforces RLS on page_slug_history', async () => {
    const ownerA = await createTestUser('f01-owner-a');
    const guestA = await createTestUser('f01-guest-a');
    const ownerB = await createTestUser('f01-owner-b');

    const wsA = await createTestWorkspace('f01-a', ownerA.id);
    const wsB = await createTestWorkspace('f01-b', ownerB.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: wsA.id,
      userId: guestA.id,
      role: 'guest',
    });

    const callerA = makeCaller(ownerA);
    const callerB = makeCaller(ownerB);
    const guestCallerA = makeCaller(guestA);

    const spaceDocs = await callerA.space.create({
      workspaceId: wsA.id,
      name: 'Docs',
      slug: 'docs',
      visibility: 'open',
    });
    const spaceTarget = await callerA.space.create({
      workspaceId: wsA.id,
      name: 'Archive',
      slug: 'archive',
      visibility: 'open',
    });
    const spaceB = await callerB.space.create({
      workspaceId: wsB.id,
      name: 'Docs B',
      slug: 'docs-b',
      visibility: 'open',
    });

    const parent = await callerA.page.create({
      workspaceId: wsA.id,
      spaceId: spaceDocs.id,
      title: 'Parent Guide',
      content: 'Parent body',
    });
    const child = await callerA.page.create({
      workspaceId: wsA.id,
      spaceId: spaceDocs.id,
      parentPageId: parent.id,
      title: 'Child Topic',
      content: 'Child body',
    });

    // Hierarchical resolution: docs/parent-guide/child-topic.md -> docs/child-topic.md
    const byHierarchical = await callerA.page.getByPath({
      workspaceId: wsA.id,
      filePath: 'docs/parent-guide/child-topic.md',
    });
    assert.equal(byHierarchical.id, child.id);
    assert.equal(byHierarchical.canonicalFilePath, 'docs/child-topic.md');
    assert.equal(byHierarchical.spaceName, 'Docs');
    assert.equal(byHierarchical.ancestors.length, 1);
    assert.equal(byHierarchical.ancestors[0]!.id, parent.id);

    // Restricted guest granted only child page sees child, but parent is filtered out of ancestors
    await adminDb.insert(pagePermissions).values({
      workspaceId: wsA.id,
      pageId: child.id,
      principalId: guestA.id,
      principalType: 'user',
      level: 'viewer',
    });
    const guestChild = await guestCallerA.page.getByPath({
      workspaceId: wsA.id,
      filePath: 'docs/parent-guide/child-topic.md',
    });
    assert.equal(guestChild.id, child.id);
    assert.deepEqual(guestChild.ancestors, []);

    // Rename parent via page.update -> records old path in page_slug_history
    const oldParentPath = parent.filePath;
    const renamedParent = await callerA.page.update({
      workspaceId: wsA.id,
      pageId: parent.id,
      title: 'Renamed Guide',
      content: 'Parent body updated',
    });
    assert.equal(renamedParent.filePath, 'docs/renamed-guide.md');

    const histRows = await withWorkspace(wsA.id, (db) =>
      db
        .select()
        .from(pageSlugHistory)
        .where(eq(pageSlugHistory.pageId, parent.id))
    );
    assert.equal(histRows.length, 1);
    assert.equal(histRows[0]!.oldFilePath, oldParentPath);

    // Stale old path still resolves to renamed parent
    const viaOldPath = await callerA.page.getByPath({
      workspaceId: wsA.id,
      filePath: oldParentPath,
    });
    assert.equal(viaOldPath.id, parent.id);
    assert.equal(viaOldPath.canonicalFilePath, 'docs/renamed-guide.md');

    // Cross-space move also records slug history
    await callerA.page.move({
      workspaceId: wsA.id,
      pageId: parent.id,
      spaceId: spaceTarget.id,
    });
    const viaPreMovePath = await callerA.page.getByPath({
      workspaceId: wsA.id,
      filePath: 'docs/renamed-guide.md',
    });
    assert.equal(viaPreMovePath.id, parent.id);
    assert.equal(viaPreMovePath.canonicalFilePath, 'archive/renamed-guide.md');

    // Workspace B page rename creates history in B that is invisible/unwritable from A (RLS)
    const pageB = await callerB.page.create({
      workspaceId: wsB.id,
      spaceId: spaceB.id,
      title: 'Tenant B Old',
      content: 'Secret B',
    });
    await callerB.page.update({
      workspaceId: wsB.id,
      pageId: pageB.id,
      title: 'Tenant B New',
      content: 'Secret B',
    });

    await withWorkspace(wsA.id, async (db) => {
      const visibleInA = await db.select().from(pageSlugHistory);
      assert.ok(visibleInA.every((r) => r.workspaceId === wsA.id));

      await assert.rejects(
        db.insert(pageSlugHistory).values({
          workspaceId: wsB.id,
          pageId: pageB.id,
          oldFilePath: 'docs-b/injected.md',
        })
      );
    });

    // Unset app.current_workspace_id on nogaps_app fails closed (0 rows)
    const rawAppPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
    });
    try {
      const res = await rawAppPool.query(
        'SELECT count(*)::int AS cnt FROM page_slug_history'
      );
      assert.equal(res.rows[0].cnt, 0);
    } finally {
      await rawAppPool.end();
    }
  });

  // ─── F-12: Duplicate Invite CONFLICT + Encrypted Token ───────────────────

  it('F-12: rejects duplicate active invite unless replaceExisting=true and stores encryptedToken decryptable via listInvitations', async () => {
    const owner = await createTestUser('f12-owner');
    const invitee = await createTestUser('f12-invitee');
    const ws = await createTestWorkspace('f12', owner.id);
    const ownerCaller = makeCaller(owner);
    const inviteeCaller = makeCaller(invitee);

    const first = await ownerCaller.workspace.invite({
      workspaceId: ws.id,
      email: invitee.email,
      role: 'member',
    });
    assert.ok(first.token.length >= 20);

    // Check DB stores encryptedToken with v1: prefix, never raw token
    const [dbRow] = await adminDb
      .select()
      .from(workspaceInvitations)
      .where(eq(workspaceInvitations.id, first.id));
    assert.ok(dbRow.encryptedToken?.startsWith('v1:'));
    assert.notEqual(dbRow.encryptedToken, first.token);

    // Duplicate invite without replaceExisting -> CONFLICT
    await assert.rejects(
      ownerCaller.workspace.invite({
        workspaceId: ws.id,
        email: invitee.email.toUpperCase(),
        role: 'guest',
      }),
      (err: { code?: string }) => err.code === 'CONFLICT'
    );

    // listInvitations decrypts and returns exact plaintext token
    const listed1 = await ownerCaller.workspace.listInvitations({
      workspaceId: ws.id,
    });
    assert.equal(listed1.length, 1);
    assert.equal(listed1[0]!.id, first.id);
    assert.equal(listed1[0]!.token, first.token);

    // replaceExisting: true supersedes the pending invite with a new token
    const replaced = await ownerCaller.workspace.invite({
      workspaceId: ws.id,
      email: invitee.email,
      role: 'guest',
      replaceExisting: true,
    });
    assert.notEqual(replaced.id, first.id);
    assert.notEqual(replaced.token, first.token);
    assert.equal(replaced.role, 'guest');

    // Old token no longer works
    await assert.rejects(
      inviteeCaller.workspace.acceptInvite({ token: first.token }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    // Regenerate rotates token and updates encryptedToken
    const regenerated = await ownerCaller.workspace.regenerateInvitation({
      workspaceId: ws.id,
      invitationId: replaced.id,
    });
    assert.notEqual(regenerated.token, replaced.token);

    const listed2 = await ownerCaller.workspace.listInvitations({
      workspaceId: ws.id,
    });
    assert.equal(listed2.length, 1);
    assert.equal(listed2[0]!.token, regenerated.token);

    // Accepting with the decrypted/regenerated token succeeds
    const accepted = await inviteeCaller.workspace.acceptInvite({
      token: listed2[0]!.token!,
    });
    assert.equal(accepted.workspaceId, ws.id);
    assert.equal(accepted.role, 'guest');
  });

  // ─── F-13: updateMemberRole Owner / Admin / Self Guards ──────────────────

  it('F-13: enforces owner/admin/self guards in workspace.updateMemberRole', async () => {
    const owner = await createTestUser('f13-owner');
    const admin1 = await createTestUser('f13-admin1');
    const admin2 = await createTestUser('f13-admin2');
    const member = await createTestUser('f13-member');
    const outsider = await createTestUser('f13-outsider');

    const ws = await createTestWorkspace('f13', owner.id);
    await adminDb.insert(workspaceMembers).values([
      { workspaceId: ws.id, userId: admin1.id, role: 'admin' },
      { workspaceId: ws.id, userId: admin2.id, role: 'admin' },
      { workspaceId: ws.id, userId: member.id, role: 'member' },
    ]);

    const ownerCaller = makeCaller(owner);
    const adminCaller = makeCaller(admin1);
    const memberCaller = makeCaller(member);

    // Member cannot update roles
    await assert.rejects(
      memberCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: admin1.id,
        role: 'guest',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Self role change rejected with BAD_REQUEST
    await assert.rejects(
      ownerCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: owner.id,
        role: 'admin',
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );
    await assert.rejects(
      adminCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: admin1.id,
        role: 'member',
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );

    // Non-member target -> NOT_FOUND
    await assert.rejects(
      ownerCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: outsider.id,
        role: 'member',
      }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    // Cannot change owner role
    await assert.rejects(
      adminCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: owner.id,
        role: 'member',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Admin cannot promote member to admin or demote another admin
    await assert.rejects(
      adminCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: member.id,
        role: 'admin',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      adminCaller.workspace.updateMemberRole({
        workspaceId: ws.id,
        userId: admin2.id,
        role: 'member',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Admin CAN demote member to guest and promote back to member
    const toGuest = await adminCaller.workspace.updateMemberRole({
      workspaceId: ws.id,
      userId: member.id,
      role: 'guest',
    });
    assert.equal(toGuest.role, 'guest');

    // Owner CAN promote member -> admin and demote admin2 -> member
    const toAdmin = await ownerCaller.workspace.updateMemberRole({
      workspaceId: ws.id,
      userId: member.id,
      role: 'admin',
    });
    assert.equal(toAdmin.role, 'admin');

    const demoted = await ownerCaller.workspace.updateMemberRole({
      workspaceId: ws.id,
      userId: admin2.id,
      role: 'member',
    });
    assert.equal(demoted.role, 'member');
  });

  // ─── F-14: Self-Remove Guard + Parent Comment Tombstone ──────────────────

  it('F-14: blocks self-removal in removeMember and tombstones parent comments that have replies', async () => {
    const owner = await createTestUser('f14-owner');
    const member = await createTestUser('f14-member');
    const ws = await createTestWorkspace('f14', owner.id);
    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: member.id,
      role: 'member',
    });

    const ownerCaller = makeCaller(owner);
    const memberCaller = makeCaller(member);

    // Self-remove guard
    await assert.rejects(
      ownerCaller.workspace.removeMember({
        workspaceId: ws.id,
        userId: owner.id,
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );

    const space = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Forum',
      slug: 'forum',
      visibility: 'open',
    });
    const page = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Thread Page',
      content: 'Discussion',
    });

    const parentComment = await ownerCaller.comment.create({
      workspaceId: ws.id,
      pageId: page.id,
      body: 'Top-level question',
    });
    const replyComment = await memberCaller.comment.create({
      workspaceId: ws.id,
      pageId: page.id,
      parentId: parentComment.id,
      body: 'Helpful reply',
    });
    const leafComment = await memberCaller.comment.create({
      workspaceId: ws.id,
      pageId: page.id,
      body: 'Standalone note',
    });

    // Delete parent comment with reply -> tombstone
    const delParentRes = await ownerCaller.comment.delete({
      workspaceId: ws.id,
      commentId: parentComment.id,
    });
    assert.deepEqual(delParentRes, { success: true });

    const listAfterParentDel = await ownerCaller.comment.list({
      workspaceId: ws.id,
      pageId: page.id,
    });
    const tombstoned = listAfterParentDel.find(
      (c) => c.id === parentComment.id
    );
    assert.ok(tombstoned);
    assert.ok(tombstoned.deletedAt instanceof Date);
    assert.equal(tombstoned.body, '[Deleted comment]');

    const replyStillPresent = listAfterParentDel.find(
      (c) => c.id === replyComment.id
    );
    assert.ok(replyStillPresent);
    assert.equal(replyStillPresent.parentId, parentComment.id);
    assert.equal(replyStillPresent.deletedAt, null);

    // page.getByPath commentCount excludes tombstoned parent (2 active: reply + leaf)
    const pageDetails = await ownerCaller.page.getByPath({
      workspaceId: ws.id,
      filePath: page.filePath,
    });
    assert.equal(pageDetails.commentCount, 2);

    // Tombstoned comment cannot be edited, replied to, resolved, reopened, deleted again, or reacted to
    await assert.rejects(
      ownerCaller.comment.update({
        workspaceId: ws.id,
        commentId: parentComment.id,
        body: 'Edited',
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );
    await assert.rejects(
      memberCaller.comment.create({
        workspaceId: ws.id,
        pageId: page.id,
        parentId: parentComment.id,
        body: 'Reply to deleted',
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );
    await assert.rejects(
      ownerCaller.comment.resolve({
        workspaceId: ws.id,
        commentId: parentComment.id,
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );
    await assert.rejects(
      ownerCaller.comment.reopen({
        workspaceId: ws.id,
        commentId: parentComment.id,
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );
    await assert.rejects(
      ownerCaller.comment.addReaction({
        workspaceId: ws.id,
        commentId: parentComment.id,
        emoji: '👍',
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );
    await assert.rejects(
      ownerCaller.comment.delete({
        workspaceId: ws.id,
        commentId: parentComment.id,
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );

    // Leaf comment without replies is hard-deleted
    await memberCaller.comment.delete({
      workspaceId: ws.id,
      commentId: leafComment.id,
    });
    const [leafRow] = await adminDb
      .select()
      .from(comments)
      .where(eq(comments.id, leafComment.id));
    assert.equal(leafRow, undefined);
  });

  // ─── F-15: HTTPS Webhook Validation + SSRF Check Order ───────────────────

  it('F-15: runs SSRF check before HTTPS enforcement and blocks cleartext HTTP unless ALLOW_INSECURE_WEBHOOKS=true', async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    const origAllowInsecure = process.env.ALLOW_INSECURE_WEBHOOKS;

    try {
      (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';
      process.env.ALLOW_INSECURE_WEBHOOKS = 'false';

      // SSRF check must fire BEFORE the HTTPS check on private/localhost HTTP URLs
      await assert.rejects(
        validateWebhookTargetUrl('http://127.0.0.1/hook'),
        /private or reserved IP/i
      );
      await assert.rejects(
        validateWebhookTargetUrl('http://169.254.169.254/latest/meta-data/'),
        /private or reserved IP/i
      );
      await assert.rejects(
        validateWebhookTargetUrl('http://localhost/hook'),
        /Localhost URLs are not allowed/i
      );

      // Public HTTP URL passes SSRF check, then fails HTTPS check even outside NODE_ENV=production
      await assert.rejects(
        validateWebhookTargetUrl('http://example.com/hook'),
        /https in production/i
      );

      // Public HTTPS URL succeeds
      const validHttps = await validateWebhookTargetUrl(
        'https://example.com/hook'
      );
      assert.equal(validHttps, 'https://example.com/hook');

      // Opt-in ALLOW_INSECURE_WEBHOOKS=true allows public HTTP while still blocking private IPs
      process.env.ALLOW_INSECURE_WEBHOOKS = 'true';
      const allowedHttp = await validateWebhookTargetUrl(
        'http://example.com/hook'
      );
      assert.equal(allowedHttp, 'http://example.com/hook');
      await assert.rejects(
        validateWebhookTargetUrl('http://127.0.0.1/hook'),
        /private or reserved IP/i
      );
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        origNodeEnv;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
      process.env.ALLOW_INSECURE_WEBHOOKS = origAllowInsecure;
    }
  });

  // ─── F-24: Signed Unlock Cookie + loadShareLinkPageByToken ───────────────

  it('F-24: signs/verifies HttpOnly unlock cookies, honors them across sharing procedures, and loads share link pages by token', async () => {
    const owner = await createTestUser('f24-owner');
    const ws = await createTestWorkspace('f24', owner.id);
    const ownerCaller = makeCaller(owner);

    const space = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Public',
      slug: 'public',
      visibility: 'open',
    });
    const page = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Protected Share',
      content: '# Secret Heading\n\nProtected body text.',
    });

    // Cookie primitive contracts
    const tokenCookiePath = buildShareUnlockCookiePath('token', 'abc\r\n;123');
    assert.equal(tokenCookiePath, '/pub/link/abc123');
    const slugCookiePath = buildShareUnlockCookiePath(
      'slug',
      'my-ws/public/protected-share'
    );
    assert.equal(slugCookiePath, '/pub/my-ws/public/protected-share');

    const signed = await signShareUnlockCookieValue({
      kind: 'token',
      target: 'tok-1',
      pwVer: 'pwver-abc',
    });
    assert.equal(
      await verifyShareUnlockCookieValue(signed, {
        kind: 'token',
        target: 'tok-1',
        pwVer: 'pwver-abc',
      }),
      true
    );
    assert.equal(
      await verifyShareUnlockCookieValue(signed, {
        kind: 'token',
        target: 'tok-2',
        pwVer: 'pwver-abc',
      }),
      false
    );
    assert.equal(
      await verifyShareUnlockCookieValue(signed, {
        kind: 'token',
        target: 'tok-1',
        pwVer: 'pwver-rotated',
      }),
      false
    );
    assert.equal(
      await verifyShareUnlockCookieValue(`${signed}tamper`, {
        kind: 'token',
        target: 'tok-1',
        pwVer: 'pwver-abc',
      }),
      false
    );

    const setCookieStr = buildShareUnlockSetCookieHeader({
      kind: 'token',
      target: 'tok-1',
      value: signed,
    });
    assert.ok(setCookieStr.includes(`${SHARE_UNLOCK_COOKIE_NAME}=${signed}`));
    assert.ok(setCookieStr.includes('Path=/pub/link/tok-1'));
    assert.ok(setCookieStr.includes('HttpOnly'));
    assert.ok(setCookieStr.includes('SameSite=Lax'));

    // 1. Password-protected token link via sharing router + loadShareLinkPageByToken
    const linkSecret = 'correct-horse-battery-staple';
    const tokenLink = await ownerCaller.sharing.createLink({
      workspaceId: ws.id,
      pageId: page.id,
      mode: 'link',
      scope: 'page',
      password: linkSecret,
      allowIndexing: false,
    });

    // Before unlock: getPublicPage & loadShareLinkPageByToken require password
    const pubBefore = await makePublicCaller().sharing.getPublicPage({
      token: tokenLink.token,
    });
    assert.deepEqual(pubBefore, { requiresPassword: true });

    const ssrBefore = await loadShareLinkPageByToken(tokenLink.token);
    assert.deepEqual(ssrBefore, { status: 'needs-password' });

    // Wrong password rejected
    await assert.rejects(
      makePublicCaller().sharing.unlockPublicPage({
        token: tokenLink.token,
        password: 'wrong-password',
      }),
      (err: { code?: string }) => err.code === 'UNAUTHORIZED'
    );

    // Correct password sets signed HttpOnly Set-Cookie on resHeaders
    const resHeaders = new Headers();
    const unlocked = await makePublicCaller({
      resHeaders,
    }).sharing.unlockPublicPage({
      token: tokenLink.token,
      password: linkSecret,
    });
    assert.equal(unlocked.title, 'Protected Share');
    assert.ok(unlocked.html.includes('Protected body text.'));

    const setCookieHeader = resHeaders.get('set-cookie');
    assert.ok(setCookieHeader);
    assert.ok(setCookieHeader.includes('HttpOnly'));
    assert.ok(
      setCookieHeader.includes(
        `Path=/pub/link/${encodeURIComponent(tokenLink.token)}`
      )
    );

    const cookieVal = extractCookieFromHeader(
      setCookieHeader.split(';')[0],
      SHARE_UNLOCK_COOKIE_NAME
    );
    assert.ok(cookieVal);

    // Subsequent getPublicPage & loadShareLinkPageByToken with cookie succeed without re-entering password
    const pubWithCookie = await makePublicCaller({
      req: new Request('http://localhost/pub/link', {
        headers: { cookie: `${SHARE_UNLOCK_COOKIE_NAME}=${cookieVal}` },
      }),
    }).sharing.getPublicPage({ token: tokenLink.token });
    assert.equal(pubWithCookie.requiresPassword, false);
    if (!pubWithCookie.requiresPassword) {
      assert.equal(pubWithCookie.title, 'Protected Share');
    }

    const ssrWithCookie = await loadShareLinkPageByToken(tokenLink.token, {
      unlockCookieValue: cookieVal,
    });
    assert.equal(ssrWithCookie.status, 'ok');
    if (ssrWithCookie.status === 'ok') {
      assert.equal(ssrWithCookie.title, 'Protected Share');
      assert.equal('passwordHashVersion' in ssrWithCookie, false);
    }

    // Rotating the link's passwordHash invalidates the old cookie
    const rotatedHash = await hashPassword('new-rotated-password-123');
    await adminDb
      .update(shareLinks)
      .set({ passwordHash: rotatedHash })
      .where(eq(shareLinks.id, tokenLink.id));
    const ssrAfterPwRotation = await loadShareLinkPageByToken(tokenLink.token, {
      unlockCookieValue: cookieVal,
    });
    assert.deepEqual(ssrAfterPwRotation, { status: 'needs-password' });

    // Non-existent, expired, and space-scoped share links
    assert.deepEqual(await loadShareLinkPageByToken('nonexistent-token'), {
      status: 'not-found',
    });

    const expiredLink = await ownerCaller.sharing.createLink({
      workspaceId: ws.id,
      pageId: page.id,
      mode: 'link',
      scope: 'page',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    assert.deepEqual(await loadShareLinkPageByToken(expiredLink.token), {
      status: 'expired',
    });

    const spaceLink = await ownerCaller.sharing.createLink({
      workspaceId: ws.id,
      spaceId: space.id,
      mode: 'link',
      scope: 'space',
    });
    assert.deepEqual(await loadShareLinkPageByToken(spaceLink.token), {
      status: 'unsupported',
    });

    // 2. Password-protected published slug also sets and honors cookie
    const pubSecret = 'published-secret-999';
    const publishedLink = await ownerCaller.sharing.createLink({
      workspaceId: ws.id,
      pageId: page.id,
      mode: 'published',
      scope: 'page',
      password: pubSecret,
      allowIndexing: false,
    });
    assert.ok(publishedLink.publishedSlug);

    const pubResHeaders = new Headers();
    const unlockedPub = await makePublicCaller({
      resHeaders: pubResHeaders,
    }).sharing.getPublishedPage({
      slug: publishedLink.publishedSlug!,
      password: pubSecret,
    });
    assert.equal(unlockedPub.title, 'Protected Share');

    const pubSetCookie = pubResHeaders.get('set-cookie');
    assert.ok(pubSetCookie);
    const pubCookieVal = extractCookieFromHeader(
      pubSetCookie.split(';')[0],
      SHARE_UNLOCK_COOKIE_NAME
    );
    assert.ok(pubCookieVal);

    const unlockedViaCookie = await makePublicCaller({
      req: new Request('http://localhost/pub', {
        headers: { cookie: `${SHARE_UNLOCK_COOKIE_NAME}=${pubCookieVal}` },
      }),
    }).sharing.getPublishedPage({
      slug: publishedLink.publishedSlug!,
    });
    assert.equal(unlockedViaCookie.title, 'Protected Share');

    // Verify getPasswordVersion produces distinct versions for distinct password hashes
    const otherHash = await hashPassword('another-distinct-password-456');
    assert.ok(getPasswordVersion(rotatedHash).length > 0);
    assert.notEqual(
      getPasswordVersion(rotatedHash),
      getPasswordVersion(otherHash)
    );
  });

  // ─── F-25: Comment Edit, Reopen, Reactions ───────────────────────────────

  it('F-25: supports comment.update (author-only), comment.reopen, and comment reactions', async () => {
    const owner = await createTestUser('f25-owner');
    const member = await createTestUser('f25-member');
    const guest = await createTestUser('f25-guest');
    const ws = await createTestWorkspace('f25', owner.id);

    await adminDb.insert(workspaceMembers).values([
      { workspaceId: ws.id, userId: member.id, role: 'member' },
      { workspaceId: ws.id, userId: guest.id, role: 'guest' },
    ]);

    const ownerCaller = makeCaller(owner);
    const memberCaller = makeCaller(member);
    const guestCaller = makeCaller(guest);

    const space = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Notes',
      slug: 'notes',
      visibility: 'open',
    });
    const page = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Commentable',
      content: 'Body',
    });

    const c = await memberCaller.comment.create({
      workspaceId: ws.id,
      pageId: page.id,
      body: 'Initial comment',
    });

    // Only author can edit (even owner cannot edit member's comment)
    await assert.rejects(
      ownerCaller.comment.update({
        workspaceId: ws.id,
        commentId: c.id,
        body: 'Hijacked',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Guest without page grant cannot access/edit/react
    await assert.rejects(
      guestCaller.comment.addReaction({
        workspaceId: ws.id,
        commentId: c.id,
        emoji: '👍',
      }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    const updated = await memberCaller.comment.update({
      workspaceId: ws.id,
      commentId: c.id,
      body: 'Edited comment',
    });
    assert.equal(updated.body, 'Edited comment');

    // Resolve and reopen
    const resolved = await memberCaller.comment.resolve({
      workspaceId: ws.id,
      commentId: c.id,
    });
    assert.ok(resolved.resolvedAt instanceof Date);
    assert.equal(resolved.resolvedBy, member.id);

    // Another non-admin member cannot reopen
    const member2 = await createTestUser('f25-member2');
    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: member2.id,
      role: 'member',
    });
    await assert.rejects(
      makeCaller(member2).comment.reopen({
        workspaceId: ws.id,
        commentId: c.id,
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Owner (admin+) can reopen
    const reopened = await ownerCaller.comment.reopen({
      workspaceId: ws.id,
      commentId: c.id,
    });
    assert.equal(reopened.resolvedAt, null);
    assert.equal(reopened.resolvedBy, null);

    // Reactions: add (idempotent), aggregate count + reactedByMe, remove
    await memberCaller.comment.addReaction({
      workspaceId: ws.id,
      commentId: c.id,
      emoji: '👍',
    });
    await memberCaller.comment.addReaction({
      workspaceId: ws.id,
      commentId: c.id,
      emoji: '👍',
    });
    await ownerCaller.comment.addReaction({
      workspaceId: ws.id,
      commentId: c.id,
      emoji: '👍',
    });
    await ownerCaller.comment.addReaction({
      workspaceId: ws.id,
      commentId: c.id,
      emoji: '🚀',
    });

    const listForMember = await memberCaller.comment.list({
      workspaceId: ws.id,
      pageId: page.id,
    });
    const itemForMember = listForMember.find((r) => r.id === c.id)!;
    const thumbsForMember = itemForMember.reactions.find(
      (r) => r.emoji === '👍'
    );
    const rocketForMember = itemForMember.reactions.find(
      (r) => r.emoji === '🚀'
    );
    assert.deepEqual(thumbsForMember, {
      emoji: '👍',
      count: 2,
      reactedByMe: true,
    });
    assert.deepEqual(rocketForMember, {
      emoji: '🚀',
      count: 1,
      reactedByMe: false,
    });

    // Remove member's 👍 reaction -> count drops to 1 and reactedByMe becomes false for member
    await memberCaller.comment.removeReaction({
      workspaceId: ws.id,
      commentId: c.id,
      emoji: '👍',
    });
    const listAfterRemove = await memberCaller.comment.list({
      workspaceId: ws.id,
      pageId: page.id,
    });
    const thumbsAfter = listAfterRemove
      .find((r) => r.id === c.id)!
      .reactions.find((r) => r.emoji === '👍');
    assert.deepEqual(thumbsAfter, {
      emoji: '👍',
      count: 1,
      reactedByMe: false,
    });

    const dbReactionRows = await adminDb
      .select()
      .from(commentReactions)
      .where(eq(commentReactions.commentId, c.id));
    assert.equal(dbReactionRows.length, 2);
  });

  // ─── F-26: apiKeys.delete ────────────────────────────────────────────────

  it('F-26: apiKeys.delete requires admin role, hard-deletes key, and enforces workspace scoping', async () => {
    const ownerA = await createTestUser('f26-owner-a');
    const memberA = await createTestUser('f26-member-a');
    const ownerB = await createTestUser('f26-owner-b');

    const wsA = await createTestWorkspace('f26-a', ownerA.id);
    const wsB = await createTestWorkspace('f26-b', ownerB.id);
    await adminDb.insert(workspaceMembers).values({
      workspaceId: wsA.id,
      userId: memberA.id,
      role: 'member',
    });

    const ownerACaller = makeCaller(ownerA);
    const memberACaller = makeCaller(memberA);
    const ownerBCaller = makeCaller(ownerB);

    const keyA = await ownerACaller.apiKeys.create({
      workspaceId: wsA.id,
      name: 'Temp Key A',
    });
    const keyB = await ownerBCaller.apiKeys.create({
      workspaceId: wsB.id,
      name: 'Key B',
    });

    // Non-admin member cannot delete
    await assert.rejects(
      memberACaller.apiKeys.delete({
        workspaceId: wsA.id,
        keyId: keyA.id,
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Cross-workspace delete fails with NOT_FOUND
    await assert.rejects(
      ownerACaller.apiKeys.delete({
        workspaceId: wsA.id,
        keyId: keyB.id,
      }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    // Owner A deletes keyA -> hard deleted from api_keys
    const delRes = await ownerACaller.apiKeys.delete({
      workspaceId: wsA.id,
      keyId: keyA.id,
    });
    assert.deepEqual(delRes, { success: true });

    const [rowAfter] = await adminDb
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, keyA.id));
    assert.equal(rowAfter, undefined);

    // Second delete throws NOT_FOUND
    await assert.rejects(
      ownerACaller.apiKeys.delete({
        workspaceId: wsA.id,
        keyId: keyA.id,
      }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );

    // Key B remains intact
    const [rowB] = await adminDb
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, keyB.id), eq(apiKeys.workspaceId, wsB.id)));
    assert.ok(rowB);
  });

  // ─── F-29: Hierarchical ZIP Export Plan ──────────────────────────────────

  it('F-29: buildHierarchicalExportPlan nests child pages & attachments under parent slug folders and excludes .nogaps', () => {
    const spacesInput = [
      { id: 'sp-1', gitPath: 'docs' },
      { id: 'sp-2', gitPath: 'eng' },
    ];
    const pagesInput = [
      {
        id: 'p-root',
        spaceId: 'sp-1',
        parentPageId: null,
        filePath: 'docs/getting-started.md',
      },
      {
        id: 'p-child',
        spaceId: 'sp-1',
        parentPageId: 'p-root',
        filePath: 'docs/installation.md',
      },
      {
        id: 'p-grandchild',
        spaceId: 'sp-1',
        parentPageId: 'p-child',
        filePath: 'docs/docker.md',
      },
      {
        id: 'p-other-space',
        spaceId: 'sp-2',
        parentPageId: null,
        filePath: 'eng/architecture.md',
      },
      {
        id: 'p-internal',
        spaceId: 'sp-1',
        parentPageId: null,
        filePath: '.nogaps/internal.md',
      },
    ];
    const attachmentsInput = [
      {
        pageId: 'p-grandchild',
        filePath: 'docs/.attachments/p-grandchild/diagram.png',
      },
      {
        pageId: null,
        filePath: '.nogaps/meta.json',
      },
    ];

    // Workspace export (includeSpacePrefix: true)
    const wsPlan = buildHierarchicalExportPlan({
      pages: pagesInput,
      spaces: spacesInput,
      attachments: attachmentsInput,
      includeSpacePrefix: true,
    });
    assert.deepEqual(wsPlan, [
      {
        storagePath: 'docs/getting-started.md',
        zipPath: 'docs/getting-started.md',
      },
      {
        storagePath: 'docs/installation.md',
        zipPath: 'docs/getting-started/installation.md',
      },
      {
        storagePath: 'docs/docker.md',
        zipPath: 'docs/getting-started/installation/docker.md',
      },
      {
        storagePath: 'eng/architecture.md',
        zipPath: 'eng/architecture.md',
      },
      {
        storagePath: 'docs/.attachments/p-grandchild/diagram.png',
        zipPath:
          'docs/getting-started/installation/.attachments/p-grandchild/diagram.png',
      },
    ]);

    // Space export (includeSpacePrefix: false)
    const spacePlan = buildHierarchicalExportPlan({
      pages: pagesInput.filter((p) => p.spaceId === 'sp-1'),
      spaces: [spacesInput[0]!],
      attachments: [attachmentsInput[0]!],
      includeSpacePrefix: false,
    });
    assert.deepEqual(spacePlan, [
      {
        storagePath: 'docs/getting-started.md',
        zipPath: 'getting-started.md',
      },
      {
        storagePath: 'docs/installation.md',
        zipPath: 'getting-started/installation.md',
      },
      {
        storagePath: 'docs/docker.md',
        zipPath: 'getting-started/installation/docker.md',
      },
      {
        storagePath: 'docs/.attachments/p-grandchild/diagram.png',
        zipPath:
          'getting-started/installation/.attachments/p-grandchild/diagram.png',
      },
    ]);

    // Cycle safety: self/mutual parent references must terminate cleanly
    const cyclicPlan = buildHierarchicalExportPlan({
      pages: [
        {
          id: 'c1',
          spaceId: 'sp-1',
          parentPageId: 'c2',
          filePath: 'docs/a.md',
        },
        {
          id: 'c2',
          spaceId: 'sp-1',
          parentPageId: 'c1',
          filePath: 'docs/b.md',
        },
      ],
      spaces: [spacesInput[0]!],
      attachments: [],
      includeSpacePrefix: false,
    });
    assert.equal(cyclicPlan.length, 2);
  });

  it('F-29 regression: buildHierarchicalExportPlan prevents .. / backslash / leading-slash ZIP path traversal and bounds deep nesting', () => {
    const traversalPlan = buildHierarchicalExportPlan({
      pages: [
        {
          id: 'p-dotdot-stem',
          spaceId: 'sp-1',
          parentPageId: null,
          filePath: 'docs/...md',
        },
        {
          id: 'p-child-of-dotdot',
          spaceId: 'sp-1',
          parentPageId: 'p-dotdot-stem',
          filePath: 'docs/child.md',
        },
        {
          id: 'p-dotdot-leaf',
          spaceId: 'sp-1',
          parentPageId: null,
          filePath: 'docs/..',
        },
        {
          id: 'p-backslash',
          spaceId: 'sp-2',
          parentPageId: null,
          filePath: '..\\evil.md',
        },
        {
          id: 'p-special',
          spaceId: 'sp-2',
          parentPageId: null,
          filePath: 'eng/my page (v2) & notes.md',
        },
      ],
      spaces: [
        { id: 'sp-1', gitPath: '../outside' },
        { id: 'sp-2', gitPath: 'eng' },
      ],
      attachments: [
        {
          pageId: 'p-child-of-dotdot',
          filePath: 'docs/.attachments/p-child-of-dotdot/../../escape.png',
        },
        {
          pageId: null,
          filePath: '../../root-escape.txt',
        },
      ],
      includeSpacePrefix: true,
    });

    for (const entry of traversalPlan) {
      assert.ok(
        !entry.zipPath.startsWith('/'),
        `zipPath must not be absolute: ${entry.zipPath}`
      );
      assert.ok(
        !entry.zipPath.includes('\\'),
        `zipPath must not contain backslashes: ${entry.zipPath}`
      );
      const segments = entry.zipPath.split('/');
      assert.ok(
        segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..'),
        `zipPath must not contain traversal or empty segments: ${entry.zipPath}`
      );
    }

    // Deeply nested chain (>100 levels) must terminate cleanly without exceeding depth cap
    const deepPages = Array.from({ length: 105 }, (_, i) => ({
      id: `deep-${i}`,
      spaceId: 'sp-2',
      parentPageId: i === 0 ? null : `deep-${i - 1}`,
      filePath: `eng/level-${i}.md`,
    }));
    const deepPlan = buildHierarchicalExportPlan({
      pages: deepPages,
      spaces: [{ id: 'sp-2', gitPath: 'eng' }],
      attachments: [],
      includeSpacePrefix: false,
    });
    assert.equal(deepPlan.length, 105);
    assert.ok(
      deepPlan.every((e) =>
        e.zipPath
          .split('/')
          .every((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
      )
    );
  });

  // ─── Inline Email Invitations with Pending Page Access ───────────────────

  it('grants pending page permission on acceptInvite and acceptInviteById, enforces admin guard, handles conflicts, and skips deleted pages', async () => {
    const owner = await createTestUser('page-inv-owner');
    const member = await createTestUser('page-inv-member');
    const inviteeByToken = await createTestUser('page-inv-token');
    const inviteeById = await createTestUser('page-inv-byid');
    const inviteeDeletedPage = await createTestUser('page-inv-deleted');
    const inviteeRevoked = await createTestUser('page-inv-revoked');

    const ws = await createTestWorkspace('page-inv', owner.id);
    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: member.id,
      role: 'member',
    });

    const ownerCaller = makeCaller(owner);
    const memberCaller = makeCaller(member);

    const space = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Docs',
      slug: 'docs',
      visibility: 'open',
    });
    const page1 = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Roadmap',
      content: '# Roadmap',
    });
    const pageDeleted = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Temp Page',
      content: '# Temp',
    });

    // Non-admin member cannot call inviteToPage or listPageInvitations -> FORBIDDEN
    await assert.rejects(
      memberCaller.sharing.inviteToPage({
        workspaceId: ws.id,
        pageId: page1.id,
        email: inviteeByToken.email,
        level: 'viewer',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );
    await assert.rejects(
      memberCaller.sharing.listPageInvitations({
        workspaceId: ws.id,
        pageId: page1.id,
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Existing workspace member rejected with CONFLICT
    await assert.rejects(
      ownerCaller.sharing.inviteToPage({
        workspaceId: ws.id,
        pageId: page1.id,
        email: member.email,
        level: 'editor',
      }),
      (err: { code?: string }) => err.code === 'CONFLICT'
    );

    // Admin/owner creates page-scoped invite (always workspace role='member')
    const created = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: page1.id,
      email: inviteeByToken.email,
      level: 'viewer',
    });
    assert.equal(created.role, 'member');
    assert.equal(created.level, 'viewer');
    assert.equal(created.pageId, page1.id);
    assert.ok(created.token.length >= 20);

    // Duplicate invite without replaceExisting -> CONFLICT
    await assert.rejects(
      ownerCaller.sharing.inviteToPage({
        workspaceId: ws.id,
        pageId: page1.id,
        email: inviteeByToken.email.toUpperCase(),
        level: 'editor',
      }),
      (err: { code?: string }) => err.code === 'CONFLICT'
    );

    // replaceExisting: true supersedes with new level and token
    const replaced = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: page1.id,
      email: inviteeByToken.email,
      level: 'editor',
      replaceExisting: true,
    });
    assert.notEqual(replaced.id, created.id);
    assert.notEqual(replaced.token, created.token);
    assert.equal(replaced.level, 'editor');

    // listPageInvitations returns pending invite with decrypted token
    const pendingList = await ownerCaller.sharing.listPageInvitations({
      workspaceId: ws.id,
      pageId: page1.id,
    });
    assert.equal(pendingList.length, 1);
    assert.equal(pendingList[0]!.id, replaced.id);
    assert.equal(pendingList[0]!.level, 'editor');
    assert.equal(pendingList[0]!.token, replaced.token);

    // Accepting via acceptInvite grants workspace membership + page permission
    // and returns targetPagePath + targetPageTitle
    const accepted1 = await makeCaller(inviteeByToken).workspace.acceptInvite({
      token: replaced.token,
    });
    assert.equal(accepted1.workspaceId, ws.id);
    assert.equal(accepted1.role, 'member');
    assert.equal(accepted1.targetPageTitle, 'Roadmap');
    assert.equal(accepted1.targetPagePath, 'docs/roadmap');

    const [perm1] = await adminDb
      .select()
      .from(pagePermissions)
      .where(
        and(
          eq(pagePermissions.workspaceId, ws.id),
          eq(pagePermissions.pageId, page1.id),
          eq(pagePermissions.principalId, inviteeByToken.id)
        )
      );
    assert.ok(perm1, 'pagePermissions row should be created on acceptInvite');
    assert.equal(perm1.level, 'editor');

    // Accepting via acceptInviteById also grants page permission and returns targetPagePath
    const inv2 = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: page1.id,
      email: inviteeById.email,
      level: 'viewer',
    });
    const accepted2 = await makeCaller(inviteeById).workspace.acceptInviteById({
      invitationId: inv2.id,
    });
    assert.equal(accepted2.workspaceId, ws.id);
    assert.equal(accepted2.targetPageTitle, 'Roadmap');
    assert.equal(accepted2.targetPagePath, 'docs/roadmap');

    const [perm2] = await adminDb
      .select()
      .from(pagePermissions)
      .where(
        and(
          eq(pagePermissions.workspaceId, ws.id),
          eq(pagePermissions.pageId, page1.id),
          eq(pagePermissions.principalId, inviteeById.id)
        )
      );
    assert.ok(
      perm2,
      'pagePermissions row should be created on acceptInviteById'
    );
    assert.equal(perm2.level, 'viewer');

    // Deleted target page is skipped cleanly during acceptance and returns null target page fields
    const invDeleted = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: pageDeleted.id,
      email: inviteeDeletedPage.email,
      level: 'editor',
    });
    await ownerCaller.page.delete({
      workspaceId: ws.id,
      pageId: pageDeleted.id,
    });
    const acceptedDeleted = await makeCaller(
      inviteeDeletedPage
    ).workspace.acceptInvite({ token: invDeleted.token });
    assert.equal(acceptedDeleted.workspaceId, ws.id);
    assert.equal(acceptedDeleted.targetPagePath, null);
    assert.equal(acceptedDeleted.targetPageTitle, null);

    const permsForDeleted = await adminDb
      .select()
      .from(pagePermissions)
      .where(
        and(
          eq(pagePermissions.workspaceId, ws.id),
          eq(pagePermissions.pageId, pageDeleted.id),
          eq(pagePermissions.principalId, inviteeDeletedPage.id)
        )
      );
    assert.equal(
      permsForDeleted.length,
      0,
      'Deleted target page must not receive a pagePermissions row'
    );

    // Revoking pending page invite removes it from listPageInvitations and blocks acceptance
    const invRevoked = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: page1.id,
      email: inviteeRevoked.email,
      level: 'viewer',
    });
    await ownerCaller.workspace.revokeInvitation({
      workspaceId: ws.id,
      invitationId: invRevoked.id,
    });
    const afterRevoke = await ownerCaller.sharing.listPageInvitations({
      workspaceId: ws.id,
      pageId: page1.id,
    });
    assert.equal(
      afterRevoke.some((i) => i.id === invRevoked.id),
      false
    );
    await assert.rejects(
      makeCaller(inviteeRevoked).workspace.acceptInvite({
        token: invRevoked.token,
      }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );
  });

  it('previewInvite is read-only and returns accurate statuses without exposing invited email', async () => {
    const owner = await createTestUser('preview-inv-owner');
    const invitee = await createTestUser('preview-inv-target');
    const wrongAccount = await createTestUser('preview-inv-wrong');
    const unverifiedUser = await createTestUser('preview-inv-unverified');
    await adminDb
      .update(users)
      .set({ emailVerified: null })
      .where(eq(users.id, unverifiedUser.id));

    const ws = await createTestWorkspace('preview-inv', owner.id);
    const ownerCaller = makeCaller(owner);

    const space = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Engineering',
      slug: 'engineering',
      visibility: 'open',
    });
    const page = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Architecture Spec',
      content: '# Architecture Spec',
    });

    const pageInvite = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: page.id,
      email: invitee.email,
      level: 'editor',
    });

    // 1. Valid preview is read-only (does not mutate invitation or create membership)
    const validPreview = await makeCaller(invitee).workspace.previewInvite({
      token: pageInvite.token,
    });
    assert.equal(validPreview.status, 'valid');
    assert.equal(validPreview.workspaceName, ws.name);
    assert.equal(validPreview.workspaceSlug, ws.slug);
    assert.equal(validPreview.role, 'member');
    assert.equal(validPreview.targetPageTitle, 'Architecture Spec');
    assert.equal(validPreview.targetPagePath, 'engineering/architecture-spec');
    assert.equal(validPreview.targetPageLevel, 'editor');
    assert.equal(validPreview.signedInEmail, invitee.email);

    const [stillPending] = await adminDb
      .select()
      .from(workspaceInvitations)
      .where(eq(workspaceInvitations.id, pageInvite.id));
    assert.equal(
      stillPending?.acceptedAt,
      null,
      'previewInvite must not mutate acceptedAt'
    );

    // 2. Mismatched account sees email_mismatch and never receives the invited email
    const mismatchPreview = await makeCaller(
      wrongAccount
    ).workspace.previewInvite({
      token: pageInvite.token,
    });
    assert.equal(mismatchPreview.status, 'email_mismatch');
    assert.equal(mismatchPreview.signedInEmail, wrongAccount.email);
    assert.equal(
      JSON.stringify(mismatchPreview).includes(invitee.email),
      false,
      'previewInvite must not expose invited email to a mismatched account'
    );

    // 3. Unverified email account sees unverified_email
    const unverifiedInvite = await ownerCaller.sharing.inviteToPage({
      workspaceId: ws.id,
      pageId: page.id,
      email: unverifiedUser.email,
      level: 'viewer',
    });
    const unverifiedPreview = await makeCaller(
      unverifiedUser
    ).workspace.previewInvite({
      token: unverifiedInvite.token,
    });
    assert.equal(unverifiedPreview.status, 'unverified_email');
    assert.equal(unverifiedPreview.signedInEmail, unverifiedUser.email);

    // 4. Expired invitation sees expired
    await adminDb
      .update(workspaceInvitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(workspaceInvitations.id, unverifiedInvite.id));
    const expiredPreview = await makeCaller(
      unverifiedUser
    ).workspace.previewInvite({
      token: unverifiedInvite.token,
    });
    assert.equal(expiredPreview.status, 'expired');

    // 5. Already accepted invitation sees already_accepted
    await makeCaller(invitee).workspace.acceptInvite({
      token: pageInvite.token,
    });
    const acceptedPreview = await makeCaller(invitee).workspace.previewInvite({
      token: pageInvite.token,
    });
    assert.equal(acceptedPreview.status, 'already_accepted');

    // 6. Unknown token sees not_found
    const notFoundPreview = await makeCaller(invitee).workspace.previewInvite({
      token: 'nonexistent-token-value-1234567890',
    });
    assert.equal(notFoundPreview.status, 'not_found');
    assert.equal(notFoundPreview.workspaceName, null);
    assert.equal(notFoundPreview.targetPagePath, null);
    assert.equal(notFoundPreview.signedInEmail, invitee.email);
  });
});
