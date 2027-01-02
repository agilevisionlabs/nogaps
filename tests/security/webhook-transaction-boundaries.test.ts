import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { NextRequest } from 'next/server';

import { withWorkspace } from '../../packages/db/src/index';
import {
  createWebhookEndpoint,
  updateWebhookEndpoint,
} from '../../apps/web/server/webhooks/manage';
import { POST as postWebhookRoute } from '../../apps/web/app/api/v1/webhooks/route';
import { PATCH as patchWebhookRoute } from '../../apps/web/app/api/v1/webhooks/[id]/route';
import { POST as testWebhookRoute } from '../../apps/web/app/api/v1/webhooks/[id]/test/route';
import { webhooksRouter } from '../../apps/web/server/routers/webhooks';
import { createCallerFactory } from '../../apps/web/server/trpc';

const dbRequire = createRequire(
  path.resolve(process.cwd(), 'packages/db/package.json')
);
const pgMod = dbRequire('pg') as typeof import('pg');

type QueryArg = string | { text: string; values?: unknown[]; rowMode?: string };

function getSqlText(arg: QueryArg): string {
  return typeof arg === 'string' ? arg : arg.text;
}

function makeNextRequest(
  url: string,
  options: {
    method: string;
    token?: string;
    body?: unknown;
  }
): NextRequest {
  const headers = new Headers();
  if (options.token) {
    headers.set('authorization', `Bearer ${options.token}`);
  }
  if (options.body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  return new Request(url, {
    method: options.method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  }) as unknown as NextRequest;
}

describe('Webhook transaction boundaries & pool saturation regression suite', () => {
  it('createWebhookEndpoint and updateWebhookEndpoint validate target URL before acquiring any appPool client', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    let connectCalls = 0;
    let checkedOut = 0;
    const executedSql: string[] = [];

    pgMod.Pool.prototype.connect = (async () => {
      connectCalls++;
      checkedOut++;
      return {
        query: async (sqlArg: QueryArg) => {
          const text = getSqlText(sqlArg);
          executedSql.push(text);
          const isArrayMode =
            typeof sqlArg === 'object' && sqlArg.rowMode === 'array';
          if (text.includes('count(*)')) {
            return { rows: isArrayMode ? [[0]] : [{ count: 0 }] };
          }
          if (text.includes('insert into "webhook_endpoints"')) {
            const id =
              typeof sqlArg === 'object' && Array.isArray(sqlArg.values)
                ? String(sqlArg.values[0])
                : randomUUID();
            return { rows: isArrayMode ? [[id]] : [{ id }] };
          }
          if (text.includes('update "webhook_endpoints"')) {
            return {
              rows: isArrayMode
                ? [['00000000-0000-0000-0000-000000000001']]
                : [{ id: '00000000-0000-0000-0000-000000000001' }],
            };
          }
          return { rows: [] };
        },
        release: () => {
          checkedOut--;
        },
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';
      const wsId = randomUUID();
      const endpointId = randomUUID();

      // Failing URL validation must reject BEFORE opening a transaction
      await assert.rejects(
        createWebhookEndpoint({
          workspaceId: wsId,
          url: 'http://127.0.0.1:9999/hook',
          events: ['page.created'],
        }),
        /private or reserved IP/i
      );
      assert.equal(
        connectCalls,
        0,
        'createWebhookEndpoint must not acquire an appPool client before URL validation passes'
      );

      await assert.rejects(
        updateWebhookEndpoint(wsId, endpointId, {
          url: 'http://127.0.0.1:9999/hook',
        }),
        /private or reserved IP/i
      );
      assert.equal(
        connectCalls,
        0,
        'updateWebhookEndpoint must not acquire an appPool client before URL validation passes'
      );

      // Failing event validation must also reject BEFORE opening a transaction
      await assert.rejects(
        createWebhookEndpoint({
          workspaceId: wsId,
          url: 'https://93.184.216.34/hook',
          events: ['invalid.event' as never],
        }),
        /Invalid event types/i
      );
      assert.equal(connectCalls, 0);

      // Valid create opens exactly one RLS-scoped transaction and releases it
      const created = await createWebhookEndpoint({
        workspaceId: wsId,
        url: 'https://93.184.216.34/hook',
        events: ['page.created'],
      });
      assert.ok(created.id);
      assert.ok(created.signingSecret);
      assert.equal(connectCalls, 1);
      assert.equal(checkedOut, 0);
      assert.ok(
        executedSql.some((s) =>
          s.includes("set_config('app.current_workspace_id'")
        )
      );

      // Valid update opens exactly one RLS-scoped transaction and releases it
      const updated = await updateWebhookEndpoint(wsId, created.id, {
        url: 'https://93.184.216.34/hook-v2',
        enabled: true,
      });
      assert.equal(updated, true);
      assert.equal(connectCalls, 2);
      assert.equal(checkedOut, 0);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
    }
  });

  it('REST POST /api/v1/webhooks and PATCH /api/v1/webhooks/[id] open no transaction before URL validation completes', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    const origPoolQuery = pgMod.Pool.prototype.query;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    const origRedisUrl = process.env.REDIS_URL;

    const wsId = randomUUID();
    const userId = randomUUID();
    const keyId = randomUUID();
    const endpointId = randomUUID();

    let appConnectCalls = 0;
    let appCheckedOut = 0;

    pgMod.Pool.prototype.query = (async (sqlArg: QueryArg) => {
      const text = getSqlText(sqlArg);
      const isArrayMode =
        typeof sqlArg === 'object' && sqlArg.rowMode === 'array';
      if (text.includes('from "api_keys"')) {
        return {
          rows: isArrayMode
            ? [
                [
                  keyId,
                  userId,
                  'Admin User',
                  'admin@example.com',
                  wsId,
                  'admin',
                ],
              ]
            : [
                {
                  id: keyId,
                  userId,
                  userName: 'Admin User',
                  userEmail: 'admin@example.com',
                  workspaceId: wsId,
                  role: 'admin',
                },
              ],
        };
      }
      return { rows: [] };
    }) as unknown as typeof pgMod.Pool.prototype.query;

    pgMod.Pool.prototype.connect = (async () => {
      appConnectCalls++;
      appCheckedOut++;
      return {
        query: async (sqlArg: QueryArg) => {
          const text = getSqlText(sqlArg);
          const isArrayMode =
            typeof sqlArg === 'object' && sqlArg.rowMode === 'array';
          if (text.includes('count(*)')) {
            return { rows: isArrayMode ? [[0]] : [{ count: 0 }] };
          }
          if (text.includes('insert into "webhook_endpoints"')) {
            const id =
              typeof sqlArg === 'object' && Array.isArray(sqlArg.values)
                ? String(sqlArg.values[0])
                : endpointId;
            return { rows: isArrayMode ? [[id]] : [{ id }] };
          }
          if (text.includes('update "webhook_endpoints"')) {
            return {
              rows: isArrayMode ? [[endpointId]] : [{ id: endpointId }],
            };
          }
          return { rows: [] };
        },
        release: () => {
          appCheckedOut--;
        },
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';
      delete process.env.REDIS_URL;

      // Blocked URL on POST returns 400 with zero appPool.connect() calls
      const badCreateRes = await postWebhookRoute(
        makeNextRequest('http://localhost/api/v1/webhooks', {
          method: 'POST',
          token: 'ngp_testtoken1234567890',
          body: {
            url: 'http://127.0.0.1:8080/hook',
            events: ['page.created'],
          },
        })
      );
      assert.equal(badCreateRes.status, 400);
      assert.equal(
        appConnectCalls,
        0,
        'POST /api/v1/webhooks must not acquire appPool client before URL validation'
      );

      // Blocked URL on PATCH returns 400 with zero appPool.connect() calls
      const badPatchRes = await patchWebhookRoute(
        makeNextRequest(`http://localhost/api/v1/webhooks/${endpointId}`, {
          method: 'PATCH',
          token: 'ngp_testtoken1234567890',
          body: {
            url: 'http://127.0.0.1:8080/hook',
          },
        }),
        { params: Promise.resolve({ id: endpointId }) }
      );
      assert.equal(badPatchRes.status, 400);
      assert.equal(
        appConnectCalls,
        0,
        'PATCH /api/v1/webhooks/[id] must not acquire appPool client before URL validation'
      );

      // Valid POST returns 201 and acquires exactly one appPool client
      const okCreateRes = await postWebhookRoute(
        makeNextRequest('http://localhost/api/v1/webhooks', {
          method: 'POST',
          token: 'ngp_testtoken1234567890',
          body: {
            url: 'https://93.184.216.34/hook',
            events: ['page.created'],
          },
        })
      );
      assert.equal(okCreateRes.status, 201);
      assert.equal(appConnectCalls, 1);
      assert.equal(appCheckedOut, 0);

      // Valid PATCH returns 200 and acquires exactly one appPool client
      const okPatchRes = await patchWebhookRoute(
        makeNextRequest(`http://localhost/api/v1/webhooks/${endpointId}`, {
          method: 'PATCH',
          token: 'ngp_testtoken1234567890',
          body: {
            url: 'https://93.184.216.34/hook-2',
            enabled: false,
          },
        }),
        { params: Promise.resolve({ id: endpointId }) }
      );
      assert.equal(okPatchRes.status, 200);
      assert.equal(appConnectCalls, 2);
      assert.equal(appCheckedOut, 0);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
      pgMod.Pool.prototype.query = origPoolQuery;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
      process.env.REDIS_URL = origRedisUrl;
    }
  });

  it('tRPC webhooksRouter.create and webhooksRouter.update open no transaction before URL validation completes', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;

    const wsId = randomUUID();
    const userId = randomUUID();
    const endpointId = randomUUID();
    let appConnectCalls = 0;
    let appCheckedOut = 0;

    pgMod.Pool.prototype.connect = (async () => {
      appConnectCalls++;
      appCheckedOut++;
      return {
        query: async (sqlArg: QueryArg) => {
          const text = getSqlText(sqlArg);
          const isArrayMode =
            typeof sqlArg === 'object' && sqlArg.rowMode === 'array';
          if (text.includes('count(*)')) {
            return { rows: isArrayMode ? [[0]] : [{ count: 0 }] };
          }
          if (text.includes('insert into "webhook_endpoints"')) {
            const id =
              typeof sqlArg === 'object' && Array.isArray(sqlArg.values)
                ? String(sqlArg.values[0])
                : endpointId;
            return { rows: isArrayMode ? [[id]] : [{ id }] };
          }
          if (text.includes('update "webhook_endpoints"')) {
            return {
              rows: isArrayMode ? [[endpointId]] : [{ id: endpointId }],
            };
          }
          return { rows: [] };
        },
        release: () => {
          appCheckedOut--;
        },
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'false';

      const workspaceAccessCache = new Map([
        [
          `${userId}:${wsId}`,
          Promise.resolve({
            workspace: { id: wsId } as never,
            membership: { role: 'admin', userId, workspaceId: wsId } as never,
          }),
        ],
      ]);

      const caller = createCallerFactory(webhooksRouter)({
        session: { user: { id: userId }, expires: '' } as never,
        user: { id: userId } as never,
        req: null,
        workspaceAccessCache,
      });

      await assert.rejects(
        caller.create({
          workspaceId: wsId,
          url: 'http://127.0.0.1:8080/hook',
          events: ['page.created'],
        }),
        /private or reserved IP/i
      );
      assert.equal(
        appConnectCalls,
        0,
        'webhooksRouter.create must not acquire appPool client before URL validation'
      );

      await assert.rejects(
        caller.update({
          workspaceId: wsId,
          endpointId,
          url: 'http://127.0.0.1:8080/hook',
        }),
        /private or reserved IP/i
      );
      assert.equal(
        appConnectCalls,
        0,
        'webhooksRouter.update must not acquire appPool client before URL validation'
      );

      const created = await caller.create({
        workspaceId: wsId,
        url: 'https://93.184.216.34/hook',
        events: ['page.created'],
      });
      assert.ok(created.id);
      assert.equal(appConnectCalls, 1);
      assert.equal(appCheckedOut, 0);

      const updated = await caller.update({
        workspaceId: wsId,
        endpointId: created.id,
        url: 'https://93.184.216.34/hook-v2',
      });
      assert.deepEqual(updated, { success: true });
      assert.equal(appConnectCalls, 2);
      assert.equal(appCheckedOut, 0);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
    }
  });

  it('POST /api/v1/webhooks/[id]/test holds zero appPool clients and 20 parallel slow webhook tests do not time out concurrent withWorkspace queries', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    const origPoolQuery = pgMod.Pool.prototype.query;
    const origAllowLocal = process.env.ALLOW_LOCAL_WEBHOOKS;
    const origAllowInsecure = process.env.ALLOW_INSECURE_WEBHOOKS;
    const origRedisUrl = process.env.REDIS_URL;

    const wsId = randomUUID();
    const userId = randomUUID();
    const keyId = randomUUID();
    const endpointId = randomUUID();
    const now = new Date();

    const POOL_MAX = 20;
    const POOL_TIMEOUT_MS = 150;
    const SLOW_WEBHOOK_DELAY_MS = 250;
    const PARALLEL_WEBHOOK_TESTS = 20;

    let appCheckedOut = 0;
    let appConnectCalls = 0;
    const checkedOutObservedByReceiver: number[] = [];

    const waiters: Array<{
      resolve: (client: unknown) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }> = [];

    const makeAppClient = () => ({
      query: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return { rows: [] };
      },
      release: () => {
        appCheckedOut--;
        const next = waiters.shift();
        if (next) {
          clearTimeout(next.timer);
          appCheckedOut++;
          next.resolve(makeAppClient());
        }
      },
    });

    const server = http.createServer((_req, res) => {
      checkedOutObservedByReceiver.push(appCheckedOut);
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('ok');
      }, SLOW_WEBHOOK_DELAY_MS);
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve)
    );
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const targetUrl = `http://127.0.0.1:${addr.port}/slow-hook`;

    const endpointRow = [
      endpointId,
      wsId,
      targetUrl,
      'plain-test-secret',
      ['page.updated'],
      'Slow test receiver',
      true,
      now,
      now,
    ];

    pgMod.Pool.prototype.query = (async (sqlArg: QueryArg) => {
      const text = getSqlText(sqlArg);
      const isArrayMode =
        typeof sqlArg === 'object' && sqlArg.rowMode === 'array';
      if (text.includes('from "api_keys"')) {
        return {
          rows: isArrayMode
            ? [
                [
                  keyId,
                  userId,
                  'Admin User',
                  'admin@example.com',
                  wsId,
                  'admin',
                ],
              ]
            : [
                {
                  id: keyId,
                  userId,
                  userName: 'Admin User',
                  userEmail: 'admin@example.com',
                  workspaceId: wsId,
                  role: 'admin',
                },
              ],
        };
      }
      if (text.includes('from "webhook_endpoints"')) {
        return {
          rows: isArrayMode
            ? [endpointRow]
            : [
                {
                  id: endpointId,
                  workspaceId: wsId,
                  url: targetUrl,
                  signingSecret: 'plain-test-secret',
                  events: ['page.updated'],
                  description: 'Slow test receiver',
                  enabled: true,
                  createdAt: now,
                  updatedAt: now,
                },
              ],
        };
      }
      return { rows: [] };
    }) as unknown as typeof pgMod.Pool.prototype.query;

    pgMod.Pool.prototype.connect = (async () => {
      appConnectCalls++;
      if (appCheckedOut < POOL_MAX) {
        appCheckedOut++;
        return makeAppClient();
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx !== -1) waiters.splice(idx, 1);
          reject(new Error('timeout exceeded when trying to connect'));
        }, POOL_TIMEOUT_MS);
        waiters.push({ resolve, reject, timer });
      });
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      process.env.ALLOW_LOCAL_WEBHOOKS = 'true';
      process.env.ALLOW_INSECURE_WEBHOOKS = 'true';
      delete process.env.REDIS_URL;

      // Single request must not touch appPool at all
      const singleRes = await testWebhookRoute(
        makeNextRequest(`http://localhost/api/v1/webhooks/${endpointId}/test`, {
          method: 'POST',
          token: 'ngp_testtoken1234567890',
        }),
        { params: Promise.resolve({ id: endpointId }) }
      );
      assert.equal(singleRes.status, 200);
      const singleJson = (await singleRes.json()) as {
        success: boolean;
        status: number;
      };
      assert.equal(singleJson.success, true);
      assert.equal(singleJson.status, 200);
      assert.equal(
        appConnectCalls,
        0,
        'POST /api/v1/webhooks/[id]/test must not acquire any appPool client'
      );
      assert.deepEqual(checkedOutObservedByReceiver, [0]);

      // Concurrency benchmark: 20 parallel slow webhook tests alongside concurrent withWorkspace queries
      const webhookPromises = Array.from(
        { length: PARALLEL_WEBHOOK_TESTS },
        () =>
          testWebhookRoute(
            makeNextRequest(
              `http://localhost/api/v1/webhooks/${endpointId}/test`,
              {
                method: 'POST',
                token: 'ngp_testtoken1234567890',
              }
            ),
            { params: Promise.resolve({ id: endpointId }) }
          )
      );

      // Wait briefly so all 20 slow webhook HTTP requests are in flight
      await new Promise((r) => setTimeout(r, 30));

      const CONCURRENT_WORKSPACE_QUERIES = 10;
      const workspacePromises = Array.from(
        { length: CONCURRENT_WORKSPACE_QUERIES },
        (_, i) =>
          withWorkspace(wsId, async () => {
            await new Promise((r) => setTimeout(r, 10));
            return i;
          })
      );

      const [webhookResponses, workspaceResults] = await Promise.all([
        Promise.all(webhookPromises),
        Promise.all(workspacePromises),
      ]);

      assert.equal(webhookResponses.length, PARALLEL_WEBHOOK_TESTS);
      for (const res of webhookResponses) {
        assert.equal(res.status, 200);
      }
      assert.equal(workspaceResults.length, CONCURRENT_WORKSPACE_QUERIES);
      assert.equal(
        appConnectCalls,
        CONCURRENT_WORKSPACE_QUERIES,
        'Only the concurrent withWorkspace queries should have acquired appPool clients'
      );
      assert.equal(appCheckedOut, 0);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
      pgMod.Pool.prototype.query = origPoolQuery;
      process.env.ALLOW_LOCAL_WEBHOOKS = origAllowLocal;
      process.env.ALLOW_INSECURE_WEBHOOKS = origAllowInsecure;
      process.env.REDIS_URL = origRedisUrl;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
