import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';

import {
  adminDb,
  workspaces,
  workspaceMembers,
  users,
  pages,
  attachments,
  webhookEndpoints,
} from '../../packages/db/src/index';
import { createCallerFactory } from '@/server/trpc';
import { appRouter } from '@/server/routers/_app';
import { createApiKey } from '@/server/api-keys';
import { createWorkspaceStorageBackend } from '@/server/storage-backend';
import { getClientIp } from '@/server/rate-limit';
import { requireApiAuth } from '@/server/api-auth';
import { verifyMcpBearerToken } from '@/server/mcp/auth';

import * as v1Spaces from '../../apps/web/app/api/v1/spaces/route';
import * as v1Pages from '../../apps/web/app/api/v1/pages/route';
import * as v1PageId from '../../apps/web/app/api/v1/pages/[id]/route';
import * as v1Comments from '../../apps/web/app/api/v1/comments/route';
import * as v1Search from '../../apps/web/app/api/v1/search/route';
import * as v1ApiKeys from '../../apps/web/app/api/v1/api-keys/route';
import * as v1ApiKeysRevoke from '../../apps/web/app/api/v1/api-keys/[id]/revoke/route';
import * as v1Webhooks from '../../apps/web/app/api/v1/webhooks/route';
import * as v1WebhooksId from '../../apps/web/app/api/v1/webhooks/[id]/route';
import * as v1WebhooksDeliveries from '../../apps/web/app/api/v1/webhooks/[id]/deliveries/route';
import * as v1WebhooksRotate from '../../apps/web/app/api/v1/webhooks/[id]/rotate-secret/route';
import * as v1WebhooksTest from '../../apps/web/app/api/v1/webhooks/[id]/test/route';
import { POST as mcpPost } from '../../apps/web/app/api/mcp/route';

const createCaller = createCallerFactory(appRouter);

function makeCaller(
  user: { id: string; email: string; name?: string | null },
  req: Request | null = null
) {
  return createCaller({
    session: {
      user: { id: user.id, email: user.email, name: user.name ?? 'Test User' },
      expires: new Date(Date.now() + 3600_000).toISOString(),
    } as never,
    user: {
      id: user.id,
      email: user.email,
      name: user.name ?? 'Test User',
    } as never,
    req,
  });
}

function makeNextReq(
  url: string,
  opts: {
    method?: string;
    token?: string;
    headers?: Record<string, string> | Array<[string, string]>;
    body?: string;
  } = {}
) {
  const headers = new Headers(opts.headers);
  if (opts.token) {
    headers.set('authorization', `Bearer ${opts.token}`);
  }
  if (opts.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  return new NextRequest(url, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body,
  });
}

async function callMcp(
  token: string,
  method: string,
  params: Record<string, unknown>,
  ip = '198.51.100.1'
) {
  const req = new Request('http://127.0.0.1:4005/api/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'x-forwarded-for': ip,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const res = await mcpPost(req);
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    const dataLine = text.split('\n').find((l) => l.startsWith('data: '));
    if (dataLine) json = JSON.parse(dataLine.slice(6));
  } else {
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
  }
  return { status: res.status, json };
}

