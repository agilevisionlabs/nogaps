import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_EDITOR_FORMATTING_STATE,
  areFormattingStatesEqual,
  findTableCellSelection,
  readEditorFormattingState,
  type EditorFormattingState,
} from '../../apps/web/components/editor/formatting-state';

interface MockMark {
  type: { name: string };
  attrs?: Record<string, unknown>;
}

interface MockMarkType {
  name: string;
  isInSet: (marks: readonly MockMark[]) => MockMark | undefined;
}

interface MockNode {
  type: { name: string };
  attrs?: Record<string, unknown>;
}

type MockMarkInput = string | { name: string; attrs?: Record<string, unknown> };

function toMockMark(input: MockMarkInput): MockMark {
  return typeof input === 'string'
    ? { type: { name: input } }
    : { type: { name: input.name }, attrs: input.attrs };
}

function makeMarkType(name: string): MockMarkType {
  return {
    name,
    isInSet(marks) {
      return marks.find((m) => m.type.name === name);
    },
  };
}

function createMockEditorState(options: {
  ancestors?: MockNode[];
  ancestorIndices?: number[];
  empty?: boolean;
  from?: number;
  to?: number;
  pos?: number;
  selectionNode?: MockNode;
  cursorMarks?: MockMarkInput[];
  storedMarks?: MockMarkInput[] | null;
  rangeMarks?: MockMarkInput[];
}) {
  const markNames = [
    'strong',
    'emphasis',
    'strike_through',
    'inlineCode',
    'link',
  ];
  const marksSchema: Record<string, MockMarkType> = {};
  for (const name of markNames) {
    marksSchema[name] = makeMarkType(name);
  }

  const ancestors = options.ancestors ?? [{ type: { name: 'paragraph' } }];
  const ancestorIndices = options.ancestorIndices ?? [];
  const cursorMarks = (options.cursorMarks ?? []).map(toMockMark);
  const storedMarks =
    options.storedMarks === undefined || options.storedMarks === null
      ? null
      : options.storedMarks.map(toMockMark);
  const rangeMarkObjs = (options.rangeMarks ?? []).map(toMockMark);
  const rangeMarkNames = new Set(rangeMarkObjs.map((m) => m.type.name));

  return {
    schema: { marks: marksSchema },
    storedMarks,
    selection: {
      empty: options.empty ?? true,
      from: options.from ?? 1,
      to: options.to ?? (options.empty === false ? 5 : 1),
      node: options.selectionNode,
      $from: {
        pos: options.pos ?? options.from ?? 1,
        depth: ancestors.length,
        node(depth: number) {
          // ProseMirror depth 1 is outermost, depth === ancestors.length is innermost
          return ancestors[depth - 1];
        },
        index(depth: number) {
          return ancestorIndices[depth] ?? 0;
        },
        marks() {
          return cursorMarks;
        },
      },
    },
    doc: {
      rangeHasMark(_from: number, _to: number, markType: MockMarkType) {
        return rangeMarkNames.has(markType.name);
      },
      nodesBetween(
        _from: number,
        _to: number,
        callback: (node: { isInline: boolean; marks: MockMark[] }) => unknown
      ) {
        if (rangeMarkObjs.length > 0) {
          callback({ isInline: true, marks: rangeMarkObjs });
        }
      },
    },
  } as unknown as Parameters<typeof readEditorFormattingState>[0];
}

