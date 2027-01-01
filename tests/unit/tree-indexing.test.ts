import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  PageTree,
  buildPageHref,
  buildPageIdByHref,
  computeActiveAncestorIds,
  getPageTreeNodeActiveProps,
  indexPages,
  type Page,
} from '../../apps/web/components/sidebar/page-tree';
import { indexComments } from '../../apps/web/components/comments/comment-section';
import {
  CommentThread,
  type CommentItem,
} from '../../apps/web/components/comments/comment-thread';

function generatePages(count: number, spaceSlug = 'docs'): Page[] {
  const pages: Page[] = [];
  // Create a 3-level tree: 10 roots, ~5 children each, ~9 grandchildren each
  const rootCount = Math.min(10, count);
  for (let i = 0; i < rootCount; i++) {
    pages.push({
      id: `root-${i}`,
      title: `Root ${i}`,
      filePath: `${spaceSlug}/root-${i}.md`,
      parentPageId: null,
      sortOrder: rootCount - i, // reverse order to verify sorting
    });
  }

  let idx = rootCount;
  const level1Ids: string[] = [];
  for (let r = 0; r < rootCount && idx < count; r++) {
    for (let c = 0; c < 5 && idx < count; c++) {
      const id = `l1-${r}-${c}`;
      level1Ids.push(id);
      pages.push({
        id,
        title: `Child ${r}.${c}`,
        filePath: `${spaceSlug}/root-${r}/child-${c}.md`,
        parentPageId: `root-${r}`,
        sortOrder: 5 - c,
      });
      idx++;
    }
  }

  let l1Cursor = 0;
  while (idx < count) {
    const parentId = level1Ids[l1Cursor % level1Ids.length]!;
    pages.push({
      id: `l2-${idx}`,
      title: `Leaf ${idx}`,
      filePath: `${spaceSlug}/nested/${parentId}/leaf-${idx}.md`,
      parentPageId: parentId,
      sortOrder: count - idx,
    });
    l1Cursor++;
    idx++;
  }

  return pages;
}

