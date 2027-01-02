import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { withWorkspace } from '../../packages/db/src/index';
import { authorizeCollabDocumentEdit } from '../../apps/collab/src/auth';

const dbRequire = createRequire(
  path.resolve(process.cwd(), 'packages/db/package.json')
);
const pgMod = dbRequire('pg') as typeof import('pg');

type QueryArg = string | { text: string; values?: unknown[]; rowMode?: string };

function getSqlText(arg: QueryArg): string {
  return typeof arg === 'string' ? arg : arg.text;
}

function isTxControlQuery(sqlText: string): boolean {
  const normalized = sqlText.trim().toUpperCase();
  return (
    normalized === 'BEGIN' ||
    normalized === 'COMMIT' ||
    normalized === 'ROLLBACK' ||
    normalized.startsWith("SELECT SET_CONFIG('APP.CURRENT_WORKSPACE_ID'")
  );
}

interface MockScenario {
  targetRow: [string, string, string, string] | null; // [workspaceRole, pageId, spaceId, spaceVisibility]
  spaceMemberRole?: 'editor' | 'viewer' | null;
  ctePermissionLevel?: 'editor' | 'viewer' | null;
}

async function runWithMockedPg(scenario: MockScenario) {
  const origConnect = pgMod.Pool.prototype.connect;
  const appQueries: string[] = [];
  let inFlightQueries = 0;
  let maxInFlightQueries = 0;

  const wsId = randomUUID();
  const userId = randomUUID();
  const pagePath = 'docs/nested/page.md';

  pgMod.Pool.prototype.connect = (async () => ({
    query: async (sqlArg: QueryArg) => {
      inFlightQueries++;
      if (inFlightQueries > maxInFlightQueries) {
        maxInFlightQueries = inFlightQueries;
      }
      // Yield briefly so any overlapping Promise.all on the shared client would be detected.
      await new Promise((r) => setTimeout(r, 2));
      try {
        const text = getSqlText(sqlArg);
        if (isTxControlQuery(text)) {
          return { rows: [] };
        }
        appQueries.push(text);
        const isArrayMode =
          typeof sqlArg === 'object' && sqlArg.rowMode === 'array';

        if (
          text.includes('from "workspace_members"') &&
          text.includes('inner join "pages"') &&
          text.includes('inner join "spaces"')
        ) {
          if (!scenario.targetRow) {
            return { rows: [] };
          }
          return {
            rows: isArrayMode
              ? [scenario.targetRow]
              : [
                  {
                    workspaceRole: scenario.targetRow[0],
                    pageId: scenario.targetRow[1],
                    spaceId: scenario.targetRow[2],
                    spaceVisibility: scenario.targetRow[3],
                  },
                ],
          };
        }

        if (text.includes('from "space_members"')) {
          if (!scenario.spaceMemberRole) {
            return { rows: [] };
          }
          return {
            rows: isArrayMode
              ? [[scenario.spaceMemberRole]]
              : [{ role: scenario.spaceMemberRole }],
          };
        }

        if (text.includes('WITH RECURSIVE ancestors')) {
          if (!scenario.ctePermissionLevel) {
            return { rows: [] };
          }
          return {
            rows: [{ level: scenario.ctePermissionLevel }],
          };
        }

        throw new Error(`Unexpected SQL query in mock: ${text}`);
      } finally {
        inFlightQueries--;
      }
    },
    release: () => {},
  })) as unknown as typeof pgMod.Pool.prototype.connect;

  try {
    const authorized = await withWorkspace(wsId, (db) =>
      authorizeCollabDocumentEdit(db, {
        workspaceId: wsId,
        userId,
        pagePath,
      })
    );
    return {
      authorized,
      queryCount: appQueries.length,
      appQueries,
      maxInFlightQueries,
    };
  } finally {
    pgMod.Pool.prototype.connect = origConnect;
  }
}

