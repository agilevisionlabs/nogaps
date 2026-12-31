import './_env';

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLineStructure,
  extractOutline,
} from '../../apps/web/server/mcp/markdown-structure';
import { applyPagePatches } from '../../apps/web/server/mcp/patch';

describe('MCP Markdown structure (page_outline & page_grep)', () => {
  const sampleDoc = [
    '# Vendor Inventory',
    '',
    'Intro paragraph.',
    '',
    '## Infrastructure',
    '',
    '### Active Hosting',
    '',
    '| Vendor | Plan | Cost |',
    '| --- | :--- | ---: |',
    '| Hetzner | AX41-NVMe | EUR 162.75 |',
    '| OVH | Public Cloud \\| Backups | 265 PLN |',
    '',
    '```bash',
    '# Not a heading inside fenced code',
    '| not | a | table |',
    '```',
    '',
    '## Cancelled',
    '',
    '- Old vendor',
  ].join('\n');

  it('extracts nested heading outline with accurate 1-indexed line ranges and ignores code fences', () => {
    const outline = extractOutline(sampleDoc);
    assert.deepEqual(outline, [
      {
        level: 1,
        text: 'Vendor Inventory',
        headingPath: ['Vendor Inventory'],
        startLine: 1,
        endLine: 21,
      },
      {
        level: 2,
        text: 'Infrastructure',
        headingPath: ['Vendor Inventory', 'Infrastructure'],
        startLine: 5,
        endLine: 18,
      },
      {
        level: 3,
        text: 'Active Hosting',
        headingPath: ['Vendor Inventory', 'Infrastructure', 'Active Hosting'],
        startLine: 7,
        endLine: 18,
      },
      {
        level: 2,
        text: 'Cancelled',
        headingPath: ['Vendor Inventory', 'Cancelled'],
        startLine: 19,
        endLine: 21,
      },
    ]);
  });

  it('annotates GFM table rows with parsed column headers, heading paths, and escaped pipes', () => {
    const lines = sampleDoc.split('\n');
    const structure = buildLineStructure(lines);

    // Line 11 (index 10): Hetzner row
    assert.deepEqual(structure[10], {
      headingPath: ['Vendor Inventory', 'Infrastructure', 'Active Hosting'],
      tableRow: {
        Vendor: 'Hetzner',
        Plan: 'AX41-NVMe',
        Cost: 'EUR 162.75',
      },
    });

    // Line 12 (index 11): OVH row with escaped pipe
    assert.deepEqual(structure[11], {
      headingPath: ['Vendor Inventory', 'Infrastructure', 'Active Hosting'],
      tableRow: {
        Vendor: 'OVH',
        Plan: 'Public Cloud | Backups',
        Cost: '265 PLN',
      },
    });

    // Line 15 (index 14): comment inside ```bash code fence
    assert.deepEqual(structure[14], {
      headingPath: ['Vendor Inventory', 'Infrastructure', 'Active Hosting'],
      codeLanguage: 'bash',
    });

    // Line 21 (index 20): under Cancelled
    assert.deepEqual(structure[20], {
      headingPath: ['Vendor Inventory', 'Cancelled'],
    });
  });

  it('handles duplicate or empty table headers without overwriting columns', () => {
    const lines = [
      '| Name |  | Name |',
      '| --- | --- | --- |',
      '| A | B | C |',
    ];
    const structure = buildLineStructure(lines);
    assert.deepEqual(structure[2]?.tableRow, {
      Name: 'A',
      col_2: 'B',
      Name_2: 'C',
    });
  });
});

describe('MCP applyPagePatches (patch_page)', () => {
  it('applies sequential unique edits and deletions', () => {
    const initial = '| Hetzner | 162.75 |\n| OVH | 265 |\n| Old | 0 |';
    const result = applyPagePatches(initial, [
      { oldText: '| Hetzner | 162.75 |', newText: '| Hetzner | 4.50 |' },
      { oldText: '\n| Old | 0 |', newText: '' },
    ]);

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.replacements, 2);
      assert.equal(result.content, '| Hetzner | 4.50 |\n| OVH | 265 |');
    }
  });

  it('rejects ambiguous matches unless replaceAll is true', () => {
    const initial = 'foo bar\nfoo baz';

    const rejected = applyPagePatches(initial, [
      { oldText: 'foo', newText: 'qux' },
    ]);
    assert.equal(rejected.ok, false);
    if (!rejected.ok) {
      assert.match(rejected.error, /matched 2 occurrences/);
    }

    const replacedAll = applyPagePatches(initial, [
      { oldText: 'foo', newText: 'qux', replaceAll: true },
    ]);
    assert.equal(replacedAll.ok, true);
    if (replacedAll.ok) {
      assert.equal(replacedAll.replacements, 2);
      assert.equal(replacedAll.content, 'qux bar\nqux baz');
    }
  });

  it('fails atomically when any edit oldText is missing', () => {
    const result = applyPagePatches('hello world', [
      { oldText: 'hello', newText: 'hi' },
      { oldText: 'does-not-exist', newText: 'nope' },
    ]);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.match(result.error, /Edit #2.*not found/);
    }
  });
});
