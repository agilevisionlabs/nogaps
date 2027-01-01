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
  users,
  spaces,
  spaceMembers,
  pages,
  pagePermissions,
  apiKeys,
  webhookEndpoints,
  webhookDeliveries,
  githubIntegrations,
  githubSyncRuns,
} from '../../packages/db/src/index';
import {
  workspaceRoleToLevel,
  resolveEffectiveLevel,
  canPerformAction,
  canManageSharing,
  canPublishPage,
} from '../../packages/permissions/src/index';
import {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  verifyApiKey,
} from '@/server/api-keys';
import {
  createWebhookEndpoint,
  listWebhookEndpoints,
  updateWebhookEndpoint,
  deleteWebhookEndpoint,
  rotateWebhookSecret,
  listWebhookDeliveries,
} from '@/server/webhooks/manage';
import {
  requirePageAccessById,
  requirePageAccessByIds,
  listAccessibleSpaces,
} from '@/server/access';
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

describe('R1 Permissions & PostgreSQL RLS Security Regression Suite', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdGitDirs: string[] = [];

  async function createTestUser(label: string, verified = true) {
    const email = `sec-${label}-${randomUUID().slice(0, 8)}@example.com`;
    const [u] = await adminDb
      .insert(users)
      .values({
        email,
        name: `Sec ${label}`,
        emailVerified: verified ? new Date() : null,
      })
      .returning();
    createdUserIds.push(u.id);
    return u;
  }

  async function createTestWorkspace(
    slugPrefix: string,
    ownerId: string,
    storageBackend: 'git' | 's3' = 'git'
  ) {
    const slug = `sec-${slugPrefix}-${randomUUID().slice(0, 8)}`;
    const gitRepoPath =
      storageBackend === 'git'
        ? path.resolve(process.env.GIT_REPOS_PATH!, slug)
        : null;
    if (gitRepoPath) createdGitDirs.push(gitRepoPath);

    const [ws] = await adminDb
      .insert(workspaces)
      .values({
        name: `Workspace ${slug}`,
        slug,
        storageBackend,
        gitRepoPath,
        s3Prefix: storageBackend === 's3' ? `workspaces/${slug}` : null,
      })
      .returning();
    createdWorkspaceIds.push(ws.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: ownerId,
      role: 'owner',
    });

    if (gitRepoPath) {
      const { createStorageBackend } =
        await import('../../packages/storage/src/index');
      await createStorageBackend({
        type: 'git',
        repoPath: gitRepoPath,
      }).initialize();
    }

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

  it('enforces @nogaps/permissions matrix invariants (R1)', () => {
    assert.equal(workspaceRoleToLevel('owner', 'open'), 'admin');
    assert.equal(workspaceRoleToLevel('owner', 'private'), 'admin');
    assert.equal(workspaceRoleToLevel('admin', 'open'), 'admin');
    assert.equal(workspaceRoleToLevel('admin', 'private'), 'admin');
    assert.equal(workspaceRoleToLevel('member', 'open'), 'editor');
    assert.equal(workspaceRoleToLevel('member', 'private'), null);
    assert.equal(workspaceRoleToLevel('guest', 'open'), null);
    assert.equal(workspaceRoleToLevel('guest', 'private'), null);

    assert.equal(
      resolveEffectiveLevel({
        workspaceRole: 'guest',
        spaceVisibility: 'open',
      }),
      null
    );
    assert.equal(
      resolveEffectiveLevel({
        workspaceRole: 'guest',
        spaceVisibility: 'private',
      }),
      null
    );
    assert.equal(
      resolveEffectiveLevel({
        workspaceRole: 'member',
        spaceVisibility: 'private',
      }),
      null
    );
    assert.equal(
      resolveEffectiveLevel({
        workspaceRole: 'guest',
        spaceVisibility: 'private',
        spaceRole: null,
        pageRole: 'viewer',
      }),
      'viewer'
    );
    assert.equal(
      resolveEffectiveLevel({
        workspaceRole: 'guest',
        spaceVisibility: 'private',
        spaceRole: 'editor',
      }),
      'editor'
    );

    assert.equal(canPerformAction(null, 'view_page'), false);
    assert.equal(canPerformAction(null, 'comment'), false);
    assert.equal(canPerformAction(null, 'edit_page'), false);
    assert.equal(canManageSharing('guest', 'editor'), false);
    assert.equal(canManageSharing('member', 'editor'), true);
    assert.equal(canPublishPage('member'), false);
    assert.equal(canPublishPage('guest'), false);
    assert.equal(canPublishPage('admin'), true);
  });

  it('C-1: enforces PostgreSQL RLS on nogaps_app pool and explicit workspaceId filters across all tenant tables', async () => {
    const ownerA = await createTestUser('owner-a');
    const ownerB = await createTestUser('owner-b');
    const wsA = await createTestWorkspace('c1-a', ownerA.id);
    const wsB = await createTestWorkspace('c1-b', ownerB.id);

    // Seed space in B
    const [spaceB] = await adminDb
      .insert(spaces)
      .values({
        workspaceId: wsB.id,
        name: 'Private B',
        slug: 'private-b',
        visibility: 'private',
        gitPath: 'private-b',
      })
      .returning();

    const memberB = await createTestUser('member-b');
    await adminDb.insert(workspaceMembers).values({
      workspaceId: wsB.id,
      userId: memberB.id,
      role: 'member',
    });
    await adminDb.insert(spaceMembers).values({
      workspaceId: wsB.id,
      spaceId: spaceB.id,
      userId: memberB.id,
      role: 'viewer',
    });

    // Seed API key, webhook, delivery, github integration + sync run, invitation in B
    const keyB = await createApiKey(adminDb, {
      workspaceId: wsB.id,
      userId: ownerB.id,
      name: 'B Key',
    });
    const whB = await createWebhookEndpoint(adminDb, {
      workspaceId: wsB.id,
      url: 'https://example.com/webhook-b',
      events: ['page.created'],
    });
    await adminDb.insert(webhookDeliveries).values({
      workspaceId: wsB.id,
      webhookEndpointId: whB.id,
      eventType: 'page.created',
      eventId: randomUUID(),
      payload: { test: true },
      responseStatus: 200,
    });
    const [ghB] = await adminDb
      .insert(githubIntegrations)
      .values({
        workspaceId: wsB.id,
        repoOwner: 'acme',
        repoName: 'docs',
        repoUrl: 'https://github.com/acme/docs',
        branch: 'main',
        encryptedToken: 'v1:placeholder',
        tokenLastFour: '1234',
        createdBy: ownerB.id,
      })
      .returning();
    await adminDb.insert(githubSyncRuns).values({
      integrationId: ghB.id,
      workspaceId: wsB.id,
      trigger: 'manual',
      status: 'success',
    });
    await adminDb.insert(workspaceInvitations).values({
      workspaceId: wsB.id,
      email: 'invitee@example.com',
      role: 'member',
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    // Under Workspace A's RLS context (nogaps_app), none of B's rows are visible or mutable
    await withWorkspace(wsA.id, async (db) => {
      assert.deepEqual(await db.select().from(apiKeys), []);
      assert.deepEqual(await db.select().from(webhookEndpoints), []);
      assert.deepEqual(await db.select().from(webhookDeliveries), []);
      assert.deepEqual(await db.select().from(spaceMembers), []);
      assert.deepEqual(await db.select().from(githubIntegrations), []);
      assert.deepEqual(await db.select().from(githubSyncRuns), []);
      assert.deepEqual(await db.select().from(workspaceInvitations), []);

      // Helper functions with workspaceId filter
      assert.deepEqual(await listApiKeys(db, wsA.id), []);
      assert.equal(await revokeApiKey(db, wsA.id, keyB.id), false);
      assert.deepEqual(await listWebhookEndpoints(db, wsA.id), []);
      assert.equal(
        await updateWebhookEndpoint(db, wsA.id, whB.id, { enabled: false }),
        false
      );
      assert.equal(await deleteWebhookEndpoint(db, wsA.id, whB.id), false);
      assert.equal(await rotateWebhookSecret(db, wsA.id, whB.id), null);
      assert.equal(await listWebhookDeliveries(db, wsA.id, whB.id), null);

      // WITH CHECK blocks inserting rows for Workspace B while scoped to Workspace A
      await assert.rejects(
        db.insert(apiKeys).values({
          workspaceId: wsB.id,
          userId: ownerB.id,
          name: 'Cross-tenant insert',
          keyPrefix: 'ngp_evil',
          keyHash: randomUUID(),
        })
      );
    });

    // Verify B's key & webhook were untouched
    const verifiedB = await verifyApiKey(keyB.raw);
    assert.ok(verifiedB);
    assert.equal(verifiedB.workspaceId, wsB.id);
    const bEndpoints = await listWebhookEndpoints(adminDb, wsB.id);
    assert.equal(bEndpoints.length, 1);
    assert.equal(bEndpoints[0].enabled, true);

    // Also verify nogaps_app without app.current_workspace_id returns 0 rows
    const rawAppPool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
    });
    try {
      const res = await rawAppPool.query(
        'SELECT count(*)::int AS cnt FROM api_keys'
      );
      assert.equal(res.rows[0].cnt, 0);
    } finally {
      await rawAppPool.end();
    }
  });

  it('M-7: composite FK ON DELETE SET NULL (<col>) sets parent_page_id=NULL on parent delete without breaking workspace_id NOT NULL', async () => {
    const owner = await createTestUser('m7-owner');
    const ws = await createTestWorkspace('m7', owner.id);
    const [space] = await adminDb
      .insert(spaces)
      .values({
        workspaceId: ws.id,
        name: 'Docs',
        slug: 'docs',
        visibility: 'open',
        gitPath: 'docs',
      })
      .returning();

    const [parent] = await adminDb
      .insert(pages)
      .values({
        workspaceId: ws.id,
        spaceId: space.id,
        filePath: 'docs/parent.md',
        title: 'Parent',
      })
      .returning();

    const [child] = await adminDb
      .insert(pages)
      .values({
        workspaceId: ws.id,
        spaceId: space.id,
        parentPageId: parent.id,
        filePath: 'docs/child.md',
        title: 'Child',
      })
      .returning();

    // Deleting parent page physically must set child.parentPageId = NULL while keeping workspaceId intact
    await adminDb.delete(pages).where(eq(pages.id, parent.id));

    const [reloadedChild] = await adminDb
      .select()
      .from(pages)
      .where(eq(pages.id, child.id));
    assert.ok(reloadedChild);
    assert.equal(reloadedChild.workspaceId, ws.id);
    assert.equal(reloadedChild.parentPageId, null);
  });

  it('H-4: recursive CTE cycle guard in access.ts & page.move rejects descendant cycles', async () => {
    const owner = await createTestUser('h4-owner');
    const guest = await createTestUser('h4-guest');
    const ws = await createTestWorkspace('h4', owner.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: guest.id,
      role: 'guest',
    });

    const caller = makeCaller(owner);
    const space = await caller.space.create({
      workspaceId: ws.id,
      name: 'Cycle Space',
      slug: 'cycle-space',
      visibility: 'private',
    });

    const pA = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Page A',
      content: 'A',
    });
    const pB = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      parentPageId: pA.id,
      title: 'Page B',
      content: 'B',
    });

    // Moving A under its descendant B must fail with BAD_REQUEST
    await assert.rejects(
      caller.page.move({
        workspaceId: ws.id,
        pageId: pA.id,
        parentPageId: pB.id,
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );

    // Even if cyclic rows exist directly in DB, access.ts recursive CTEs terminate cleanly
    await adminDb.insert(pagePermissions).values({
      workspaceId: ws.id,
      pageId: pA.id,
      principalId: guest.id,
      principalType: 'user',
      level: 'viewer',
    });

    await adminDb
      .update(pages)
      .set({ parentPageId: pB.id })
      .where(eq(pages.id, pA.id));

    const authResult = await requirePageAccessById({
      workspaceId: ws.id,
      userId: guest.id,
      userRole: 'guest',
      pageId: pB.id,
      action: 'view_page',
    });
    assert.equal(authResult.effectiveLevel, 'viewer');

    const accessibleSpaces = await withWorkspace(ws.id, (db) =>
      listAccessibleSpaces(db, {
        workspaceId: ws.id,
        userId: guest.id,
        userRole: 'guest',
      })
    );
    assert.equal(accessibleSpaces.length, 1);

    // Break cycle before cleanup
    await adminDb
      .update(pages)
      .set({ parentPageId: null })
      .where(eq(pages.id, pA.id));
  });

  it('H-6: workspace.removeMember revokes API keys and deletes space/page grants so re-invite as guest does not resurrect privileges', async () => {
    const owner = await createTestUser('h6-owner');
    const targetAdmin = await createTestUser('h6-admin');
    const ws = await createTestWorkspace('h6', owner.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: targetAdmin.id,
      role: 'admin',
    });

    const callerOwner = makeCaller(owner);
    const callerAdmin = makeCaller(targetAdmin);

    const space = await callerOwner.space.create({
      workspaceId: ws.id,
      name: 'Restricted',
      slug: 'restricted',
      visibility: 'private',
    });
    const page = await callerOwner.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Secret Note',
      content: 'secret',
    });

    // Admin creates an API key and receives explicit space/page grants
    const createdKey = await callerAdmin.apiKeys.create({
      workspaceId: ws.id,
      name: 'Admin Key',
    });
    await adminDb.insert(spaceMembers).values({
      workspaceId: ws.id,
      spaceId: space.id,
      userId: targetAdmin.id,
      role: 'editor',
    });
    await adminDb.insert(pagePermissions).values({
      workspaceId: ws.id,
      pageId: page.id,
      principalId: targetAdmin.id,
      principalType: 'user',
      level: 'editor',
    });

    // Remove admin
    await callerOwner.workspace.removeMember({
      workspaceId: ws.id,
      userId: targetAdmin.id,
    });

    // Old API key must be revoked immediately
    assert.equal(await verifyApiKey(createdKey.raw), null);

    // Re-invite as guest and accept
    const inv = await callerOwner.workspace.invite({
      workspaceId: ws.id,
      email: targetAdmin.email,
      role: 'guest',
    });
    await makeCaller(targetAdmin).workspace.acceptInvite({ token: inv.token });

    // Old API key must remain revoked even after re-joining
    assert.equal(await verifyApiKey(createdKey.raw), null);

    // Old space/page grants must be gone
    await assert.rejects(
      requirePageAccessById({
        workspaceId: ws.id,
        userId: targetAdmin.id,
        userRole: 'guest',
        pageId: page.id,
        action: 'view_page',
      }),
      (err: { code?: string }) => err.code === 'NOT_FOUND'
    );
  });

  it('H-7: filePath deduplication checks active AND soft-deleted pages before storage writes', async () => {
    const owner = await createTestUser('h7-owner');
    const ws = await createTestWorkspace('h7', owner.id);
    const caller = makeCaller(owner);

    const space = await caller.space.create({
      workspaceId: ws.id,
      name: 'Dedup Space',
      slug: 'dedup-space',
      visibility: 'open',
    });

    const p1 = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Duplicate Target',
      content: 'original content',
    });
    assert.equal(p1.filePath, 'dedup-space/duplicate-target.md');

    // Soft-delete p1
    await caller.page.delete({ workspaceId: ws.id, pageId: p1.id });

    // Creating another page with the same title must deduplicate to -2.md instead of colliding/overwriting
    const p2 = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Duplicate Target',
      content: 'new content',
    });
    assert.equal(p2.filePath, 'dedup-space/duplicate-target-2.md');

    const { createWorkspaceStorageBackend } =
      await import('@/server/storage-backend');
    const backend = createWorkspaceStorageBackend(ws);
    const raw1 = (await backend.readFile(p1.filePath)).toString('utf-8');
    assert.match(raw1, /original content/);
  });

  it('M-1, L-5, L-6, L-10: invitation consent, admin-only space.create, non-member validation, uniform NOT_FOUND, ILIKE escaping, and batch auth', async () => {
    const owner = await createTestUser('m1-owner');
    const member = await createTestUser('m1-member');
    const invitee = await createTestUser('m1-invitee');
    const outsider = await createTestUser('m1-outsider');
    const ws = await createTestWorkspace('m1', owner.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: member.id,
      role: 'member',
    });

    const ownerCaller = makeCaller(owner);
    const memberCaller = makeCaller(member);
    const inviteeCaller = makeCaller(invitee);
    const outsiderCaller = makeCaller(outsider);

    // M-1: workspace.invite creates pending invitation without adding membership
    const inv = await ownerCaller.workspace.invite({
      workspaceId: ws.id,
      email: invitee.email.toUpperCase(),
      role: 'member',
    });
    assert.equal(inv.email, invitee.email.toLowerCase());

    const preAcceptMember = await adminDb.query.workspaceMembers.findFirst({
      where: and(
        eq(workspaceMembers.workspaceId, ws.id),
        eq(workspaceMembers.userId, invitee.id)
      ),
    });
    assert.equal(preAcceptMember, undefined);

    // Wrong user cannot accept
    await assert.rejects(
      outsiderCaller.workspace.acceptInvite({ token: inv.token }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    // Matching user accepts
    const accepted = await inviteeCaller.workspace.acceptInvite({
      token: inv.token,
    });
    assert.equal(accepted.workspaceId, ws.id);

    // M-1: space.create requires admin (member gets FORBIDDEN)
    await assert.rejects(
      memberCaller.space.create({
        workspaceId: ws.id,
        name: 'Member Attempt',
        slug: 'member-attempt',
      }),
      (err: { code?: string }) => err.code === 'FORBIDDEN'
    );

    const space = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Valid Space',
      slug: 'valid-space',
      visibility: 'private',
    });

    // M-1: space.addMember rejects non-workspace member
    await assert.rejects(
      ownerCaller.space.addMember({
        workspaceId: ws.id,
        spaceId: space.id,
        userId: outsider.id,
        role: 'viewer',
      }),
      (err: { code?: string }) => err.code === 'BAD_REQUEST'
    );

    // L-5: uniform NOT_FOUND for existing non-member workspace UUID vs random UUID
    let errExisting: { code?: string; message?: string } | null = null;
    let errRandom: { code?: string; message?: string } | null = null;
    try {
      await outsiderCaller.space.list({ workspaceId: ws.id });
    } catch (e) {
      errExisting = e as { code?: string; message?: string };
    }
    try {
      await outsiderCaller.space.list({ workspaceId: randomUUID() });
    } catch (e) {
      errRandom = e as { code?: string; message?: string };
    }
    assert.equal(errExisting?.code, 'NOT_FOUND');
    assert.equal(errRandom?.code, 'NOT_FOUND');
    assert.equal(errExisting?.message, errRandom?.message);

    // L-6: ILIKE wildcard escaping in searchByTitle
    const pLiteral = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: '100% Coverage_Report',
      content: 'body',
    });
    await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Normal Page Title',
      content: 'body',
    });
    const pctHits = await ownerCaller.page.searchByTitle({
      workspaceId: ws.id,
      query: '%',
    });
    assert.equal(pctHits.length, 1);
    assert.equal(pctHits[0].id, pLiteral.id);

    const underscoreHits = await ownerCaller.page.searchByTitle({
      workspaceId: ws.id,
      query: '_',
    });
    assert.equal(underscoreHits.length, 1);
    assert.equal(underscoreHits[0].id, pLiteral.id);

    // L-10: requirePageAccessByIds checks 50 pages in one batch
    const batchPages = await adminDb
      .insert(pages)
      .values(
        Array.from({ length: 50 }, (_, idx) => ({
          workspaceId: ws.id,
          spaceId: space.id,
          filePath: `valid-space/batch-page-${idx}.md`,
          title: `Batch Page ${idx}`,
        }))
      )
      .returning({ id: pages.id });
    await ownerCaller.space.addMember({
      workspaceId: ws.id,
      spaceId: space.id,
      userId: member.id,
      role: 'viewer',
    });
    const authorized = await requirePageAccessByIds({
      workspaceId: ws.id,
      userId: member.id,
      userRole: 'member',
      pageIds: batchPages.map((p) => p.id),
      action: 'view_page',
    });
    assert.equal(authorized.length, 50);
  });

  it('space.list returns active pageCount and page.delete reparents direct children atomically', async () => {
    const owner = await createTestUser('destructive-guard-owner');
    const ws = await createTestWorkspace('destructive-guard', owner.id);
    const caller = makeCaller(owner);

    const engSpace = await caller.space.create({
      workspaceId: ws.id,
      name: 'Engineering',
      slug: 'engineering',
      visibility: 'open',
    });
    const emptySpace = await caller.space.create({
      workspaceId: ws.id,
      name: 'Empty Space',
      slug: 'empty-space',
      visibility: 'open',
    });

    // Build a 3-level tree: root -> mid -> leaf, plus root -> sibling
    const rootPage = await caller.page.create({
      workspaceId: ws.id,
      spaceId: engSpace.id,
      title: 'Root Guide',
      content: 'root',
    });
    const midPage = await caller.page.create({
      workspaceId: ws.id,
      spaceId: engSpace.id,
      parentPageId: rootPage.id,
      title: 'Mid Section',
      content: 'mid',
    });
    const leafPage = await caller.page.create({
      workspaceId: ws.id,
      spaceId: engSpace.id,
      parentPageId: midPage.id,
      title: 'Leaf Doc',
      content: 'leaf',
    });
    const siblingPage = await caller.page.create({
      workspaceId: ws.id,
      spaceId: engSpace.id,
      parentPageId: rootPage.id,
      title: 'Sibling Doc',
      content: 'sibling',
    });

    // Verify space.list reports exact active pageCount per space
    const spacesBefore = await caller.space.list({ workspaceId: ws.id });
    const engBefore = spacesBefore.find((s) => s.id === engSpace.id);
    const emptyBefore = spacesBefore.find((s) => s.id === emptySpace.id);
    assert.equal(engBefore?.pageCount, 4);
    assert.equal(emptyBefore?.pageCount, 0);

    // Delete mid-level parent: leafPage should be reparented to rootPage
    await caller.page.delete({ workspaceId: ws.id, pageId: midPage.id });

    const listAfterMidDelete = await caller.page.list({
      workspaceId: ws.id,
      spaceId: engSpace.id,
    });
    assert.equal(listAfterMidDelete.length, 3);
    const leafAfterMid = listAfterMidDelete.find((p) => p.id === leafPage.id);
    assert.equal(leafAfterMid?.parentPageId, rootPage.id);

    // Active pageCount should exclude soft-deleted midPage
    const spacesAfterMid = await caller.space.list({ workspaceId: ws.id });
    assert.equal(
      spacesAfterMid.find((s) => s.id === engSpace.id)?.pageCount,
      3
    );

    // Delete root parent: both leafPage and siblingPage should move up to root (parentPageId === null)
    await caller.page.delete({ workspaceId: ws.id, pageId: rootPage.id });

    const listAfterRootDelete = await caller.page.list({
      workspaceId: ws.id,
      spaceId: engSpace.id,
    });
    assert.equal(listAfterRootDelete.length, 2);
    assert.equal(
      listAfterRootDelete.find((p) => p.id === leafPage.id)?.parentPageId,
      null
    );
    assert.equal(
      listAfterRootDelete.find((p) => p.id === siblingPage.id)?.parentPageId,
      null
    );

    const spacesAfterRoot = await caller.space.list({ workspaceId: ws.id });
    assert.equal(
      spacesAfterRoot.find((s) => s.id === engSpace.id)?.pageCount,
      2
    );
  });
});
