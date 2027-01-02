import './_env';

import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import pg from 'pg';

import {
  adminDb,
  apiKeys,
  attachments,
  pageSlugHistory,
  pages,
  shareLinks,
  spaces,
  users,
  workspaceMembers,
  workspaces,
} from '../../packages/db/src/index';
import { createStorageBackend } from '../../packages/storage/src/index';
import { POST as createPageRest } from '@/app/api/v1/pages/route';
import { generateApiKey } from '@/server/api-keys';
import { registerPageTools } from '@/server/mcp/tools/pages';
import { revalidatePublishedSlugsForPages } from '@/server/published-revalidation';
import { appRouter } from '@/server/routers/_app';
import { createCallerFactory } from '@/server/trpc';
import type { McpServer } from '@/server/mcp/runtime';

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
  txSqlStatements: string[];
  adminSqlStatements: string[];
}

async function traceAllQueries<T>(
  fn: () => Promise<T>
): Promise<{ result: T; trace: QueryTrace }> {
  const origQuery = pg.Client.prototype.query;
  const inTx = new WeakSet<object>();
  let txCount = 0;
  const txSqlStatements: string[] = [];
  const adminSqlStatements: string[] = [];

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
      !trimmed.startsWith("SELECT set_config('app.current_workspace_id'")
    ) {
      if (inTx.has(this)) {
        txSqlStatements.push(trimmed);
      } else if (trimmed.length > 0) {
        adminSqlStatements.push(trimmed);
      }
    }

    return (origQuery as (...a: unknown[]) => unknown).apply(this, args);
  };

  try {
    const result = await fn();
    return {
      result,
      trace: { txCount, txSqlStatements, adminSqlStatements },
    };
  } finally {
    pg.Client.prototype.query = origQuery;
  }
}

function assertNoUnscopedWorkspaceFilePathScan(statements: string[]) {
  for (const sqlText of statements) {
    const normalized = sqlText.replace(/\s+/g, ' ').toLowerCase();
    if (
      normalized.startsWith('select "file_path" from "pages" where') ||
      normalized.startsWith('select file_path from pages where')
    ) {
      assert.ok(
        normalized.includes('like') && normalized.includes('escape'),
        `Expected prefix-scoped LIKE ... ESCAPE query on pages.file_path, got: ${sqlText}`
      );
    }
  }
}