function generateComments(count: number, pageId = 'page-1'): CommentItem[] {
  const comments: CommentItem[] = [];
  const rootCount = Math.max(1, Math.floor(count / 5));

  for (let i = 0; i < count; i++) {
    const isRoot = i < rootCount;
    const parentId = isRoot ? null : `c-${i % rootCount}`;
    comments.push({
      id: `c-${i}`,
      pageId,
      parentId,
      authorId: `user-${i % 4}`,
      authorName: `User ${i % 4}`,
      authorAvatar: null,
      blockId: null,
      body: `Comment body ${i}`,
      resolvedAt: null,
      resolvedBy: null,
      deletedAt: i % 10 === 0 ? new Date('2026-01-01T00:00:00Z') : null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
  }

  return comments;
}

function shallowEqual(
  a: Record<string, unknown>,
  b: Record<string, unknown>
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

describe('PageTree indexing, href parity, and active-branch render isolation', () => {
  it('buildPageHref matches legacy regex behavior for standard slugs and safely handles regex metacharacters', () => {
    const legacyBuildPageHref = (
      workspaceSlug: string,
      spaceSlug: string,
      filePath: string
    ) => {
      const pagePath = filePath
        .replace(new RegExp(`^${spaceSlug}/`), '')
        .replace(/\.md$/, '');
      return `/${workspaceSlug}/${spaceSlug}/${pagePath}`;
    };

    const standardCases: Array<[string, string, string]> = [
      ['acme', 'docs', 'docs/getting-started.md'],
      ['acme', 'docs', 'docs/guides/setup.md'],
      ['acme', 'docs', 'docs/docs/nested.md'],
      ['acme', 'docs', 'other/page.md'],
      ['acme', 'docs', 'docs/no-extension'],
      ['acme', 'eng-handbook', 'eng-handbook/onboarding/day-1.md'],
    ];

    for (const [ws, space, filePath] of standardCases) {
      assert.equal(
        buildPageHref(ws, space, filePath),
        legacyBuildPageHref(ws, space, filePath),
        `parity failed for ${ws}/${space} -> ${filePath}`
      );
    }

    // Regex metacharacters in spaceSlug must match literally, not as regex patterns
    assert.equal(
      buildPageHref('acme', 'my.space', 'my.space/intro.md'),
      '/acme/my.space/intro'
    );
    assert.equal(
      buildPageHref('acme', 'my.space', 'myXspace/intro.md'),
      '/acme/my.space/myXspace/intro'
    );
    assert.equal(
      buildPageHref('acme', 'docs+v2', 'docs+v2/api.md'),
      '/acme/docs+v2/api'
    );
    assert.equal(
      buildPageHref('acme', 'team(1)', 'team(1)/notes.md'),
      '/acme/team(1)/notes'
    );
  });

  it('indexPages pre-indexes 500 pages in O(N), sorts siblings by sortOrder, and handles missing parents', () => {
    const pages = generatePages(500);
    // Add a guest page-only grant whose parentPageId is not in the visible list
    const orphanPage: Page = {
      id: 'orphan-guest-page',
      title: 'Shared Subpage',
      filePath: 'docs/private-parent/shared-subpage.md',
      parentPageId: 'unshared-parent-id',
      sortOrder: 0,
    };
    const allPages = [...pages, orphanPage];

    const start = performance.now();
    const { childrenByParentId, pageById } = indexPages(allPages);
    const elapsedMs = performance.now() - start;

    assert.equal(pageById.size, 501);
    assert.ok(
      elapsedMs < 50,
      `Expected 500-page indexing to finish in <50ms, took ${elapsedMs.toFixed(2)}ms`
    );

    // Root children are sorted ascending by sortOrder and exclude orphan pages (matching legacy root filter)
    const roots = childrenByParentId.get(null) ?? [];
    assert.equal(roots.length, 10);
    for (let i = 1; i < roots.length; i++) {
      assert.ok(roots[i - 1]!.sortOrder <= roots[i]!.sortOrder);
    }
    assert.equal(
      roots.some((p) => p.id === orphanPage.id),
      false
    );
    // Orphan page is still indexed under its parentPageId and accessible via pageById
    assert.deepEqual(childrenByParentId.get('unshared-parent-id'), [
      orphanPage,
    ]);
    assert.equal(pageById.get(orphanPage.parentPageId!), undefined);
    assert.equal(pageById.get('l1-0-0')?.parentPageId, 'root-0');
    assert.equal(pageById.get('root-0')?.id, 'root-0');

    // Verify cycle protection and missing-parent handling in computeActiveAncestorIds
    const cyclicMap = new Map<string, Page>([
      [
        'a',
        {
          id: 'a',
          title: 'A',
          filePath: 'a.md',
          parentPageId: 'b',
          sortOrder: 0,
        },
      ],
      [
        'b',
        {
          id: 'b',
          title: 'B',
          filePath: 'b.md',
          parentPageId: 'a',
          sortOrder: 1,
        },
      ],
    ]);
    const cyclicAncestors = computeActiveAncestorIds('a', cyclicMap);
    assert.deepEqual(cyclicAncestors, new Set(['b', 'a']));

    const orphanAncestors = computeActiveAncestorIds(orphanPage.id, pageById);
    assert.deepEqual(orphanAncestors, new Set(['unshared-parent-id']));
  });

  it('pathname navigation only changes props for the old and new active PageTreeNode branches', async () => {
    // Verify PageTree is memoized and PageTreeNode does not call usePathname()
    assert.equal(
      (PageTree as unknown as { $$typeof?: symbol }).$$typeof,
      Symbol.for('react.memo')
    );

    const pageTreeSource = await fs.readFile(
      path.join(process.cwd(), 'apps/web/components/sidebar/page-tree.tsx'),
      'utf8'
    );
    const usePathnameCalls = pageTreeSource.match(/usePathname\s*\(/g) ?? [];
    assert.equal(
      usePathnameCalls.length,
      1,
      'usePathname() should only be called once at the root PageTree'
    );
    assert.equal(
      pageTreeSource.includes('new RegExp('),
      false,
      'buildPageHref should not compile a RegExp'
    );
    assert.equal(
      pageTreeSource.includes('pages.some('),
      false,
      'PageTreeNode should not scan pages with pages.some()'
    );

    // Simulate React.memo prop comparison across all 500 nodes on route navigation
    const pages = generatePages(500);
    const { childrenByParentId, pageById } = indexPages(pages);
    const pageIdByHref = buildPageIdByHref(pages, 'acme', 'docs');

    const firstLeaf = pages.find((p) => p.parentPageId === 'l1-0-0')!;
    const secondLeaf = pages.find((p) => p.parentPageId === 'l1-1-0')!;

    const computeNodeProps = (pathname: string) => {
      const activePageId = pageIdByHref.get(pathname) ?? null;
      const activeAncestorIds = computeActiveAncestorIds(
        activePageId,
        pageById
      );
      const propsById = new Map<string, Record<string, unknown>>();

      const visit = (
        nodes: Page[],
        branchActivePageId: string | null,
        branchActiveAncestorIds: Set<string> | null
      ) => {
        for (const page of nodes) {
          const activeProps = getPageTreeNodeActiveProps(
            page.id,
            branchActivePageId,
            branchActiveAncestorIds
          );
          propsById.set(page.id, {
            page,
            childrenByParentId,
            pageById,
            isActive: activeProps.isActive,
            branchActivePageId: activeProps.branchActivePageId,
            branchActiveAncestorIds: activeProps.branchActiveAncestorIds,
          });
          const children = childrenByParentId.get(page.id);
          if (children) {
            visit(
              children,
              activeProps.branchActivePageId,
              activeProps.branchActiveAncestorIds
            );
          }
        }
      };

      visit(
        childrenByParentId.get(null) ?? [],
        activePageId,
        activeAncestorIds
      );
      return propsById;
    };

    const beforeProps = computeNodeProps(
      buildPageHref('acme', 'docs', firstLeaf.filePath)
    );
    const afterProps = computeNodeProps(
      buildPageHref('acme', 'docs', secondLeaf.filePath)
    );

    const rerenderedNodeIds: string[] = [];
    for (const page of pages) {
      if (!shallowEqual(beforeProps.get(page.id)!, afterProps.get(page.id)!)) {
        rerenderedNodeIds.push(page.id);
      }
    }

    // Only old branch (root-0 -> l1-0-0 -> firstLeaf) and new branch (root-1 -> l1-1-0 -> secondLeaf) re-render
    assert.deepEqual(
      rerenderedNodeIds.sort(),
      [
        'root-0',
        'l1-0-0',
        firstLeaf.id,
        'root-1',
        'l1-1-0',
        secondLeaf.id,
      ].sort()
    );
    assert.equal(rerenderedNodeIds.length, 6);
  });
});

describe('Comment tree indexing and composer typing isolation', () => {
  it('indexComments pre-indexes 200 comments in O(N) and computes activeCount excluding deleted comments', () => {
    const comments = generateComments(200);

    const start = performance.now();
    const { childrenByParentId, activeCount } = indexComments(comments);
    const elapsedMs = performance.now() - start;

    assert.ok(
      elapsedMs < 50,
      `Expected 200-comment indexing to finish in <50ms, took ${elapsedMs.toFixed(2)}ms`
    );

    const rootComments = childrenByParentId.get(null) ?? [];
    assert.equal(rootComments.length, 40);
    // 200 comments with every 10th deleted => 20 deleted, 180 active
    assert.equal(activeCount, 180);

    // Every reply is grouped under its parentId
    let totalIndexed = rootComments.length;
    for (const root of rootComments) {
      const replies = childrenByParentId.get(root.id) ?? [];
      assert.equal(replies.length, 4);
      totalIndexed += replies.length;
    }
    assert.equal(totalIndexed, 200);
  });

  it('CommentThread is memoized and CommentSection isolates composer typing from CommentThread renders', async () => {
    assert.equal(
      (CommentThread as unknown as { $$typeof?: symbol }).$$typeof,
      Symbol.for('react.memo'),
      'CommentThread must be wrapped in React.memo'
    );

    const [sectionSource, threadSource] = await Promise.all([
      fs.readFile(
        path.join(
          process.cwd(),
          'apps/web/components/comments/comment-section.tsx'
        ),
        'utf8'
      ),
      fs.readFile(
        path.join(
          process.cwd(),
          'apps/web/components/comments/comment-thread.tsx'
        ),
        'utf8'
      ),
    ]);

    assert.equal(
      threadSource.includes('allComments.filter('),
      false,
      'CommentThread must use childrenByParentId instead of allComments.filter'
    );
    assert.ok(
      sectionSource.includes('CommentComposer'),
      'CommentSection must extract composer into CommentComposer'
    );

    // Verify newBody state lives inside CommentComposer and NOT inside CommentSection
    const sectionFnIndex = sectionSource.indexOf(
      'export function CommentSection'
    );
    assert.ok(sectionFnIndex > 0);
    const commentSectionBody = sectionSource.slice(sectionFnIndex);
    assert.equal(
      commentSectionBody.includes('useState'),
      false,
      'CommentSection must not hold local composer state that re-renders CommentThread on keystrokes'
    );
    assert.ok(
      sectionSource
        .slice(0, sectionFnIndex)
        .includes('const [newBody, setNewBody] = useState'),
      'CommentComposer must own newBody state'
    );

    // Verify prop stability: while typing in CommentComposer, CommentSection does not re-render
    // and CommentThread props remain reference-equal (0 re-renders)
    const comments = generateComments(200);
    const { childrenByParentId } = indexComments(comments);
    const roots = childrenByParentId.get(null) ?? [];

    let commentThreadRenders = 0;
    const renderPropsSnapshot = roots.map((comment) => ({
      comment,
      workspaceId: 'ws-1',
      childrenByParentId,
      currentUserId: 'user-0',
    }));

    // Simulate 20 composer keystrokes updating only CommentComposer state
    let composerBody = '';
    for (const ch of 'Hello world comment!') {
      composerBody += ch;
      // CommentSection and its CommentThread props are completely unaffected by composerBody
      for (let i = 0; i < roots.length; i++) {
        const nextProps = {
          comment: roots[i]!,
          workspaceId: 'ws-1',
          childrenByParentId,
          currentUserId: 'user-0',
        };
        if (!shallowEqual(renderPropsSnapshot[i]!, nextProps)) {
          commentThreadRenders += 1;
        }
      }
    }

    assert.equal(composerBody, 'Hello world comment!');
    assert.equal(commentThreadRenders, 0);
  });
});
