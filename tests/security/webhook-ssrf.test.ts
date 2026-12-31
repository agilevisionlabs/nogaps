import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { eq } from 'drizzle-orm';
import { fetch as undiciFetch } from 'undici';
import { UnrecoverableError } from 'bullmq';

import {
  adminDb,
  workspaces,
  workspaceMembers,
  users,
  webhookEndpoints,
} from '../../packages/db/src/index';
import {
  isSafePublicIp,
  validateWebhookTargetUrl,
  getPinnedWebhookDispatcher,
  readResponseBodyCapped,
} from '@/server/webhooks/targets';
import {
  createWebhookEndpoint,
  decryptWebhookSigningSecret,
} from '@/server/webhooks/manage';
import { flushWebhookEvents } from '@/server/webhooks/emit';
import { getWebhookQueue } from '@/server/webhooks/queue';
import { isPermanentGithubPushError } from '@/server/github-sync/worker';
import { GithubPushError } from '@/server/github-sync/push';

describe('Webhook SSRF, Encryption & Queue Security Regression Suite', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];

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
  });

  it('C-2 & H-9: isSafePublicIp blocks all private, loopback, link-local, NAT64, multicast, and IPv4-mapped IPv6 addresses', () => {
    const blockedIps = [
      '0.0.0.0',
      '10.0.0.1',
      '100.64.0.1',
      '127.0.0.1',
      '127.255.255.254',
      '169.254.169.254',
      '169.254.170.2',
      '172.16.0.1',
      '172.31.255.254',
      '192.0.0.1',
      '192.168.1.1',
      '198.18.0.1',
      '224.0.0.1',
      '240.0.0.1',
      '::',
      '::1',
      '0:0:0:0:0:0:0:1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '[::ffff:169.254.170.2]',
      'fc00::1',
      'fd12:3456:789a::1',
      'fe80::1',
      '64:ff9b::1',
      'ff02::1',
      'not-an-ip',
      '',
    ];

    for (const ip of blockedIps) {
      assert.equal(isSafePublicIp(ip), false, `Expected ${ip} to be blocked`);
    }

    const allowedIps = [
      '93.184.216.34',
      '1.1.1.1',
      '8.8.8.8',
      '2606:4700:4700::1111',
    ];
    for (const ip of allowedIps) {
      assert.equal(isSafePublicIp(ip), true, `Expected ${ip} to be allowed`);
    }
  });

  it('C-2, H-9, M-10: validateWebhookTargetUrl rejects private/metadata IP literals, DNS failures, credentials, non-http, and prod http', async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    const origAllowInsecure = process.env.ALLOW_INSECURE_WEBHOOKS;

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';
      process.env.ALLOW_INSECURE_WEBHOOKS = 'false';

      const blockedUrls = [
        'http://169.254.170.2/v4/credentials',
        'http://169.254.169.254/latest/meta-data/',
        'http://127.0.0.1:6379/',
        'http://[::1]:6379/',
        'http://[0:0:0:0:0:0:0:1]/',
        'http://[::ffff:169.254.169.254]/',
        'http://[::ffff:127.0.0.1]/',
        'http://0.0.0.0/',
        'http://10.0.0.5/',
        'http://192.0.0.1/',
        'http://198.18.0.1/',
        'http://240.0.0.1/',
        'http://localhost:4000/',
        'https://user:pass@example.com/hook',
        'ftp://example.com/hook',
        'https://nonexistent.invalid.example.tld/hook',
      ];

      for (const target of blockedUrls) {
        await assert.rejects(
          validateWebhookTargetUrl(target),
          (err: unknown) => err instanceof Error,
          `Expected ${target} to be rejected`
        );
      }

      // Production rejects cleartext http:// even on public domains
      (process.env as Record<string, string | undefined>).NODE_ENV =
        'production';
      await assert.rejects(
        validateWebhookTargetUrl('http://example.com/hook'),
        /https in production/i
      );
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV =
        origNodeEnv;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
      process.env.ALLOW_INSECURE_WEBHOOKS = origAllowInsecure;
    }
  });

  it('H-9: pinned-IP dispatcher blocks direct private/loopback IP connections at the socket connector layer', async () => {
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';
      const dispatcher = getPinnedWebhookDispatcher();

      await assert.rejects(
        undiciFetch(`http://127.0.0.1:${addr.port}/hook`, {
          method: 'POST',
          dispatcher,
        })
      );
      await assert.rejects(
        undiciFetch(`http://169.254.169.254/latest/meta-data/`, {
          method: 'GET',
          dispatcher,
        })
      );
    } finally {
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('M-10: readResponseBodyCapped truncates oversized streaming bodies at 10 KB without buffering full stream', async () => {
    let chunksPulled = 0;
    const bigStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled > 100) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(4096).fill(65)); // 4 KB of 'A'
      },
    });

    const resp = new Response(bigStream, { status: 200 });
    const text = await readResponseBodyCapped(resp, 10_240);
    assert.equal(Buffer.byteLength(text, 'utf8'), 10_240);
    assert.ok(
      chunksPulled <= 5,
      `Expected stream to cancel early, pulled ${chunksPulled} chunks`
    );
  });

  it('M-10 & L-7: webhook signingSecret is stored AAD-encrypted (v1:) and flushWebhookEvents enqueues per-endpoint jobs', async () => {
    const [owner] = await adminDb
      .insert(users)
      .values({
        email: `wh-${randomUUID().slice(0, 8)}@example.com`,
        name: 'Webhook Owner',
        emailVerified: new Date(),
      })
      .returning();
    createdUserIds.push(owner.id);

    const slug = `wh-sec-${randomUUID().slice(0, 8)}`;
    const [ws] = await adminDb
      .insert(workspaces)
      .values({
        name: 'WH Sec',
        slug,
        storageBackend: 'git',
        gitRepoPath: `/tmp/${slug}`,
      })
      .returning();
    createdWorkspaceIds.push(ws.id);

    await adminDb.insert(workspaceMembers).values({
      workspaceId: ws.id,
      userId: owner.id,
      role: 'owner',
    });

    const ep1 = await createWebhookEndpoint(adminDb, {
      workspaceId: ws.id,
      url: 'https://example.com/hook-1',
      events: ['page.created'],
    });
    const ep2 = await createWebhookEndpoint(adminDb, {
      workspaceId: ws.id,
      url: 'https://example.com/hook-2',
      events: ['page.created'],
    });

    const [row1] = await adminDb
      .select()
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.id, ep1.id));
    assert.ok(row1.signingSecret.startsWith('v1:'));
    assert.notEqual(row1.signingSecret, ep1.signingSecret);

    // Decrypting with matching AAD returns plaintext; mismatched AAD fails
    assert.equal(
      decryptWebhookSigningSecret(row1.signingSecret, ws.id, ep1.id),
      ep1.signingSecret
    );
    assert.throws(() =>
      decryptWebhookSigningSecret(row1.signingSecret, ws.id, ep2.id)
    );
    assert.throws(() =>
      decryptWebhookSigningSecret(row1.signingSecret, randomUUID(), ep1.id)
    );

    // L-7: flushWebhookEvents creates separate BullMQ jobs per endpoint
    const queue = getWebhookQueue();
    const addedJobs: Array<{ name: string; data: unknown; opts: unknown }> = [];
    const origAdd = queue.add.bind(queue);
    queue.add = (async (name: string, data: unknown, opts?: unknown) => {
      addedJobs.push({ name, data, opts });
      return { id: (opts as { jobId?: string })?.jobId } as never;
    }) as typeof queue.add;

    try {
      await flushWebhookEvents(ws.id, [
        { type: 'page.created', data: { id: randomUUID() } },
      ]);
      assert.equal(addedJobs.length, 2);
      const endpointIds = addedJobs.map(
        (j) => (j.data as { endpointId?: string }).endpointId
      );
      assert.deepEqual(new Set(endpointIds), new Set([ep1.id, ep2.id]));
    } finally {
      queue.add = origAdd;
      await queue.close().catch(() => {});
    }

    // L-7: permanent GitHub push error classification
    assert.equal(
      isPermanentGithubPushError(
        new GithubPushError('AUTH_FAILED', 'bad token')
      ),
      true
    );
    assert.equal(
      isPermanentGithubPushError(
        new GithubPushError('NOT_FAST_FORWARD', 'diverged')
      ),
      true
    );
    assert.equal(
      isPermanentGithubPushError(
        new GithubPushError('REMOTE_ERROR', 'transient 502')
      ),
      false
    );
    assert.ok(new UnrecoverableError('permanent') instanceof Error);
  });
});
