import type { EditorState } from '@milkdown/prose/state';

export type ActiveBlockType = 'body' | 'h2' | 'h3' | 'code_block';

export interface EditorFormattingState {
  blockType: ActiveBlockType;
  strong: boolean;
  emphasis: boolean;
  strike_through: boolean;
  link: boolean;
  bullet_list: boolean;
  ordered_list: boolean;
  blockquote: boolean;
}

export const DEFAULT_EDITOR_FORMATTING_STATE: EditorFormattingState = {
  blockType: 'body',
  strong: false,
  emphasis: false,
  strike_through: false,
  link: false,
  bullet_list: false,
  ordered_list: false,
  blockquote: false,
};

export function areFormattingStatesEqual(
  a: EditorFormattingState,
  b: EditorFormattingState
): boolean {
  return (
    a.blockType === b.blockType &&
    a.strong === b.strong &&
    a.emphasis === b.emphasis &&
    a.strike_through === b.strike_through &&
    a.link === b.link &&
    a.bullet_list === b.bullet_list &&
    a.ordered_list === b.ordered_list &&
    a.blockquote === b.blockquote
  );
}

function isMarkActive(state: EditorState, markName: string): boolean {
  const markType = state.schema.marks[markName];
  if (!markType) return false;

  const { selection } = state;
  if (selection.empty) {
    const marks = state.storedMarks ?? selection.$from.marks();
    return Boolean(markType.isInSet(marks));
  }

  return state.doc.rangeHasMark(selection.from, selection.to, markType);
}

export function readEditorFormattingState(
  state: EditorState
): EditorFormattingState {
  const { $from } = state.selection;

  let blockType: ActiveBlockType = 'body';
  let bulletList = false;
  let orderedList = false;
  let blockquote = false;

  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    const { name } = node.type;

    if (blockType === 'body') {
      if (name === 'code_block') {
        blockType = 'code_block';
      } else if (name === 'heading') {
        const level = Number(node.attrs?.level);
        if (level === 2) {
          blockType = 'h2';
        } else if (level === 3) {
          blockType = 'h3';
        }
      }
    }

    if (!bulletList && !orderedList) {
      if (name === 'bullet_list') {
        bulletList = true;
      } else if (name === 'ordered_list') {
        orderedList = true;
      }
    }

    if (name === 'blockquote') {
      blockquote = true;
    }
  }

  return {
    blockType,
    strong: isMarkActive(state, 'strong'),
    emphasis: isMarkActive(state, 'emphasis'),
    strike_through: isMarkActive(state, 'strike_through'),
    link: isMarkActive(state, 'link'),
    bullet_list: bulletList,
    ordered_list: orderedList,
    blockquote,
  };
}