describe('Collab onAuthenticate query budget, short-circuits, and recursive CTE', () => {
  it('returns false in 1 query when user is not a workspace member or page/space does not exist', async () => {
    const result = await runWithMockedPg({ targetRow: null });
    assert.equal(result.authorized, false);
    assert.equal(result.queryCount, 1);
    assert.equal(result.maxInFlightQueries, 1);
  });

  it('authorizes workspace owners and admins in 1 query on both open and private spaces', async () => {
    for (const role of ['owner', 'admin'] as const) {
      for (const visibility of ['open', 'private'] as const) {
        const result = await runWithMockedPg({
          targetRow: [role, randomUUID(), randomUUID(), visibility],
        });
        assert.equal(result.authorized, true);
        assert.equal(
          result.queryCount,
          1,
          `Expected 1 query for ${role} on ${visibility} space`
        );
        assert.equal(result.maxInFlightQueries, 1);
      }
    }
  });

  it('authorizes workspace members on open spaces in 1 query and skips space_members and page_permissions', async () => {
    const result = await runWithMockedPg({
      targetRow: ['member', randomUUID(), randomUUID(), 'open'],
    });
    assert.equal(result.authorized, true);
    assert.equal(result.queryCount, 1);
    assert.equal(result.maxInFlightQueries, 1);
    assert.equal(
      result.appQueries.some((q) => q.includes('from "space_members"')),
      false
    );
    assert.equal(
      result.appQueries.some((q) => q.includes('page_permissions')),
      false
    );
  });

  it('authorizes private-space editors and guest space editors in 2 sequential queries and skips page_permissions', async () => {
    for (const role of ['member', 'guest'] as const) {
      const result = await runWithMockedPg({
        targetRow: [role, randomUUID(), randomUUID(), 'private'],
        spaceMemberRole: 'editor',
      });
      assert.equal(result.authorized, true);
      assert.equal(result.queryCount, 2);
      assert.equal(result.maxInFlightQueries, 1);
      assert.equal(
        result.appQueries.some((q) => q.includes('page_permissions')),
        false
      );
    }
  });

  it('resolves inherited page grants in 3 sequential queries (vs 23 baseline at depth 20) and denies viewers', async () => {
    const baselineDepth20Queries = 23; // 1 membership + 1 page + 1 space_members + 1 page_permissions scan + 19 parent hops

    const editorGrant = await runWithMockedPg({
      targetRow: ['guest', randomUUID(), randomUUID(), 'private'],
      spaceMemberRole: 'viewer',
      ctePermissionLevel: 'editor',
    });
    assert.equal(editorGrant.authorized, true);
    assert.equal(editorGrant.queryCount, 3);
    assert.ok(editorGrant.queryCount < baselineDepth20Queries);
    assert.equal(editorGrant.maxInFlightQueries, 1);
    assert.ok(editorGrant.appQueries[2]?.includes('WITH RECURSIVE ancestors'));

    const viewerGrant = await runWithMockedPg({
      targetRow: ['member', randomUUID(), randomUUID(), 'private'],
      spaceMemberRole: null,
      ctePermissionLevel: 'viewer',
    });
    assert.equal(viewerGrant.authorized, false);
    assert.equal(viewerGrant.queryCount, 3);
    assert.equal(viewerGrant.maxInFlightQueries, 1);

    const noGrant = await runWithMockedPg({
      targetRow: ['guest', randomUUID(), randomUUID(), 'open'],
      spaceMemberRole: null,
      ctePermissionLevel: null,
    });
    assert.equal(noGrant.authorized, false);
    assert.equal(noGrant.queryCount, 3);
    assert.equal(noGrant.maxInFlightQueries, 1);
  });

  it('enforces recursive CTE guardrails and prevents reintroducing the ancestor loop or workspace-wide scan', async () => {
    const stripComments = (source: string) =>
      source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

    const [authSource, serverSource] = await Promise.all([
      fs.readFile(
        path.resolve(process.cwd(), 'apps/collab/src/auth.ts'),
        'utf8'
      ),
      fs.readFile(
        path.resolve(process.cwd(), 'apps/collab/src/server.ts'),
        'utf8'
      ),
    ]);

    const authCode = stripComments(authSource);
    const serverCode = stripComments(serverSource);
    const combinedCode = `${authCode}\n${serverCode}`;

    assert.ok(
      authCode.includes('WITH RECURSIVE ancestors'),
      'auth.ts must use a WITH RECURSIVE ancestors CTE'
    );
    assert.ok(
      authCode.includes('NOT (p.id = ANY(a.path))'),
      'recursive CTE must guard against cyclic parent_page_id chains'
    );
    assert.ok(
      authCode.includes('a.depth < 50'),
      'recursive CTE must enforce depth limit 50'
    );
    assert.ok(
      authCode.includes('deleted_at IS NULL'),
      'recursive CTE must filter out soft-deleted pages and ancestors'
    );
    assert.ok(
      authCode.includes("principal_type = 'user'"),
      'recursive CTE must filter page_permissions by principal_type = user'
    );
    assert.ok(
      serverCode.includes('authorizeCollabDocumentEdit'),
      'server.ts must delegate authorization to authorizeCollabDocumentEdit'
    );
    assert.ok(
      serverCode.includes('User is not authorized to edit this document'),
      'server.ts must preserve the authorization failure error message'
    );
    assert.ok(
      serverCode.includes('server.listen()'),
      'server.ts entry module must call server.listen()'
    );
    assert.equal(
      serverCode.includes('isMainModule'),
      false,
      'server.ts entry module must call server.listen() unconditionally'
    );

    assert.equal(
      combinedCode.includes('pagePermissions.findMany'),
      false,
      'collab auth must not scan all workspace page_permissions'
    );
    assert.equal(
      /\bwhile\s*\(/.test(combinedCode),
      false,
      'collab auth must not walk ancestors in a while loop'
    );
    assert.equal(
      /\bPromise\.all\s*\(/.test(combinedCode),
      false,
      'collab auth must not run Promise.all against the shared pg.Client'
    );
    assert.equal(
      /\badminDb\b/.test(combinedCode),
      false,
      'collab auth must never bypass RLS with adminDb'
    );
  });
});
