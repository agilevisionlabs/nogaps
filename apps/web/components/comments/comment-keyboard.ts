import type { KeyboardEvent } from 'react';

export interface CommentTextareaKeyDownOptions {
  value: string;
  isPending: boolean;
  onSubmit: () => void;
  onCancel?: () => void;
}

export type CommentTextareaKeyEvent = Pick<
  KeyboardEvent<HTMLTextAreaElement>,
  'key' | 'metaKey' | 'ctrlKey' | 'preventDefault'
> & {
  nativeEvent?: { isComposing?: boolean };
};

/**
 * Shared keyboard handler for comment composer, reply, and inline edit textareas.
 * - Cmd/Ctrl+Enter submits when text is non-empty, not pending, and IME composition is inactive.
 * - Escape triggers onCancel when provided.
 */
export function handleCommentTextareaKeyDown(
  e: CommentTextareaKeyEvent,
  options: CommentTextareaKeyDownOptions
): void {
  if (e.nativeEvent?.isComposing) {
    return;
  }

  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault();
    if (!options.isPending && options.value.trim().length > 0) {
      options.onSubmit();
    }
    return;
  }

  if (e.key === 'Escape' && options.onCancel) {
    e.preventDefault();
    options.onCancel();
  }
}
