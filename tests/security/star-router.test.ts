import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { appRouter } from '@/server/routers/_app';
import { toggleStarredPageIds } from '@/lib/use-star-toggle';
import { userStars } from '../../packages/db/src/index';

describe('Starred pages schema, migration, optimistic cache helper, and router', () => {
  const repoRoot = path.resolve(process.cwd());

  it('exports userStars schema table with required columns and registers star router on appRouter', () => {
    assert.ok(userStars, 'userStars table must be exported from @nogaps/db');
    assert.ok(userStars.id);
    assert.ok(userStars.workspaceId);
    assert.ok(userStars.userId);
    assert.ok(userStars.pageId);
    assert.ok(userStars.sortOrder);
    assert.ok(userStars.createdAt);

    const procedures = appRouter._def.procedures as Record<string, unknown>;
    assert.ok(
      'star.toggle' in procedures,
      'appRouter must expose star.toggle mutation'
    );
  });

  it('0009_user_stars.sql migration enforces unique index, composite cascade FK, and RLS policy', async () => {
    const sql = await fs.readFile(
      path.join(repoRoot, 'packages/db/drizzle/0009_user_stars.sql'),
      'utf8'
    );
    const journalRaw = await fs.readFile(
      path.join(repoRoot, 'packages/db/drizzle/meta/_journal.json'),
      'utf8'
    );
    const journal = JSON.parse(journalRaw) as {
      entries: Array<{ tag: string }>;
    };

    assert.ok(
      journal.entries.some((entry) => entry.tag === '0009_user_stars'),
      '0009_user_stars must be registered in Drizzle _journal.json'
    );
    assert.match(
      sql,
      /CREATE UNIQUE INDEX IF NOT EXISTS "user_stars_workspace_user_page_idx"\s+ON "user_stars" \("workspace_id", "user_id", "page_id"\)/,
      'Migration must create unique index on (workspace_id, user_id, page_id)'
    );
    assert.match(
      sql,
      /FOREIGN KEY \("workspace_id", "page_id"\)\s+REFERENCES "public"\."pages" \("workspace_id", "id"\)\s+ON DELETE CASCADE/,
      'Migration must create composite cascade foreign key to pages(workspace_id, id)'
    );
    assert.match(
      sql,
      /ALTER TABLE "user_stars" ENABLE ROW LEVEL SECURITY/,
      'Migration must enable Row-Level Security on user_stars'
    );
    assert.match(
      sql,
      /CREATE POLICY workspace_isolation ON "user_stars"/,
      'Migration must create workspace_isolation RLS policy on user_stars'
    );
  });

  it('toggleStarredPageIds optimistically adds and removes page IDs without mutating the input', () => {
    const initial = ['p1', 'p2'];
    const added = toggleStarredPageIds(initial, 'p3');
    assert.deepEqual(added, ['p1', 'p2', 'p3']);
    assert.deepEqual(initial, ['p1', 'p2'], 'Must not mutate original array');

    const removed = toggleStarredPageIds(added, 'p2');
    assert.deepEqual(removed, ['p1', 'p3']);
  });

  it('starRouter enforces view_page access and filters by workspaceId and userId inside withWorkspace', async () => {
    const starRouterSrc = await fs.readFile(
      path.join(repoRoot, 'apps/web/server/routers/star.ts'),
      'utf8'
    );

    assert.ok(
      starRouterSrc.includes('workspaceProcedure'),
      'starRouter must use workspaceProcedure'
    );
    assert.ok(
      starRouterSrc.includes('withWorkspace(ctx.workspace.id'),
      'starRouter must run queries inside withWorkspace RLS transaction'
    );
    assert.ok(
      starRouterSrc.includes("action: 'view_page'"),
      'star.toggle must verify view_page access before writing'
    );
    assert.ok(
      starRouterSrc.includes('eq(userStars.userId, userId)'),
      'starRouter must filter user_stars by ctx.user.id'
    );
  });

  it('UI exposes Starred section above Spaces, TopBar star toggle, and role-independent PageTreeNode star toggle', async () => {
    const [sidebarSrc, pageTreeSrc, pageViewSrc] = await Promise.all([
      fs.readFile(
        path.join(repoRoot, 'apps/web/components/sidebar/index.tsx'),
        'utf8'
      ),
      fs.readFile(
        path.join(repoRoot, 'apps/web/components/sidebar/page-tree.tsx'),
        'utf8'
      ),
      fs.readFile(
        path.join(
          repoRoot,
          'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
        ),
        'utf8'
      ),
    ]);

    const starredNavIndex = sidebarSrc.indexOf('aria-label="Starred pages"');
    const spacesNavIndex = sidebarSrc.indexOf('aria-label="Spaces"');
    assert.ok(
      starredNavIndex !== -1 &&
        spacesNavIndex !== -1 &&
        starredNavIndex < spacesNavIndex,
      'Sidebar must render Starred pages nav above Spaces nav'
    );

    const starToggleGuardIndex = pageTreeSrc.indexOf(
      '{!renaming && !isItemPending && onToggleStar && ('
    );
    const starButtonIndex = pageTreeSrc.indexOf('aria-pressed={isStarred}');
    const editMenuCommentIndex = pageTreeSrc.indexOf(
      '{/* Three-dots context menu (editors/admins only) */}'
    );
    const editMenuIndex =
      editMenuCommentIndex === -1
        ? -1
        : pageTreeSrc.indexOf(
            '{canEdit && !renaming && !isItemPending && (',
            editMenuCommentIndex
          );
    assert.ok(
      starToggleGuardIndex !== -1 &&
        starButtonIndex !== -1 &&
        editMenuIndex !== -1 &&
        starToggleGuardIndex < starButtonIndex &&
        starButtonIndex < editMenuIndex,
      'PageTreeNode must render star toggle outside the canEdit guard so viewers and guests can star pages'
    );

    assert.ok(
      pageViewSrc.includes(
        "aria-label={isStarred ? 'Unstar page' : 'Star page'}"
      ),
      'TopBar must render an accessible Star/Unstar button'
    );
  });
});
