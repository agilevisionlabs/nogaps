import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_EDITOR_FORMATTING_STATE,
  areFormattingStatesEqual,
  readEditorFormattingState,
  type EditorFormattingState,
} from '../../apps/web/components/editor/formatting-state';

interface MockMark {
  type: { name: string };
}

interface MockMarkType {
  name: string;
  isInSet: (marks: readonly MockMark[]) => MockMark | undefined;
}

interface MockNode {
  type: { name: string };
  attrs?: Record<string, unknown>;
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
  empty?: boolean;
  from?: number;
  to?: number;
  cursorMarks?: string[];
  storedMarks?: string[] | null;
  rangeMarks?: string[];
}) {
  const markNames = ['strong', 'emphasis', 'strike_through', 'link'];
  const marksSchema: Record<string, MockMarkType> = {};
  for (const name of markNames) {
    marksSchema[name] = makeMarkType(name);
  }

  const ancestors = options.ancestors ?? [{ type: { name: 'paragraph' } }];
  const cursorMarks = (options.cursorMarks ?? []).map((name) => ({
    type: { name },
  }));
  const storedMarks =
    options.storedMarks === undefined || options.storedMarks === null
      ? null
      : options.storedMarks.map((name) => ({ type: { name } }));
  const rangeMarks = new Set(options.rangeMarks ?? []);

  return {
    schema: { marks: marksSchema },
    storedMarks,
    selection: {
      empty: options.empty ?? true,
      from: options.from ?? 1,
      to: options.to ?? (options.empty === false ? 5 : 1),
      $from: {
        depth: ancestors.length,
        node(depth: number) {
          // ProseMirror depth 1 is outermost, depth === ancestors.length is innermost
          return ancestors[depth - 1];
        },
        marks() {
          return cursorMarks;
        },
      },
    },
    doc: {
      rangeHasMark(_from: number, _to: number, markType: MockMarkType) {
        return rangeMarks.has(markType.name);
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

  it('detects heading levels 2 and 3, code blocks, and falls back to body for other headings', () => {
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

    const h1 = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'heading' }, attrs: { level: 1 } }],
      })
    );
    assert.equal(h1.blockType, 'body');

    const codeBlock = readEditorFormattingState(
      createMockEditorState({
        ancestors: [{ type: { name: 'code_block' } }],
      })
    );
    assert.equal(codeBlock.blockType, 'code_block');
  });

  it('detects active marks at collapsed cursor and respects explicit empty storedMarks', () => {
    const activeAtCursor = readEditorFormattingState(
      createMockEditorState({
        cursorMarks: ['strong', 'link'],
      })
    );
    assert.equal(activeAtCursor.strong, true);
    assert.equal(activeAtCursor.emphasis, false);
    assert.equal(activeAtCursor.strike_through, false);
    assert.equal(activeAtCursor.link, true);

    // Toggling off bold sets storedMarks = [] even while cursor sits inside strong text
    const clearedStoredMarks = readEditorFormattingState(
      createMockEditorState({
        cursorMarks: ['strong'],
        storedMarks: [],
      })
    );
    assert.equal(clearedStoredMarks.strong, false);

    // Toggling on emphasis sets storedMarks = ['emphasis']
    const addedStoredMarks = readEditorFormattingState(
      createMockEditorState({
        cursorMarks: [],
        storedMarks: ['emphasis', 'strike_through'],
      })
    );
    assert.equal(addedStoredMarks.emphasis, true);
    assert.equal(addedStoredMarks.strike_through, true);
  });

  it('detects active marks across non-empty range selections', () => {
    const rangeState = readEditorFormattingState(
      createMockEditorState({
        empty: false,
        from: 2,
        to: 10,
        cursorMarks: [],
        rangeMarks: ['strong', 'emphasis'],
      })
    );
    assert.equal(rangeState.strong, true);
    assert.equal(rangeState.emphasis, true);
    assert.equal(rangeState.strike_through, false);
    assert.equal(rangeState.link, false);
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
    assert.equal(areFormattingStatesEqual(a, { ...b, blockType: 'h2' }), false);
  });
});