describe('Page mutation prefix slug lookup and batched subtree moves', () => {
  const createdWorkspaceIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdGitDirs: string[] = [];

  async function createTestUser(label: string) {
    const email = `pmp-${label}-${randomUUID().slice(0, 8)}@example.com`;
    const [u] = await adminDb
      .insert(users)
      .values({
        email,
        name: `PMP ${label}`,
        emailVerified: new Date(),
      })
      .returning();
    createdUserIds.push(u.id);
    return u;
  }

  async function createTestWorkspace(ownerId: string) {
    const slug = `pmp-${randomUUID().slice(0, 8)}`;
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

  it('deduplicates slugs with prefix queries across tRPC, REST, and MCP (including soft-deleted & wildcard paths)', async () => {
    const owner = await createTestUser('create');
    const { ws } = await createTestWorkspace(owner.id);
    const caller = makeCaller(owner);

    // Create two spaces whose gitPaths would collide if LIKE wildcards (% / _) were unescaped
    const [wildcardSpace] = await adminDb
      .insert(spaces)
      .values({
        workspaceId: ws.id,
        name: 'Team 100%',
        slug: 'team-100',
        gitPath: 'team_100%',
        visibility: 'open',
      })
      .returning();

    const [similarSpace] = await adminDb
      .insert(spaces)
      .values({
        workspaceId: ws.id,
        name: 'Team X1000',
        slug: 'team-x1000',
        gitPath: 'teamX1000',
        visibility: 'open',
      })
      .returning();

    // Seed noise pages in similarSpace (including guide.md) that must NOT affect wildcardSpace
    await adminDb.insert(pages).values([
      {
        workspaceId: ws.id,
        spaceId: similarSpace.id,
        filePath: 'teamX1000/guide.md',
        title: 'Guide',
      },
      {
        workspaceId: ws.id,
        spaceId: similarSpace.id,
        filePath: 'teamX1000/guide-2.md',
        title: 'Guide',
      },
    ]);

    // 1. tRPC page.create in wildcardSpace gets team_100%/guide.md (no false collision from teamX1000)
    const trpcFirst = await traceAllQueries(() =>
      caller.page.create({
        workspaceId: ws.id,
        spaceId: wildcardSpace.id,
        title: 'Guide',
        content: 'First guide',
      })
    );
    assert.equal(trpcFirst.result.filePath, 'team_100%/guide.md');
    assertNoUnscopedWorkspaceFilePathScan(trpcFirst.trace.txSqlStatements);

    // Soft-delete team_100%/guide-2.md so it still occupies the non-partial unique index
    const trpcSecond = await caller.page.create({
      workspaceId: ws.id,
      spaceId: wildcardSpace.id,
      title: 'Guide',
      content: 'Second guide',
    });
    assert.equal(trpcSecond.filePath, 'team_100%/guide-2.md');
    await adminDb
      .update(pages)
      .set({ deletedAt: new Date() })
      .where(eq(pages.id, trpcSecond.id));

    // Next tRPC create must skip soft-deleted guide-2.md and assign guide-3.md
    const trpcThird = await traceAllQueries(() =>
      caller.page.create({
        workspaceId: ws.id,
        spaceId: wildcardSpace.id,
        title: 'Guide',
        content: 'Third guide',
      })
    );
    assert.equal(trpcThird.result.filePath, 'team_100%/guide-3.md');
    assertNoUnscopedWorkspaceFilePathScan(trpcThird.trace.txSqlStatements);

    // 2. REST POST /api/v1/pages must also use prefix lookup and assign guide-4.md
    const { raw: rawKey, hash: keyHash, prefix: keyPrefix } = generateApiKey();
    const [insertedKey] = await adminDb
      .insert(apiKeys)
      .values({
        workspaceId: ws.id,
        userId: owner.id,
        name: 'Test REST Key',
        keyHash,
        keyPrefix,
      })
      .returning();

    const restReq = new NextRequest('http://localhost:4000/api/v1/pages', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${rawKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Guide',
        spaceId: wildcardSpace.id,
        content: 'REST guide',
      }),
    });

    const restRes = await traceAllQueries(() => createPageRest(restReq));
    assert.equal(restRes.result.status, 201);
    const restJson = (await restRes.result.json()) as {
      filePath: string;
    };
    assert.equal(restJson.filePath, 'team_100%/guide-4.md');
    assertNoUnscopedWorkspaceFilePathScan(restRes.trace.txSqlStatements);

    // 3. MCP create_page must also use prefix lookup and assign guide-5.md
    type ToolHandler = (
      args: Record<string, unknown>,
      extra: { http?: { authInfo?: unknown } }
    ) => Promise<{
      content: Array<{ type: string; text: string }>;
      isError?: boolean;
    }>;
    const registeredTools = new Map<string, ToolHandler>();
    const fakeServer = {
      registerTool(name: string, _config: unknown, handler: ToolHandler) {
        registeredTools.set(name, handler);
      },
    } as unknown as McpServer;
    registerPageTools(fakeServer);

    const createPageTool = registeredTools.get('create_page');
    assert.ok(createPageTool, 'create_page MCP tool should be registered');

    const mcpRes = await traceAllQueries(() =>
      createPageTool(
        {
          title: 'Guide',
          spaceId: wildcardSpace.id,
          content: 'MCP guide',
        },
        {
          http: {
            authInfo: {
              token: rawKey,
              clientId: insertedKey.id,
              scopes: ['nogaps:read', 'nogaps:write'],
              extra: {
                workspaceId: ws.id,
                userId: owner.id,
                userName: owner.name ?? 'Owner',
                userEmail: owner.email,
                keyId: insertedKey.id,
                userRole: 'owner',
              },
            },
          },
        }
      )
    );
    assert.equal(mcpRes.result.isError, undefined);
    const mcpPage = JSON.parse(mcpRes.result.content[0]!.text) as {
      filePath: string;
    };
    assert.equal(mcpPage.filePath, 'team_100%/guide-5.md');
    assertNoUnscopedWorkspaceFilePathScan(mcpRes.trace.txSqlStatements);
  });

  it('resolves multi-suffix rename collisions in pageRouter.update with a single prefix query', async () => {
    const owner = await createTestUser('rename');
    const { ws } = await createTestWorkspace(owner.id);
    const caller = makeCaller(owner);

    const space = await caller.space.create({
      workspaceId: ws.id,
      name: 'Docs',
      slug: 'docs',
      visibility: 'open',
    });

    // Seed 12 colliding paths (including soft-deleted ones)
    await adminDb.insert(pages).values([
      {
        workspaceId: ws.id,
        spaceId: space.id,
        filePath: 'docs/target.md',
        title: 'Target',
      },
      ...Array.from({ length: 11 }, (_, idx) => ({
        workspaceId: ws.id,
        spaceId: space.id,
        filePath: `docs/target-${idx + 2}.md`,
        title: 'Target',
        deletedAt: idx % 3 === 0 ? new Date() : null,
      })),
    ]);

    const sourcePage = await caller.page.create({
      workspaceId: ws.id,
      spaceId: space.id,
      title: 'Original Page',
      content: 'Body',
    });

    const renameRes = await traceAllQueries(() =>
      caller.page.update({
        workspaceId: ws.id,
        pageId: sourcePage.id,
        title: 'Target',
        content: 'Updated body',
      })
    );

    assert.equal(renameRes.result.filePath, 'docs/target-13.md');
    assertNoUnscopedWorkspaceFilePathScan(renameRes.trace.txSqlStatements);

    // Count prefix-lookup SELECTs on pages.file_path: must be exactly 1 (not 12!)
    const filePathLookups = renameRes.trace.txSqlStatements.filter((s) =>
      s.toLowerCase().includes('select "file_path" from "pages"')
    );
    assert.equal(
      filePathLookups.length,
      1,
      `Expected 1 prefix lookup query for 12 collisions, got ${filePathLookups.length}`
    );

    // Verify slug history recorded the old path
    const historyRows = await adminDb
      .select()
      .from(pageSlugHistory)
      .where(
        and(
          eq(pageSlugHistory.workspaceId, ws.id),
          eq(pageSlugHistory.oldFilePath, 'docs/original-page.md')
        )
      );
    assert.equal(historyRows.length, 1);
    assert.equal(historyRows[0]!.pageId, sourcePage.id);
  });

  it('executes constant SQL statements and 1 adminDb revalidation query on cross-space subtree moves', async () => {
    const owner = await createTestUser('move');
    const { ws, gitRepoPath } = await createTestWorkspace(owner.id);
    const caller = makeCaller(owner);

    const srcSpace = await caller.space.create({
      workspaceId: ws.id,
      name: 'Source Space',
      slug: 'source-space',
      visibility: 'open',
    });
    const dstSpace = await caller.space.create({
      workspaceId: ws.id,
      name: 'Target Space',
      slug: 'target-space',
      visibility: 'open',
    });

    // Seed an active + soft-deleted collision in dstSpace
    await adminDb.insert(pages).values([
      {
        workspaceId: ws.id,
        spaceId: dstSpace.id,
        filePath: 'target-space/sub-root.md',
        title: 'Existing',
      },
      {
        workspaceId: ws.id,
        spaceId: dstSpace.id,
        filePath: 'target-space/sub-root-2.md',
        title: 'Deleted',
        deletedAt: new Date(),
      },
    ]);

    const storage = createStorageBackend({
      type: 'git',
      repoPath: gitRepoPath,
    });

    async function buildSubtree(prefix: string, childCount: number) {
      const root = await caller.page.create({
        workspaceId: ws.id,
        spaceId: srcSpace.id,
        title: `${prefix} Root`,
        content: 'Root content',
      });
      const all = [root];
      let parentId = root.id;
      for (let i = 1; i <= childCount; i++) {
        const child = await caller.page.create({
          workspaceId: ws.id,
          spaceId: srcSpace.id,
          parentPageId: parentId,
          title: `${prefix} Child ${i}`,
          content: `Child ${i}`,
        });
        all.push(child);
        if (i % 2 === 1) parentId = child.id;
      }

      // Attach 1 file and 1 published share link to each page in the subtree
      for (const p of all) {
        const attPath = `${srcSpace.gitPath}/.attachments/${p.id}/diagram.png`;
        await storage.writeFile(attPath, Buffer.from('png-bytes'), {
          authorId: owner.id,
          authorName: owner.name ?? 'Owner',
          authorEmail: owner.email,
          message: 'Add attachment',
        });
        await adminDb.insert(attachments).values({
          workspaceId: ws.id,
          pageId: p.id,
          filePath: attPath,
          filename: 'diagram.png',
          mimeType: 'image/png',
          sizeBytes: BigInt(9),
          uploadedBy: owner.id,
        });
        await adminDb.insert(shareLinks).values({
          workspaceId: ws.id,
          pageId: p.id,
          token: `tok-${randomUUID()}`,
          mode: 'published',
          publishedSlug: `${ws.slug}/${p.id.slice(0, 8)}`,
          scope: 'page',
          createdBy: owner.id,
        });
      }

      return { root, all };
    }

    // Small subtree: 2 pages (root + 1 child)
    const small = await buildSubtree('Sub', 1);
    const smallMove = await traceAllQueries(() =>
      caller.page.move({
        workspaceId: ws.id,
        pageId: small.root.id,
        spaceId: dstSpace.id,
      })
    );

    // Larger subtree: 6 pages (root + 5 descendants)
    const large = await buildSubtree('Big', 5);
    const largeMove = await traceAllQueries(() =>
      caller.page.move({
        workspaceId: ws.id,
        pageId: large.root.id,
        spaceId: dstSpace.id,
      })
    );

    // Verify prefix-scoped lookup (never full workspace scan)
    assertNoUnscopedWorkspaceFilePathScan(smallMove.trace.txSqlStatements);
    assertNoUnscopedWorkspaceFilePathScan(largeMove.trace.txSqlStatements);

    // Verify constant SQL statement count inside withWorkspace regardless of subtree size (2 vs 6 pages)
    assert.equal(
      largeMove.trace.txSqlStatements.length,
      smallMove.trace.txSqlStatements.length,
      `Expected constant SQL count for 2-page (${smallMove.trace.txSqlStatements.length}) and 6-page (${largeMove.trace.txSqlStatements.length}) moves`
    );

    // Verify exactly 1 adminDb revalidation query against share_links for all 6 moved pages
    const largeRevalQueries = largeMove.trace.adminSqlStatements.filter((s) =>
      s.toLowerCase().includes('from "share_links"')
    );
    assert.equal(
      largeRevalQueries.length,
      1,
      `Expected 1 batched share_links revalidation query, got ${largeRevalQueries.length}`
    );

    // Verify deduplication respected both active and soft-deleted collisions in target space
    assert.equal(smallMove.result.filePath, 'target-space/sub-root-3.md');

    // Verify all 6 pages, slug history, and attachments in large subtree were updated
    const largeIds = large.all.map((p) => p.id);
    const updatedPages = await adminDb
      .select()
      .from(pages)
      .where(inArray(pages.id, largeIds));
    assert.equal(updatedPages.length, 6);
    for (const p of updatedPages) {
      assert.equal(p.spaceId, dstSpace.id);
      assert.ok(
        p.filePath.startsWith('target-space/'),
        `Expected target-space/ path, got ${p.filePath}`
      );
      assert.equal(await storage.fileExists(p.filePath), true);
    }

    const updatedAttachments = await adminDb
      .select()
      .from(attachments)
      .where(inArray(attachments.pageId, largeIds));
    assert.equal(updatedAttachments.length, 6);
    for (const att of updatedAttachments) {
      assert.ok(
        att.filePath.startsWith(`target-space/.attachments/${att.pageId}/`),
        `Expected moved attachment path, got ${att.filePath}`
      );
      assert.equal(await storage.fileExists(att.filePath), true);
    }

    const slugHistoryRows = await adminDb
      .select()
      .from(pageSlugHistory)
      .where(inArray(pageSlugHistory.pageId, largeIds));
    assert.equal(slugHistoryRows.length, 6);

    // Direct test of revalidatePublishedSlugsForPages with empty & multi-ID arrays
    const emptyReval = await traceAllQueries(() =>
      revalidatePublishedSlugsForPages([])
    );
    assert.equal(emptyReval.trace.adminSqlStatements.length, 0);

    const batchReval = await traceAllQueries(() =>
      revalidatePublishedSlugsForPages(largeIds)
    );
    assert.equal(batchReval.trace.adminSqlStatements.length, 1);
  });
});
