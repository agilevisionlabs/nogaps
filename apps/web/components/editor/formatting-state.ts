import type { EditorState } from '@milkdown/prose/state';

export type ActiveBlockType = 'body' | 'h1' | 'h2' | 'h3' | 'code_block';

export interface EditorFormattingState {
  blockType: ActiveBlockType;
  strong: boolean;
  emphasis: boolean;
  strike_through: boolean;
  inline_code: boolean;
  link: boolean;
  linkHref: string | null;
  bullet_list: boolean;
  ordered_list: boolean;
  blockquote: boolean;
}

export const DEFAULT_EDITOR_FORMATTING_STATE: EditorFormattingState = {
  blockType: 'body',
  strong: false,
  emphasis: false,
  strike_through: false,
  inline_code: false,
  link: false,
  linkHref: null,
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
    a.inline_code === b.inline_code &&
    a.link === b.link &&
    a.linkHref === b.linkHref &&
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

function readActiveLinkHref(state: EditorState): string | null {
  const linkType = state.schema.marks.link;
  if (!linkType) return null;

  const { selection } = state;
  if (selection.empty) {
    const marks = state.storedMarks ?? selection.$from.marks();
    const mark = linkType.isInSet(marks);
    const href = mark?.attrs?.href;
    return typeof href === 'string' && href.length > 0 ? href : null;
  }

  if (typeof state.doc.nodesBetween === 'function') {
    let foundHref: string | null = null;
    state.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (foundHref !== null) return false;
      if (node.isInline) {
        const mark = linkType.isInSet(node.marks);
        const href = mark?.attrs?.href;
        if (typeof href === 'string' && href.length > 0) {
          foundHref = href;
          return false;
        }
      }
      return undefined;
    });
    return foundHref;
  }

  return null;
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
        if (level === 1) {
          blockType = 'h1';
        } else if (level === 2) {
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

  const linkActive = isMarkActive(state, 'link');

  return {
    blockType,
    strong: isMarkActive(state, 'strong'),
    emphasis: isMarkActive(state, 'emphasis'),
    strike_through: isMarkActive(state, 'strike_through'),
    inline_code:
      isMarkActive(state, 'inlineCode') || isMarkActive(state, 'inline_code'),
    link: linkActive,
    linkHref: linkActive ? readActiveLinkHref(state) : null,
    bullet_list: bulletList,
    ordered_list: orderedList,
    blockquote,
  };
}
