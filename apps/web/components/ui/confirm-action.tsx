'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/cn';

export interface ConfirmActionProps {
  /** Content rendered inside the initial trigger button. */
  trigger: React.ReactNode;
  /** Optional className for the trigger button. */
  triggerClassName?: string;
  /** Optional accessible label for icon-only trigger buttons. */
  triggerAriaLabel?: string;
  /** Optional title tooltip for the trigger button. */
  triggerTitle?: string;
  /** Optional prompt text shown beside the Confirm and Cancel buttons. */
  prompt?: React.ReactNode;
  /** Content rendered inside the Confirm button. */
  confirmLabel: React.ReactNode;
  /** Optional className for the Confirm button. */
  confirmClassName?: string;
  /** Content rendered inside the Cancel button. Defaults to "Cancel". */
  cancelLabel?: React.ReactNode;
  /** Optional className for the Cancel button. */
  cancelClassName?: string;
  /** Optional className for the confirmation container. */
  containerClassName?: string;
  /** Accessible group label for the inline confirmation controls. */
  groupAriaLabel?: string;
  /** Disables the trigger and confirmation buttons while an action is pending. */
  isPending?: boolean;
  /** Disables the trigger button. */
  disabled?: boolean;
  /** Callback invoked when the user confirms the action. */
  onConfirm: () => void | Promise<unknown>;
}

export function ConfirmAction({
  trigger,
  triggerClassName,
  triggerAriaLabel,
  triggerTitle,
  prompt,
  confirmLabel,
  confirmClassName,
  cancelLabel = 'Cancel',
  cancelClassName,
  containerClassName,
  groupAriaLabel = 'Confirm action',
  isPending = false,
  disabled = false,
  onConfirm,
}: ConfirmActionProps) {
  const [confirming, setConfirming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const shouldRestoreFocusRef = useRef(false);

  useEffect(() => {
    if (confirming) {
      cancelRef.current?.focus();
    } else if (shouldRestoreFocusRef.current) {
      shouldRestoreFocusRef.current = false;
      triggerRef.current?.focus();
    }
  }, [confirming]);

  function handleCancel() {
    if (isPending) return;
    shouldRestoreFocusRef.current = true;
    setConfirming(false);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      handleCancel();
    }
  }

  async function handleConfirm() {
    try {
      await onConfirm();
      shouldRestoreFocusRef.current = true;
      setConfirming(false);
    } catch {
      // Keep confirmation open on error so the user can retry or cancel.
    }
  }

  if (confirming) {
    return (
      <div
        role="group"
        aria-label={groupAriaLabel}
        className={cn('inline-flex items-center gap-1.5', containerClassName)}
      >
        {prompt}
        <button
          type="button"
          onClick={() => void handleConfirm()}
          onKeyDown={handleKeyDown}
          disabled={isPending}
          className={cn(
            'rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50',
            confirmClassName
          )}
        >
          {confirmLabel}
        </button>
        <button
          ref={cancelRef}
          type="button"
          onClick={handleCancel}
          onKeyDown={handleKeyDown}
          disabled={isPending}
          className={cn(
            'rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50',
            cancelClassName
          )}
        >
          {cancelLabel}
        </button>
      </div>
    );
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      onClick={() => setConfirming(true)}
      disabled={disabled || isPending}
      aria-label={triggerAriaLabel}
      title={triggerTitle}
      className={triggerClassName}
    >
      {trigger}
    </button>
  );
}
