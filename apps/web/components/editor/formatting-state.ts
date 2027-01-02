import type { EditorState } from '@milkdown/prose/state';
import {
  DEFAULT_MARKDOWN_IMAGE_PRESENTATION,
  parseMarkdownImageTitle,
  type MarkdownImageAlignment,
  type MarkdownImageSize,
} from '@nogaps/markdown/src/image-presentation';

export type ActiveBlockType = 'body' | 'h2' | 'h3' | 'code_block';

export interface SelectedImageFormatState {
  pos: number;
  size: MarkdownImageSize;
  align: MarkdownImageAlignment;
  alt: string;
}

export interface TableCellSelectionInfo {
  rowIndex: number;
  colIndex: number;
  pos: number;
}

export interface EditorFormattingState {
  blockType: ActiveBlockType;
  strong: boolean;
  emphasis: boolean;
  strike_through: boolean;
  link: boolean;
  bullet_list: boolean;
  ordered_list: boolean;
  blockquote: boolean;
  inTable: boolean;
  selectedImage: SelectedImageFormatState | null;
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
  inTable: false,
  selectedImage: null,
};

function areSelectedImagesEqual(
  a: SelectedImageFormatState | null,
  b: SelectedImageFormatState | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.pos === b.pos &&
    a.size === b.size &&
    a.align === b.align &&
    a.alt === b.alt
  );
}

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
    a.blockquote === b.blockquote &&
    a.inTable === b.inTable &&
    areSelectedImagesEqual(a.selectedImage, b.selectedImage)
  );
}

export function findTableCellSelection(
  state: EditorState
): TableCellSelectionInfo | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const { name } = $from.node(depth).type;
    if (name === 'table_cell' || name === 'table_header') {
      if (depth < 2) return null;
      const colIndex = $from.index(depth - 1);
      const rowIndex = $from.index(depth - 2);
      return {
        rowIndex,
        colIndex,
        pos: $from.pos,
      };
    }
  }
  return null;
}

function readSelectedImageState(
  state: EditorState
): SelectedImageFormatState | null {
  const selection = state.selection as {
    from: number;
    node?: {
      type?: { name?: string };
      attrs?: { title?: string; alt?: string };
    };
  };

  if (!selection.node || selection.node.type?.name !== 'image') {
    return null;
  }

  const parsed = parseMarkdownImageTitle(selection.node.attrs?.title);
  const presentation =
    parsed.presentation ?? DEFAULT_MARKDOWN_IMAGE_PRESENTATION;
  return {
    pos: selection.from,
    size: presentation.size,
    align: presentation.align,
    alt:
      typeof selection.node.attrs?.alt === 'string'
        ? selection.node.attrs.alt
        : '',
  };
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
  let inTable = false;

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

    if (name === 'table_cell' || name === 'table_header') {
      inTable = true;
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
    inTable,
    selectedImage: readSelectedImageState(state),
  };
}