describe('Shard 2: Access Isolation, Cross-Space Move, Rate Limit, MCP ReDoS & REST/tRPC Validation', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdGitDirs: string[] = [];

  async function createTestUser(label: string) {
    const email = `s2-${label}-${randomUUID().slice(0, 8)}@example.com`;
    const [u] = await adminDb
      .insert(users)
      .values({ email, name: `S2 ${label}`, emailVerified: new Date() })
      .returning();
    createdUserIds.push(u.id);
    return u;
  }

  async function createTestWorkspace(
    slugPrefix: string,
    ownerId: string,
    storageBackend: 'git' | 's3' = 'git'
  ) {
    const slug = `s2-${slugPrefix}-${randomUUID().slice(0, 8)}`;
    const gitRepoPath =
      storageBackend === 'git'
        ? path.resolve(process.env.GIT_REPOS_PATH!, slug)
        : null;
    if (gitRepoPath) createdGitDirs.push(gitRepoPath);

    const [ws] = await adminDb
      .insert(workspaces)
      .values({
        name: `WS ${slug}`,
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

    await createWorkspaceStorageBackend(ws).initialize();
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

  it('isolates guest with page editor grant and non-member member across tRPC, REST v1, and MCP', async () => {
    const owner = await createTestUser('iso-owner');
    const member = await createTestUser('iso-member');
    const guest = await createTestUser('iso-guest');
    const ws = await createTestWorkspace('iso', owner.id, 'git');

    await adminDb.insert(workspaceMembers).values([
      { workspaceId: ws.id, userId: member.id, role: 'member' },
      { workspaceId: ws.id, userId: guest.id, role: 'guest' },
    ]);

    const ownerCaller = makeCaller(owner);
    const memberCaller = makeCaller(member);
    const guestCaller = makeCaller(guest);

    const memberKey = await createApiKey(adminDb, {
      workspaceId: ws.id,
      userId: member.id,
      name: 'member',
    });
    const guestKey = await createApiKey(adminDb, {
      workspaceId: ws.id,
      userId: guest.id,
      name: 'guest',
    });

    const openSpace = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Open',
      slug: 'open',
      visibility: 'open',
    });
    const privateSpace = await ownerCaller.space.create({
      workspaceId: ws.id,
      name: 'Private',
      slug: 'private',
      visibility: 'private',
    });

    const sharedPage = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: privateSpace.id,
      title: 'Shared Page',
      content: 'shared keyword alpha',
    });
    const siblingPage = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: privateSpace.id,
      title: 'Sibling Secret',
      content: 'secret keyword zebrasibling',
    });
    const openPage = await ownerCaller.page.create({
      workspaceId: ws.id,
      spaceId: openSpace.id,
      title: 'Open Page',
      content: 'open keyword mangoopen',
    });

    await ownerCaller.sharing.addPagePermission({
      workspaceId: ws.id,
      pageId: sharedPage.id,
      userId: guest.id,
      level: 'editor',
    });

    // Guest with page editor grant cannot call sharing.* or space.* mutations
    await assert.rejects(
      guestCaller.sharing.createLink({
        workspaceId: ws.id,
        pageId: sharedPage.id,
        mode: 'link',
        scope: 'page',
      }),
      (e: { code?: string }) => e.code === 'FORBIDDEN'
    );
    await assert.rejects(
      guestCaller.sharing.listLinks({
        workspaceId: ws.id,
        pageId: sharedPage.id,
      }),
      (e: { code?: string }) => e.code === 'FORBIDDEN'
    );
    await assert.rejects(
      guestCaller.space.update({
        workspaceId: ws.id,
        spaceId: privateSpace.id,
        name: 'X',
      }),
      (e: { code?: string }) => e.code === 'FORBIDDEN'
    );

    // Guest cannot see sibling page or open space
    await assert.rejects(
      guestCaller.page.get({ workspaceId: ws.id, pageId: siblingPage.id }),
      (e: { code?: string }) => e.code === 'NOT_FOUND'
    );
    await assert.rejects(
      guestCaller.page.get({ workspaceId: ws.id, pageId: openPage.id }),
      (e: { code?: string }) => e.code === 'NOT_FOUND'
    );

    // Non-member member blocked across tRPC, REST v1, MCP for private space
    assert.deepEqual(
      await memberCaller.search.query({
        workspaceId: ws.id,
        query: 'zebrasibling',
      }),
      []
    );
    assert.deepEqual(
      await memberCaller.page.searchByTitle({
        workspaceId: ws.id,
        query: 'Sibling',
      }),
      []
    );
    await assert.rejects(
      memberCaller.page.getFilePathById({
        workspaceId: ws.id,
        pageId: siblingPage.id,
      }),
      (e: { code?: string }) => e.code === 'NOT_FOUND'
    );
    await assert.rejects(
      memberCaller.page.reorder({
        workspaceId: ws.id,
        pageIds: [openPage.id, siblingPage.id],
      }),
      (e: { code?: string }) => e.code === 'NOT_FOUND'
    );
    await assert.rejects(
      memberCaller.comment.list({ workspaceId: ws.id, pageId: siblingPage.id }),
      (e: { code?: string }) => e.code === 'NOT_FOUND'
    );

    const restSearch = await v1Search.GET(
      makeNextReq('http://127.0.0.1/api/v1/search?q=zebrasibling', {
        token: memberKey.raw,
      })
    );
    assert.equal(restSearch.status, 200);
    assert.deepEqual(await restSearch.json(), []);

    const restComments = await v1Comments.GET(
      makeNextReq(`http://127.0.0.1/api/v1/comments?pageId=${siblingPage.id}`, {
        token: memberKey.raw,
      })
    );
    assert.equal(restComments.status, 404);

    const mcpSpaces = await callMcp(memberKey.raw, 'tools/call', {
      name: 'list_spaces',
      arguments: {},
    });
    const spaceRows = JSON.parse(
      (mcpSpaces.json as { result: { content: Array<{ text: string }> } })
        .result.content[0]!.text
    ) as Array<{ id: string }>;
    assert.deepEqual(
      spaceRows.map((s) => s.id),
      [openSpace.id]
    );

    const mcpGuestSib = await callMcp(guestKey.raw, 'tools/call', {
      name: 'page_grep',
      arguments: { id: siblingPage.id, pattern: 'zebrasibling' },
    });
    assert.equal(
      (mcpGuestSib.json as { result?: { isError?: boolean } }).result?.isError,
      true
    );
  });

  it('page.move cross-space cascades grandchildren & .attachments and deduplicates soft-deleted H-7 targets (Git & S3)', async () => {
    const owner = await createTestUser('move-owner');

    for (const backendType of ['git', 's3'] as const) {
      const ws = await createTestWorkspace(
        `mv-${backendType}`,
        owner.id,
        backendType
      );
      const caller = makeCaller(owner);
      const src = await caller.space.create({
        workspaceId: ws.id,
        name: 'Src',
        slug: 'src',
      });
      const dst = await caller.space.create({
        workspaceId: ws.id,
        name: 'Dst',
        slug: 'dst',
      });
      const backend = createWorkspaceStorageBackend(ws);

      const deletedDst = await caller.page.create({
        workspaceId: ws.id,
        spaceId: dst.id,
        title: 'Collision',
        content: 'PRESERVE_DELETED',
      });
      await caller.page.delete({ workspaceId: ws.id, pageId: deletedDst.id });

      const rootP = await caller.page.create({
        workspaceId: ws.id,
        spaceId: src.id,
        title: 'Collision',
        content: 'root',
      });
      const childP = await caller.page.create({
        workspaceId: ws.id,
        spaceId: src.id,
        parentPageId: rootP.id,
        title: 'Child',
        content: 'child',
      });
      const grandP = await caller.page.create({
        workspaceId: ws.id,
        spaceId: src.id,
        parentPageId: childP.id,
        title: 'Grandchild',
        content: 'grand',
      });

      for (const p of [rootP, childP, grandP]) {
        const attPath = `${path.posix.dirname(p.filePath)}/.attachments/${p.id}/img.png`;
        await backend.writeFile(attPath, Buffer.from(`data-${p.id}`), {
          authorId: owner.id,
          authorName: 'Owner',
          authorEmail: owner.email,
          message: 'att',
        });
        await adminDb.insert(attachments).values({
          id: randomUUID(),
          workspaceId: ws.id,
          pageId: p.id,
          filePath: attPath,
          filename: 'img.png',
          mimeType: 'image/png',
          sizeBytes: BigInt(10),
          uploadedBy: owner.id,
        });
      }

      const moved = await caller.page.move({
        workspaceId: ws.id,
        pageId: rootP.id,
        spaceId: dst.id,
        parentPageId: null,
      });

      assert.equal(moved.filePath, 'dst/collision-2.md');
      assert.match(
        (await backend.readFile('dst/collision.md')).toString('utf-8'),
        /PRESERVE_DELETED/
      );

      for (const p of [rootP, childP, grandP]) {
        const [dbP] = await adminDb
          .select()
          .from(pages)
          .where(eq(pages.id, p.id));
        assert.equal(dbP.spaceId, dst.id);
        assert.ok(dbP.filePath.startsWith('dst/'));
        const [att] = await adminDb
          .select()
          .from(attachments)
          .where(eq(attachments.pageId, p.id));
        assert.equal(att.filePath, `dst/.attachments/${p.id}/img.png`);
        assert.equal(await backend.fileExists(att.filePath), true);
        assert.equal(
          await backend.fileExists(`src/.attachments/${p.id}/img.png`),
          false
        );
      }
    }
  });

  it('H-2: enforces rightmost X-Forwarded-For, pre-scrypt password lockout, and allows 25+ valid API calls', async () => {
    const owner = await createTestUser('rl-owner');
    const ws = await createTestWorkspace('rl', owner.id, 'git');
    const caller = makeCaller(owner);
    const space = await caller.space.create({
      workspaceId: ws.id,
      name: 'RL',
      slug: 'rl',
    });
    const page = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Locked',
      content: 'secret',
    });
    const link = await caller.sharing.createLink({
      workspaceId: ws.id,
      pageId: page.id,
      mode: 'link',
      scope: 'page',
      password: 'correct-horse-battery',
    });

    const multiHeaders = new Headers();
    multiHeaders.append('x-forwarded-for', '1.1.1.1');
    multiHeaders.append('x-forwarded-for', '2.2.2.2, 198.51.100.77');
    assert.equal(
      getClientIp(
        new Request('http://127.0.0.1/test', { headers: multiHeaders })
      ),
      '198.51.100.77'
    );

    const attackerIp = `203.0.113.${Math.floor(Math.random() * 150) + 20}`;
    for (let i = 0; i < 10; i++) {
      const c = makeCaller(
        owner,
        new Request('http://127.0.0.1/trpc', {
          headers: { 'x-forwarded-for': `10.0.0.${i + 1}, ${attackerIp}` },
        })
      );
      await assert.rejects(
        c.sharing.unlockPublicPage({
          token: link.token,
          password: 'wrong-password-123',
        }),
        (e: { code?: string }) => e.code === 'UNAUTHORIZED'
      );
    }
    const lockedCaller = makeCaller(
      owner,
      new Request('http://127.0.0.1/trpc', {
        headers: { 'x-forwarded-for': `10.0.0.99, ${attackerIp}` },
      })
    );
    await assert.rejects(
      lockedCaller.sharing.unlockPublicPage({
        token: link.token,
        password: 'correct-horse-battery',
      }),
      (e: { code?: string }) => e.code === 'TOO_MANY_REQUESTS'
    );

    const ownerKey = await createApiKey(adminDb, {
      workspaceId: ws.id,
      userId: owner.id,
      name: 'rl',
    });
    const validIp = `198.51.100.${Math.floor(Math.random() * 100) + 20}`;
    for (let i = 0; i < 25; i++) {
      const r = await requireApiAuth(
        makeNextReq('http://127.0.0.1/api/v1/spaces', {
          token: ownerKey.raw,
          headers: { 'x-forwarded-for': validIp },
        })
      );
      assert.equal(r instanceof Response, false);
      const m = await verifyMcpBearerToken(
        new Request('http://127.0.0.1/api/mcp', {
          headers: { 'x-forwarded-for': validIp },
        }),
        ownerKey.raw
      );
      assert.ok(m);
    }
  });

  it('H-5: MCP page_grep handles ReDoS patterns in linear time and rejects invalid regexes cleanly', async () => {
    const owner = await createTestUser('redos-owner');
    const ws = await createTestWorkspace('redos', owner.id, 'git');
    const caller = makeCaller(owner);
    const space = await caller.space.create({
      workspaceId: ws.id,
      name: 'R',
      slug: 'r',
    });
    const page = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'ReDoS',
      content: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa1\nSecretLineValue!',
    });
    const key = await createApiKey(adminDb, {
      workspaceId: ws.id,
      userId: owner.id,
      name: 'r',
    });

    await callMcp(key.raw, 'tools/call', {
      name: 'page_grep',
      arguments: { id: page.id, pattern: 'SecretLineValue', regex: false },
    });

    for (const pat of ['^(a+)+$', '^([a-zA-Z]+)*$']) {
      const t0 = performance.now();
      const res = await callMcp(key.raw, 'tools/call', {
        name: 'page_grep',
        arguments: { id: page.id, pattern: pat, regex: true },
      });
      const dt = performance.now() - t0;
      assert.ok(dt < 100, `Pattern ${pat} took ${dt.toFixed(1)}ms`);
      const parsed = JSON.parse(
        (res.json as { result: { content: Array<{ text: string }> } }).result
          .content[0]!.text
      ) as { matchCount: number };
      assert.equal(parsed.matchCount, 0);
    }

    const flagRes = await callMcp(key.raw, 'tools/call', {
      name: 'page_grep',
      arguments: {
        id: page.id,
        pattern: '(?i)secretlinevalue',
        regex: true,
        ignoreCase: false,
      },
    });
    const flagParsed = JSON.parse(
      (flagRes.json as { result: { content: Array<{ text: string }> } }).result
        .content[0]!.text
    ) as { matchCount: number };
    assert.equal(flagParsed.matchCount, 1);

    for (const badPat of ['[unclosed', '(a)\\1']) {
      const badRes = await callMcp(key.raw, 'tools/call', {
        name: 'page_grep',
        arguments: { id: page.id, pattern: badPat, regex: true },
      });
      assert.equal(
        (badRes.json as { result?: { isError?: boolean } }).result?.isError,
        true
      );
    }
  });

  it('L-4: REST v1 rejects invalid UUIDs, malformed JSON, clamps deliveries limit, and rejects >2M-char content', async () => {
    const owner = await createTestUser('l4-owner');
    const ws = await createTestWorkspace('l4', owner.id, 'git');
    const caller = makeCaller(owner);
    const space = await caller.space.create({
      workspaceId: ws.id,
      name: 'L4',
      slug: 'l4',
    });
    const page = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'L4',
      content: 'ok',
    });
    const key = await createApiKey(adminDb, {
      workspaceId: ws.id,
      userId: owner.id,
      name: 'l4',
    });
    const [wh] = await adminDb
      .insert(webhookEndpoints)
      .values({
        workspaceId: ws.id,
        url: 'https://example.com/l4',
        signingSecret: 'v1:placeholder',
        events: ['page.created'],
      })
      .returning();

    const badId = 'not-a-uuid';
    assert.equal(
      (
        await v1ApiKeysRevoke.POST(
          makeNextReq('http://127.0.0.1/api/v1/api-keys/bad/revoke', {
            method: 'POST',
            token: key.raw,
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1WebhooksId.GET(
          makeNextReq('http://127.0.0.1/api/v1/webhooks/bad', {
            token: key.raw,
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1WebhooksId.PATCH(
          makeNextReq('http://127.0.0.1/api/v1/webhooks/bad', {
            method: 'PATCH',
            token: key.raw,
            body: '{}',
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1WebhooksId.DELETE(
          makeNextReq('http://127.0.0.1/api/v1/webhooks/bad', {
            method: 'DELETE',
            token: key.raw,
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1WebhooksDeliveries.GET(
          makeNextReq('http://127.0.0.1/api/v1/webhooks/bad/deliveries', {
            token: key.raw,
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1WebhooksRotate.POST(
          makeNextReq('http://127.0.0.1/api/v1/webhooks/bad/rotate-secret', {
            method: 'POST',
            token: key.raw,
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1WebhooksTest.POST(
          makeNextReq('http://127.0.0.1/api/v1/webhooks/bad/test', {
            method: 'POST',
            token: key.raw,
          }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1PageId.GET(
          makeNextReq('http://127.0.0.1/api/v1/pages/bad', { token: key.raw }),
          { params: Promise.resolve({ id: badId }) }
        )
      ).status,
      400
    );

    for (const r of [
      await v1Spaces.POST(
        makeNextReq('http://127.0.0.1/api/v1/spaces', {
          method: 'POST',
          token: key.raw,
          body: '{bad',
        })
      ),
      await v1Pages.POST(
        makeNextReq('http://127.0.0.1/api/v1/pages', {
          method: 'POST',
          token: key.raw,
          body: '{bad',
        })
      ),
      await v1Comments.POST(
        makeNextReq('http://127.0.0.1/api/v1/comments', {
          method: 'POST',
          token: key.raw,
          body: '{bad',
        })
      ),
      await v1ApiKeys.POST(
        makeNextReq('http://127.0.0.1/api/v1/api-keys', {
          method: 'POST',
          token: key.raw,
          body: '{bad',
        })
      ),
      await v1Webhooks.POST(
        makeNextReq('http://127.0.0.1/api/v1/webhooks', {
          method: 'POST',
          token: key.raw,
          body: '{bad',
        })
      ),
    ]) {
      assert.equal(r.status, 400);
    }

    for (const lim of ['NaN', '-5', '99999']) {
      const rDel = await v1WebhooksDeliveries.GET(
        makeNextReq(
          `http://127.0.0.1/api/v1/webhooks/${wh.id}/deliveries?limit=${lim}`,
          { token: key.raw }
        ),
        { params: Promise.resolve({ id: wh.id }) }
      );
      assert.equal(rDel.status, 200);
    }

    const huge = 'a'.repeat(2_000_001);
    assert.equal(
      (
        await v1Pages.POST(
          makeNextReq('http://127.0.0.1/api/v1/pages', {
            method: 'POST',
            token: key.raw,
            body: JSON.stringify({
              title: 'H',
              spaceId: space.id,
              content: huge,
            }),
          })
        )
      ).status,
      400
    );
    assert.equal(
      (
        await v1PageId.PATCH(
          makeNextReq(`http://127.0.0.1/api/v1/pages/${page.id}`, {
            method: 'PATCH',
            token: key.raw,
            body: JSON.stringify({ content: huge }),
          }),
          { params: Promise.resolve({ id: page.id }) }
        )
      ).status,
      400
    );
  });

  it('L-4 regression: tRPC webhooks.test returns NOT_FOUND (not INTERNAL_SERVER_ERROR) for non-existent endpointId', async () => {
    const owner = await createTestUser('whtest-owner');
    const ws = await createTestWorkspace('whtest', owner.id, 'git');
    const caller = makeCaller(owner);

    await assert.rejects(
      caller.webhooks.test({ workspaceId: ws.id, endpointId: randomUUID() }),
      (err: { code?: string }) => err.code === 'NOT_FOUND',
      'Expected TRPCError NOT_FOUND for non-existent webhook endpointId'
    );
  });
});
