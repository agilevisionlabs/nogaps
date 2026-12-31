import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { withWorkspace, type Database } from '../../packages/db/src/index';
import { GitBackend } from '../../packages/storage/src/index';
import {
  requirePageAccessById,
  requirePageAccessByPath,
  requireSpaceAccess,
} from '../../apps/web/server/access';
import { runWithWorkspaceSession } from '../../apps/web/server/mcp/runtime';
import { registerPageTools } from '../../apps/web/server/mcp/tools/pages';
import { registerSearchTools } from '../../apps/web/server/mcp/tools/search';

const dbRequire = createRequire(
  path.resolve(process.cwd(), 'packages/db/package.json')
);
const pgMod = dbRequire('pg') as typeof import('pg');

type QueryArg = string | { text: string; values?: unknown[]; rowMode?: string };

function getSqlText(arg: QueryArg): string {
  return typeof arg === 'string' ? arg : arg.text;
}

describe('withWorkspace AsyncLocalStorage reentrancy & I/O outside transactions', () => {
  it('reuses active db handle for nested same-workspace calls and only runs BEGIN/COMMIT/release on the outermost call', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    let connectCalls = 0;
    let releaseCalls = 0;
    const executedSql: string[] = [];

    pgMod.Pool.prototype.connect = (async () => {
      connectCalls++;
      return {
        query: async (sqlArg: QueryArg) => {
          executedSql.push(getSqlText(sqlArg));
          return { rows: [] };
        },
        release: () => {
          releaseCalls++;
        },
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      const wsId = randomUUID();
      let outerDb: Database | null = null;
      let innerDb: Database | null = null;
      let deepInnerDb: Database | null = null;

      const value = await withWorkspace(wsId, async (db1) => {
        outerDb = db1;
        return withWorkspace(wsId, async (db2) => {
          innerDb = db2;
          return withWorkspace(wsId, async (db3) => {
            deepInnerDb = db3;
            return 'nested-ok';
          });
        });
      });

      assert.equal(value, 'nested-ok');
      assert.equal(connectCalls, 1);
      assert.equal(releaseCalls, 1);
      assert.strictEqual(outerDb, innerDb);
      assert.strictEqual(innerDb, deepInnerDb);
      assert.deepEqual(executedSql, [
        'BEGIN',
        "SELECT set_config('app.current_workspace_id', $1, true)",
        'COMMIT',
      ]);

      // Subsequent top-level call must acquire a fresh client (store does not leak)
      await withWorkspace(wsId, async () => 'second-top-level');
      assert.equal(connectCalls, 2);
      assert.equal(releaseCalls, 2);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
    }
  });

  it('rolls back and releases only on the outermost call when a nested withWorkspace throws', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    let connectCalls = 0;
    let releaseCalls = 0;
    const executedSql: string[] = [];

    pgMod.Pool.prototype.connect = (async () => {
      connectCalls++;
      return {
        query: async (sqlArg: QueryArg) => {
          executedSql.push(getSqlText(sqlArg));
          return { rows: [] };
        },
        release: () => {
          releaseCalls++;
        },
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      const wsId = randomUUID();
      await assert.rejects(
        withWorkspace(wsId, async () => {
          return withWorkspace(wsId, async () => {
            throw new Error('inner failure');
          });
        }),
        /inner failure/
      );

      assert.equal(connectCalls, 1);
      assert.equal(releaseCalls, 1);
      assert.deepEqual(executedSql, [
        'BEGIN',
        "SELECT set_config('app.current_workspace_id', $1, true)",
        'ROLLBACK',
      ]);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
    }
  });

  it('throws an explicit error on mismatched workspaceId nesting without connecting or querying', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    let connectCalls = 0;
    const executedSql: string[] = [];
    let nestedCallbackRan = false;

    pgMod.Pool.prototype.connect = (async () => {
      connectCalls++;
      return {
        query: async (sqlArg: QueryArg) => {
          executedSql.push(getSqlText(sqlArg));
          return { rows: [] };
        },
        release: () => {},
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      const wsA = randomUUID();
      const wsB = randomUUID();

      await assert.rejects(
        withWorkspace(wsA, async () => {
          await withWorkspace(wsB, async () => {
            nestedCallbackRan = true;
            return 'should-not-run';
          });
        }),
        /Cannot nest withWorkspace/
      );

      assert.equal(nestedCallbackRan, false);
      assert.equal(connectCalls, 1);
      assert.deepEqual(executedSql, [
        'BEGIN',
        "SELECT set_config('app.current_workspace_id', $1, true)",
        'ROLLBACK',
      ]);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
    }
  });

  it('nested requireSpaceAccess, requirePageAccessById, and requirePageAccessByPath reuse the active client sequentially without a second connect()', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    let connectCalls = 0;
    let inFlightQueries = 0;
    let maxInFlightQueries = 0;

    const wsId = randomUUID();
    const spaceId = randomUUID();
    const pageId = randomUUID();
    const userId = randomUUID();
    const now = new Date();

    // Drizzle node-postgres queries use rowMode: 'array' by default for select()
    const spaceRow = [
      spaceId,
      wsId,
      'Engineering',
      'engineering',
      null,
      null,
      'open',
      'engineering',
      0,
      now,
      now,
    ];
    const pageRow = [
      pageId,
      wsId,
      spaceId,
      null,
      'engineering/welcome.md',
      'Welcome',
      0,
      null,
      now,
      userId,
      null,
      now,
      null,
    ];

    pgMod.Pool.prototype.connect = (async () => {
      connectCalls++;
      return {
        query: async (sqlArg: QueryArg) => {
          inFlightQueries++;
          if (inFlightQueries > maxInFlightQueries) {
            maxInFlightQueries = inFlightQueries;
          }
          // Yield briefly so any uncoordinated Promise.all would overlap
          await new Promise((r) => setTimeout(r, 5));
          try {
            const text = getSqlText(sqlArg);
            const isArrayMode =
              typeof sqlArg === 'object' && sqlArg.rowMode === 'array';
            if (text.includes('from "pages" inner join "spaces"')) {
              return { rows: [[...pageRow, ...spaceRow]] };
            }
            if (text.includes('from "spaces"')) {
              return { rows: [spaceRow] };
            }
            if (text.includes('from "space_members"')) {
              return {
                rows: isArrayMode ? [['editor']] : [{ role: 'editor' }],
              };
            }
            if (text.includes('WITH RECURSIVE')) {
              return { rows: [] };
            }
            return { rows: [] };
          } finally {
            inFlightQueries--;
          }
        },
        release: () => {},
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      await withWorkspace(wsId, async () => {
        const spaceAuth = await requireSpaceAccess({
          workspaceId: wsId,
          userId,
          userRole: 'member',
          spaceId,
          action: 'edit_page',
        });
        assert.equal(spaceAuth.space.id, spaceId);

        const pageByIdAuth = await requirePageAccessById({
          workspaceId: wsId,
          userId,
          userRole: 'member',
          pageId,
          action: 'edit_page',
        });
        assert.equal(pageByIdAuth.page.id, pageId);

        const pageByPathAuth = await requirePageAccessByPath({
          workspaceId: wsId,
          userId,
          userRole: 'member',
          filePath: 'engineering/welcome.md',
          action: 'edit_page',
        });
        assert.equal(pageByPathAuth.page.id, pageId);
      });

      assert.equal(
        connectCalls,
        1,
        'Expected nested access helpers to reuse the outer withWorkspace client'
      );
      assert.equal(
        maxInFlightQueries,
        1,
        'Expected sequential queries with no overlapping concurrent queries on the shared pg.Client'
      );
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
    }
  });

  it('25 concurrent nested withWorkspace calls complete without timing out against a pool capped at 20 connections', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    const POOL_MAX = 20;
    const TIMEOUT_MS = 500;
    const CONCURRENCY = 25;

    let checkedOut = 0;
    let peakCheckedOut = 0;
    let totalConnectCalls = 0;
    const waiters: Array<{
      resolve: (client: unknown) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout;
    }> = [];

    const makeClient = () => ({
      query: async () => {
        await new Promise((r) => setTimeout(r, 5));
        return { rows: [] };
      },
      release: () => {
        checkedOut--;
        const next = waiters.shift();
        if (next) {
          clearTimeout(next.timer);
          checkedOut++;
          if (checkedOut > peakCheckedOut) peakCheckedOut = checkedOut;
          next.resolve(makeClient());
        }
      },
    });

    pgMod.Pool.prototype.connect = (async () => {
      totalConnectCalls++;
      if (checkedOut < POOL_MAX) {
        checkedOut++;
        if (checkedOut > peakCheckedOut) peakCheckedOut = checkedOut;
        return makeClient();
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.findIndex((w) => w.timer === timer);
          if (idx !== -1) waiters.splice(idx, 1);
          reject(new Error('timeout exceeded when trying to connect'));
        }, TIMEOUT_MS);
        waiters.push({ resolve, reject, timer });
      });
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    try {
      const wsId = randomUUID();
      const results = await Promise.all(
        Array.from({ length: CONCURRENCY }, (_, idx) =>
          withWorkspace(wsId, async () => {
            return withWorkspace(wsId, async () => {
              await new Promise((r) => setTimeout(r, 15));
              return idx;
            });
          })
        )
      );

      assert.equal(results.length, CONCURRENCY);
      assert.equal(totalConnectCalls, CONCURRENCY);
      assert.ok(peakCheckedOut <= POOL_MAX);
      assert.equal(checkedOut, 0);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
    }
  });

  it('MCP get_page and page_head release DB connection before reading storage files', async () => {
    const origConnect = pgMod.Pool.prototype.connect;
    const origReadFile = GitBackend.prototype.readFile;
    const origGitReposPath = process.env.GIT_REPOS_PATH;

    const tmpRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), 'nogaps-reentrancy-')
    );
    const repoPath = path.join(tmpRoot, 'test-ws');
    await fs.mkdir(repoPath, { recursive: true });

    const wsId = randomUUID();
    const spaceId = randomUUID();
    const pageId = randomUUID();
    const userId = randomUUID();
    const now = new Date();

    const backend = new GitBackend({ repoPath });
    await backend.initialize();
    await backend.writeFile(
      'docs/hello.md',
      Buffer.from('---\ntitle: Hello\n---\n\nLine 1\nLine 2\n', 'utf-8'),
      {
        authorId: userId,
        authorName: 'Test',
        authorEmail: 'test@example.com',
        message: 'init',
      }
    );

    const workspaceRow = [
      wsId,
      'Test WS',
      'test-ws',
      null,
      'git',
      repoPath,
      null,
      'free',
      null,
      null,
      null,
      null,
      null,
      now,
      now,
    ];
    const spaceRow = [
      spaceId,
      wsId,
      'Docs',
      'docs',
      null,
      null,
      'open',
      'docs',
      0,
      now,
      now,
    ];
    const pageRow = [
      pageId,
      wsId,
      spaceId,
      null,
      'docs/hello.md',
      'Hello',
      0,
      null,
      now,
      userId,
      null,
      now,
      null,
    ];

    let checkedOut = 0;
    let totalConnectCalls = 0;
    const checkedOutDuringReadFile: number[] = [];

    pgMod.Pool.prototype.connect = (async () => {
      totalConnectCalls++;
      checkedOut++;
      return {
        query: async (sqlArg: QueryArg) => {
          const text = getSqlText(sqlArg);
          if (text.includes('from "workspaces"')) {
            return { rows: [workspaceRow] };
          }
          if (text.includes('from "pages" inner join "spaces"')) {
            return { rows: [[...pageRow, ...spaceRow]] };
          }
          return { rows: [] };
        },
        release: () => {
          checkedOut--;
        },
      };
    }) as unknown as typeof pgMod.Pool.prototype.connect;

    GitBackend.prototype.readFile = async function (...args) {
      checkedOutDuringReadFile.push(checkedOut);
      return origReadFile.apply(this, args);
    };

    try {
      process.env.GIT_REPOS_PATH = tmpRoot;

      const handlers = new Map<
        string,
        (
          args: Record<string, unknown>,
          extra: { authInfo: unknown }
        ) => Promise<{ content: Array<{ type: string; text: string }> }>
      >();
      const fakeServer = {
        registerTool: (
          name: string,
          _config: unknown,
          handler: (
            args: Record<string, unknown>,
            extra: { authInfo: unknown }
          ) => Promise<{ content: Array<{ type: string; text: string }> }>
        ) => {
          handlers.set(name, handler);
        },
      } as unknown as McpServer;

      registerPageTools(fakeServer);
      registerSearchTools(fakeServer);

      const authInfo = {
        token: 'test-token',
        clientId: 'test-client',
        scopes: [],
        extra: {
          workspaceId: wsId,
          userId,
          userName: 'Test',
          userEmail: 'test@example.com',
          userRole: 'admin',
          keyId: randomUUID(),
        },
      };

      const getPageRes = await handlers.get('get_page')!(
        { id: pageId },
        { authInfo }
      );
      const getPagePayload = JSON.parse(getPageRes.content[0].text);
      assert.equal(getPagePayload.title, 'Hello');
      assert.ok(getPagePayload.content.includes('Line 1'));
      assert.equal(totalConnectCalls, 1);

      const pageHeadRes = await handlers.get('page_head')!(
        { id: pageId, lines: 5 },
        { authInfo }
      );
      const pageHeadPayload = JSON.parse(pageHeadRes.content[0].text);
      assert.equal(pageHeadPayload.title, 'Hello');
      assert.equal(totalConnectCalls, 2);

      assert.deepEqual(
        checkedOutDuringReadFile,
        [0, 0],
        'Expected DB connection to be released (checkedOut === 0) before storage readFile'
      );
      assert.equal(checkedOut, 0);

      // Also verify runWithWorkspaceSession releases DB connection between withDb and I/O
      let checkedOutInWithDb = -1;
      let checkedOutAfterWithDb = -1;
      await runWithWorkspaceSession(authInfo as never, async ({ withDb }) => {
        await withDb(async () => {
          checkedOutInWithDb = checkedOut;
        });
        checkedOutAfterWithDb = checkedOut;
      });
      assert.equal(checkedOutInWithDb, 1);
      assert.equal(checkedOutAfterWithDb, 0);
    } finally {
      pgMod.Pool.prototype.connect = origConnect;
      GitBackend.prototype.readFile = origReadFile;
      process.env.GIT_REPOS_PATH = origGitReposPath;
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('REST v1 page routes do not hold withApiWorkspace/withApiWorkspaceAndEvents transactions across storage I/O or revalidation', async () => {
    const pageByIdSrc = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/app/api/v1/pages/[id]/route.ts'),
      'utf-8'
    );
    const pagesRouteSrc = await fs.readFile(
      path.resolve(process.cwd(), 'apps/web/app/api/v1/pages/route.ts'),
      'utf-8'
    );

    assert.equal(
      pageByIdSrc.includes('withApiWorkspace('),
      false,
      'pages/[id]/route.ts must not wrap storage I/O in withApiWorkspace'
    );
    assert.equal(
      pageByIdSrc.includes('withApiWorkspaceAndEvents('),
      false,
      'pages/[id]/route.ts must not wrap storage I/O or revalidation in withApiWorkspaceAndEvents'
    );
    assert.equal(
      pagesRouteSrc.includes('withApiWorkspaceAndEvents('),
      false,
      'pages/route.ts POST must not wrap storage writeFile in withApiWorkspaceAndEvents'
    );
  });
});
