import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DIFF_CONTEXT_LINES,
  buildCollapsedDiffSegments,
  buildDiffRows,
} from '../../apps/web/components/editor/revision-diff-hunks';

describe('revision diff hunk collapsing', () => {
  it('keeps unchanged blocks of 6 or fewer lines between changes uncollapsed', () => {
    const oldLines = [
      'old-start',
      'ctx-1',
      'ctx-2',
      'ctx-3',
      'ctx-4',
      'ctx-5',
      'ctx-6',
      'old-end',
    ];
    const newLines = [
      'new-start',
      'ctx-1',
      'ctx-2',
      'ctx-3',
      'ctx-4',
      'ctx-5',
      'ctx-6',
      'new-end',
    ];

    const rows = buildDiffRows(oldLines.join('\n'), newLines.join('\n'));
    const segments = buildCollapsedDiffSegments(rows, DIFF_CONTEXT_LINES);

    assert.equal(
      segments.some((s) => s.kind === 'collapsed'),
      false,
      '6 unchanged lines between changes should stay expanded (3 + 3 context)'
    );
    assert.equal(segments.length, rows.length);
  });

  it('collapses middle unchanged runs longer than 6 lines into a single expander with 3 lines of context on each side', () => {
    const unchanged = Array.from({ length: 10 }, (_, i) => `line-${i + 1}`);
    const oldContent = ['old-a', ...unchanged, 'old-b'].join('\n');
    const newContent = ['new-a', ...unchanged, 'new-b'].join('\n');

    const rows = buildDiffRows(oldContent, newContent);
    const segments = buildCollapsedDiffSegments(rows, DIFF_CONTEXT_LINES);

    const collapsed = segments.filter((s) => s.kind === 'collapsed');
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0]!.rows.length, 4);
    assert.deepEqual(
      collapsed[0]!.rows.map((r) => r.text),
      ['line-4', 'line-5', 'line-6', 'line-7']
    );
  });

  it('collapses leading and trailing unchanged runs outside the 3-line context window', () => {
    const leading = Array.from({ length: 8 }, (_, i) => `lead-${i + 1}`);
    const trailing = Array.from({ length: 21 }, (_, i) => `trail-${i + 1}`);
    const oldContent = [...leading, 'old-mid', ...trailing].join('\n');
    const newContent = [...leading, 'new-mid', ...trailing].join('\n');

    const rows = buildDiffRows(oldContent, newContent);
    const segments = buildCollapsedDiffSegments(rows, DIFF_CONTEXT_LINES);

    const collapsed = segments.filter((s) => s.kind === 'collapsed');
    assert.equal(collapsed.length, 2);

    // Leading: 8 unchanged lines -> 5 collapsed, 3 context lines before change
    assert.equal(collapsed[0]!.rows.length, 5);
    assert.deepEqual(
      collapsed[0]!.rows.map((r) => r.text),
      ['lead-1', 'lead-2', 'lead-3', 'lead-4', 'lead-5']
    );

    // Trailing: 21 unchanged lines -> 3 context lines after change, 18 collapsed
    assert.equal(collapsed[1]!.rows.length, 18);
    assert.equal(collapsed[1]!.rows[0]!.text, 'trail-4');
    assert.equal(collapsed[1]!.rows[17]!.text, 'trail-21');
  });

  it('keeps leading and trailing unchanged runs of 3 or fewer lines uncollapsed', () => {
    const oldContent = ['l1', 'l2', 'l3', 'old', 't1', 't2', 't3'].join('\n');
    const newContent = ['l1', 'l2', 'l3', 'new', 't1', 't2', 't3'].join('\n');

    const rows = buildDiffRows(oldContent, newContent);
    const segments = buildCollapsedDiffSegments(rows, DIFF_CONTEXT_LINES);

    assert.equal(
      segments.some((s) => s.kind === 'collapsed'),
      false
    );
  });

  it('handles diffs with no changes safely without collapsing', () => {
    const content = Array.from({ length: 12 }, (_, i) => `same-${i + 1}`).join(
      '\n'
    );
    const rows = buildDiffRows(content, content);
    const segments = buildCollapsedDiffSegments(rows, DIFF_CONTEXT_LINES);

    assert.equal(
      segments.some((s) => s.kind === 'collapsed'),
      false
    );
    assert.equal(segments.length, 12);
  });
});