describe('editor formatting-state helpers', () => {
  it('returns default body state for plain paragraph cursor', () => {
    const state = createMockEditorState({});
    assert.deepEqual(
      readEditorFormattingState(state),
      DEFAULT_EDITOR_FORMATTING_STATE
    );
  });

  it('detects heading levels 1, 2, and 3, code blocks, and falls back to body for deeper headings', () => {
    const h1 = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'heading' }, attrs: { level: 1 } }],
      })
    );
    assert.equal(h1.blockType, 'h1');

    const h2 = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'heading' }, attrs: { level: 2 } }],
      })
    );
    assert.equal(h2.blockType, 'h2');

    const h3 = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'heading' }, attrs: { level: 3 } }],
      })
    );
    assert.equal(h3.blockType, 'h3');

    const h4 = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'heading' }, attrs: { level: 4 } }],
      })
    );
    assert.equal(h4.blockType, 'body');

    const codeBlock = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'code_block' } }],
      })
    );
    assert.equal(codeBlock.blockType, 'code_block');
  });

  it('detects active marks, inline code, and linkHref at collapsed cursor and respects explicit empty storedMarks', () => {
    const activeAtCursor = readEditorFormattingState(
      createMockEditorState({
        cursorMarks: [
          'strong',
          'inlineCode',
          { name: 'link', attrs: { href: './deployment-runbook.md' } },
        ],
      })
    );
    assert.equal(activeAtCursor.strong, true);
    assert.equal(activeAtCursor.emphasis, false);
    assert.equal(activeAtCursor.strike_through, false);
    assert.equal(activeAtCursor.inline_code, true);
    assert.equal(activeAtCursor.link, true);
    assert.equal(activeAtCursor.linkHref, './deployment-runbook.md');

    // Toggling off bold/link sets storedMarks = [] even while cursor sits inside marked text
    const clearedStoredMarks = readEditorFormattingState(
      createMockEditorState({
        cursorMarks: [
          'strong',
          'inlineCode',
          { name: 'link', attrs: { href: './deployment-runbook.md' } },
        ],
        storedMarks: [],
      })
    );
    assert.equal(clearedStoredMarks.strong, false);
    assert.equal(clearedStoredMarks.inline_code, false);
    assert.equal(clearedStoredMarks.link, false);
    assert.equal(clearedStoredMarks.linkHref, null);

    // Toggling on emphasis sets storedMarks = ['emphasis']
    const addedStoredMarks = readEditorFormattingState(
      createMockEditorState({
        cursorMarks: [],
        storedMarks: ['emphasis', 'strike_through', 'inlineCode'],
      })
    );
    assert.equal(addedStoredMarks.emphasis, true);
    assert.equal(addedStoredMarks.strike_through, true);
    assert.equal(addedStoredMarks.inline_code, true);
  });

  it('detects active marks and linkHref across non-empty range selections', () => {
    const rangeState = readEditorFormattingState(
      createMockEditorState({
        empty: false,
        from: 2,
        to: 10,
        cursorMarks: [],
        rangeMarks: [
          'strong',
          'emphasis',
          'inlineCode',
          { name: 'link', attrs: { href: 'https://example.com/docs' } },
        ],
      })
    );
    assert.equal(rangeState.strong, true);
    assert.equal(rangeState.emphasis, true);
    assert.equal(rangeState.strike_through, false);
    assert.equal(rangeState.inline_code, true);
    assert.equal(rangeState.link, true);
    assert.equal(rangeState.linkHref, 'https://example.com/docs');
  });

  it('detects bullet list, ordered list, blockquote, and nested list precedence', () => {
    const blockquoteHeading = readEditorFormattingState(
      createMockEditorState({
        ancestors: [
          { type: { name: 'blockquote' } },
          { type: { name: 'heading' }, attrs: { level: 2 } },
        ],
      })
    );
    assert.equal(blockquoteHeading.blockquote, true);
    assert.equal(blockquoteHeading.blockType, 'h2');

    // Ordered list nested inside bullet list should highlight innermost list type
    const nestedList = readEditorFormattingState(
      createMockEditorState({
        ancestors: [
          { type: { name: 'bullet_list' } },
          { type: { name: 'list_item' } },
          { type: { name: 'ordered_list' } },
          { type: { name: 'list_item' } },
          { type: { name: 'paragraph' } },
        ],
      })
    );
    assert.equal(nestedList.ordered_list, true);
    assert.equal(nestedList.bullet_list, false);
  });

  it('compares formatting states by value', () => {
    const a: EditorFormattingState = { ...DEFAULT_EDITOR_FORMATTING_STATE };
    const b: EditorFormattingState = { ...DEFAULT_EDITOR_FORMATTING_STATE };
    assert.equal(areFormattingStatesEqual(a, b), true);
    assert.equal(
      areFormattingStatesEqual(a, { ...b, blockquote: true }),
      false
    );
    assert.equal(areFormattingStatesEqual(a, { ...b, blockType: 'h1' }), false);
    assert.equal(areFormattingStatesEqual(a, { ...b, blockType: 'h2' }), false);
    assert.equal(
      areFormattingStatesEqual(a, { ...b, inline_code: true }),
      false
    );
    assert.equal(
      areFormattingStatesEqual(a, { ...b, linkHref: './runbook.md' }),
      false
    );
    assert.equal(areFormattingStatesEqual(a, { ...b, inTable: true }), false);
    assert.equal(
      areFormattingStatesEqual(a, {
        ...b,
        selectedImage: {
          pos: 10,
          size: 'medium',
          align: 'center',
          alt: 'Architecture diagram',
        },
      }),
      false
    );
    assert.equal(
      areFormattingStatesEqual(
        {
          ...a,
          selectedImage: {
            pos: 10,
            size: 'medium',
            align: 'center',
            alt: 'Diagram',
          },
        },
        {
          ...b,
          selectedImage: {
            pos: 10,
            size: 'medium',
            align: 'center',
            alt: 'Diagram',
          },
        }
      ),
      true
    );
  });

  it('detects table cell and table header context and extracts cell coordinates', () => {
    const bodyCellState = createMockEditorState({
      ancestors: [
        { type: { name: 'table' } },
        { type: { name: 'table_row' } },
        { type: { name: 'table_cell' } },
        { type: { name: 'paragraph' } },
      ],
      ancestorIndices: [0, 2, 1],
      pos: 24,
    });
    assert.equal(readEditorFormattingState(bodyCellState).inTable, true);
    assert.deepEqual(findTableCellSelection(bodyCellState), {
      rowIndex: 2,
      colIndex: 1,
      pos: 24,
    });

    const headerCellState = createMockEditorState({
      ancestors: [
        { type: { name: 'table' } },
        { type: { name: 'table_header_row' } },
        { type: { name: 'table_header' } },
        { type: { name: 'paragraph' } },
      ],
      ancestorIndices: [0, 0, 2],
      pos: 12,
    });
    assert.equal(readEditorFormattingState(headerCellState).inTable, true);
    assert.deepEqual(findTableCellSelection(headerCellState), {
      rowIndex: 0,
      colIndex: 2,
      pos: 12,
    });

    const outsideTableState = createMockEditorState({});
    assert.equal(readEditorFormattingState(outsideTableState).inTable, false);
    assert.equal(findTableCellSelection(outsideTableState), null);
  });

  it('detects selected image node position, presentation metadata, and alt text', () => {
    const imageState = createMockEditorState({
      from: 42,
      selectionNode: {
        type: { name: 'image' },
        attrs: {
          alt: 'System architecture',
          title: 'nogaps:size=medium;align=center|Caption',
        },
      },
    });
    const result = readEditorFormattingState(imageState);
    assert.deepEqual(result.selectedImage, {
      pos: 42,
      size: 'medium',
      align: 'center',
      alt: 'System architecture',
    });

    const plainImageState = createMockEditorState({
      from: 15,
      selectionNode: {
        type: { name: 'image' },
        attrs: {
          alt: '',
          title: '',
        },
      },
    });
    assert.deepEqual(readEditorFormattingState(plainImageState).selectedImage, {
      pos: 15,
      size: 'medium',
      align: 'center',
      alt: '',
    });
  });
});
