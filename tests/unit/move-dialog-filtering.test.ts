import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  filterEligibleMovePages,
  type MovePageInput,
  type MoveSpaceOption,
} from '../../apps/web/components/search-dialog';

describe('Move dialog filtering and descendant exclusion', () => {
  const spaces: MoveSpaceOption[] = [
    { id: 'space-eng', name: 'Engineering' },
    { id: 'space-ops', name: 'Operations' },
    { id: 'space-empty', name: 'Empty Space' },
  ];

  const basePagesBySpaceId: Record<string, MovePageInput[]> = {
    'space-eng': [
      {
        id: 'root',
        title: 'Architecture',
        filePath: 'eng/architecture.md',
        parentPageId: null,
      },
      {
        id: 'child-1',
        title: 'Backend Guide',
        filePath: 'eng/architecture/backend.md',
        parentPageId: 'root',
      },
      {
        id: 'grandchild-1',
        title: 'Database Migrations',
        filePath: 'eng/architecture/backend/migrations.md',
        parentPageId: 'child-1',
      },
      {
        id: 'sibling',
        title: 'Frontend Guide',
        filePath: 'eng/frontend.md',
        parentPageId: null,
      },
    ],
    'space-ops': [
      {
        id: 'ops-runbook',
        title: 'Incident Runbook',
        filePath: 'ops/runbook.md',
        parentPageId: null,
      },
    ],
  };

  it('excludes the moving page and all nested descendants while preserving ancestors, siblings, and other spaces', () => {
    const result = filterEligibleMovePages({
      editableSpaces: spaces,
      pagesBySpaceId: basePagesBySpaceId,
      movingPageId: 'child-1',
      query: '',
    });

    assert.deepEqual(
      result.map((p) => p.id),
      ['root', 'sibling', 'ops-runbook']
    );
    assert.deepEqual(
      result.map((p) => p.spaceName),
      ['Engineering', 'Engineering', 'Operations']
    );
  });

  it('handles cyclic parentPageId graphs without infinite loops', () => {
    const cyclicPages: Record<string, MovePageInput[]> = {
      'space-eng': [
        {
          id: 'cycle-a',
          title: 'Cycle A',
          filePath: 'eng/a.md',
          parentPageId: 'cycle-c',
        },
        {
          id: 'cycle-b',
          title: 'Cycle B',
          filePath: 'eng/b.md',
          parentPageId: 'cycle-a',
        },
        {
          id: 'cycle-c',
          title: 'Cycle C',
          filePath: 'eng/c.md',
          parentPageId: 'cycle-b',
        },
        {
          id: 'self-loop',
          title: 'Self Loop',
          filePath: 'eng/self.md',
          parentPageId: 'self-loop',
        },
        {
          id: 'unrelated',
          title: 'Unrelated Page',
          filePath: 'eng/unrelated.md',
          parentPageId: null,
        },
      ],
    };

    const resultFromCycle = filterEligibleMovePages({
      editableSpaces: [{ id: 'space-eng', name: 'Engineering' }],
      pagesBySpaceId: cyclicPages,
      movingPageId: 'cycle-a',
      query: '',
    });
    assert.deepEqual(
      resultFromCycle.map((p) => p.id),
      ['self-loop', 'unrelated']
    );

    const resultFromSelfLoop = filterEligibleMovePages({
      editableSpaces: [{ id: 'space-eng', name: 'Engineering' }],
      pagesBySpaceId: cyclicPages,
      movingPageId: 'self-loop',
      query: '',
    });
    assert.deepEqual(
      resultFromSelfLoop.map((p) => p.id),
      ['cycle-a', 'cycle-b', 'cycle-c', 'unrelated']
    );
  });

  it('filters eligible pages case-insensitively by page title or space name', () => {
    const byTitle = filterEligibleMovePages({
      editableSpaces: spaces,
      pagesBySpaceId: basePagesBySpaceId,
      movingPageId: 'child-1',
      query: '  frontend  ',
    });
    assert.deepEqual(
      byTitle.map((p) => p.id),
      ['sibling']
    );

    const bySpaceName = filterEligibleMovePages({
      editableSpaces: spaces,
      pagesBySpaceId: basePagesBySpaceId,
      movingPageId: 'child-1',
      query: 'OPERATIONS',
    });
    assert.deepEqual(
      bySpaceName.map((p) => p.id),
      ['ops-runbook']
    );

    // Excluded descendants are never returned even when their title matches
    const excludedMatch = filterEligibleMovePages({
      editableSpaces: spaces,
      pagesBySpaceId: basePagesBySpaceId,
      movingPageId: 'child-1',
      query: 'migrations',
    });
    assert.deepEqual(excludedMatch, []);
  });

  it('handles missing pagesBySpaceId or missing space entries safely', () => {
    assert.deepEqual(
      filterEligibleMovePages({
        editableSpaces: spaces,
        pagesBySpaceId: undefined,
        movingPageId: 'root',
        query: '',
      }),
      []
    );

    // space-empty is in editableSpaces but absent from basePagesBySpaceId
    const result = filterEligibleMovePages({
      editableSpaces: [{ id: 'space-empty', name: 'Empty Space' }],
      pagesBySpaceId: basePagesBySpaceId,
      movingPageId: null,
      query: '',
    });
    assert.deepEqual(result, []);
  });

  it('scales linearly O(D) when excluding a large descendant subtree', () => {
    const descendantCount = 15_000;
    const pages: MovePageInput[] = [];

    for (let i = 0; i < descendantCount; i++) {
      pages.push({
        id: `node-${i}`,
        title: `Node ${i}`,
        filePath: `eng/node-${i}.md`,
        parentPageId: i === 0 ? null : `node-${i - 1}`,
      });
    }
    pages.push({
      id: 'outside-target',
      title: 'Outside Target',
      filePath: 'eng/outside.md',
      parentPageId: null,
    });

    const start = performance.now();
    const eligible = filterEligibleMovePages({
      editableSpaces: [{ id: 'space-eng', name: 'Engineering' }],
      pagesBySpaceId: { 'space-eng': pages },
      movingPageId: 'node-0',
      query: '',
    });
    const elapsedMs = performance.now() - start;

    assert.deepEqual(
      eligible.map((p) => p.id),
      ['outside-target']
    );
    assert.ok(
      elapsedMs < 200,
      `Expected O(D) BFS over ${descendantCount} descendants to finish in <200ms, took ${elapsedMs.toFixed(2)}ms`
    );
  });

  it('search-dialog.tsx reuses workspace.bootstrap and avoids trpc.useQueries and queue.shift()', async () => {
    const source = await fs.readFile(
      path.join(process.cwd(), 'apps/web/components/search-dialog.tsx'),
      'utf8'
    );

    assert.ok(
      source.includes('trpc.workspace.bootstrap.useQuery'),
      'SearchDialog should reuse trpc.workspace.bootstrap.useQuery'
    );
    assert.equal(
      source.includes('trpc.useQueries'),
      false,
      'SearchDialog must not use trpc.useQueries per-space waterfall'
    );
    assert.equal(
      source.includes('trpc.space.list.useQuery'),
      false,
      'SearchDialog should read spaces from workspace.bootstrap instead of trpc.space.list'
    );
    assert.equal(
      source.includes('queue.shift('),
      false,
      'BFS descendant exclusion must use a head index pointer instead of queue.shift()'
    );
  });
});
