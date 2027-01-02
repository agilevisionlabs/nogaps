'use client';

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import {
  dismissLatestToast,
  dismissToast,
  getToastsSnapshot,
  pauseToast,
  resumeToast,
  subscribeToasts,
  type ToastItem,
  type ToastVariant,
} from '@/lib/toast-store';

const EMPTY_TOASTS: readonly ToastItem[] = [];

export const OPEN_OVERLAY_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[aria-modal="true"]',
  'dialog[open]',
  '[data-radix-popper-content-wrapper]',
].join(', ');

export interface ToastKeyDownEventLike {
  key: string;
  defaultPrevented: boolean;
}

export interface OverlayQueryDocumentLike {
  querySelector: (selectors: string) => unknown;
}

export function hasOpenOverlay(
  doc: OverlayQueryDocumentLike | undefined = typeof document !== 'undefined'
    ? document
    : undefined
): boolean {
  if (!doc) return false;
  if (doc.querySelector(OPEN_OVERLAY_SELECTOR)) {
    return true;
  }
  try {
    return Boolean(doc.querySelector(':popover-open'));
  } catch {
    return false;
  }
}

export function handleToastKeyDown(
  event: ToastKeyDownEventLike,
  options?: {
    dismissLatest?: () => void;
    doc?: OverlayQueryDocumentLike;
  }
): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented) {
    return false;
  }
  if (hasOpenOverlay(options?.doc)) {
    return false;
  }
  (options?.dismissLatest ?? dismissLatestToast)();
  return true;
}

const VARIANT_STYLES: Record<
  ToastVariant,
  { accentBorder: string; iconColor: string }
> = {
  error: {
    accentBorder: 'border-l-red-600 dark:border-l-red-500',
    iconColor: 'text-[var(--text-danger)]',
  },
  success: {
    accentBorder: 'border-l-emerald-600 dark:border-l-emerald-500',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
  },
  info: {
    accentBorder: 'border-l-[var(--border-info)]',
    iconColor: 'text-[var(--text-info)]',
  },
  loading: {
    accentBorder: 'border-l-[var(--accent-text)]',
    iconColor: 'text-[var(--accent-text)]',
  },
};

function ToastIcon({ variant }: { variant: ToastVariant }) {
  const { iconColor } = VARIANT_STYLES[variant];
  const baseClass = `mt-0.5 h-5 w-5 shrink-0 ${iconColor}`;

  switch (variant) {
    case 'error':
      return <AlertCircle className={baseClass} aria-hidden="true" />;
    case 'success':
      return <CheckCircle2 className={baseClass} aria-hidden="true" />;
    case 'loading':
      return (
        <Loader2 className={`${baseClass} animate-spin`} aria-hidden="true" />
      );
    case 'info':
      return <Info className={baseClass} aria-hidden="true" />;
  }
}

export function ToastCard({ item }: { item: ToastItem }) {
  const { accentBorder } = VARIANT_STYLES[item.variant];
  const isError = item.variant === 'error';
  const isHoveredRef = useRef(false);
  const isFocusedRef = useRef(false);

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- pauses auto-dismiss on hover/focus per WCAG 2.2 SC 2.2.1
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
      onMouseEnter={() => {
        isHoveredRef.current = true;
        pauseToast(item.id);
      }}
      onMouseLeave={() => {
        isHoveredRef.current = false;
        if (!isFocusedRef.current) {
          resumeToast(item.id);
        }
      }}
      onFocus={() => {
        isFocusedRef.current = true;
        pauseToast(item.id);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          isFocusedRef.current = false;
          if (!isHoveredRef.current) {
            resumeToast(item.id);
          }
        }
      }}
      className={`pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-[var(--border-mid)] border-l-4 ${accentBorder} bg-[var(--bg-primary)] p-4 shadow-[0_8px_24px_rgba(31,30,28,0.08)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.35)]`}
    >
      <ToastIcon variant={item.variant} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-semibold leading-5 text-[var(--text-primary)]">
            {item.title}
          </p>
          <button
            type="button"
            onClick={() => dismissToast(item.id)}
            aria-label="Close notification"
            className="-mr-1 -mt-1 inline-flex min-h-6 min-w-6 shrink-0 items-center justify-center rounded-lg p-1 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {item.description && (
          <p className="mt-1 text-[13px] leading-[18px] text-[var(--text-secondary)]">
            {item.description}
          </p>
        )}

        {item.action && (
          <div className="mt-3">
            <button
              type="button"
              onClick={() => {
                const action = item.action;
                dismissToast(item.id);
                if (action) {
                  void action.onClick();
                }
              }}
              className="inline-flex items-center justify-center rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)]"
            >
              {item.action.label}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const items = useSyncExternalStore(
    subscribeToasts,
    getToastsSnapshot,
    () => EMPTY_TOASTS
  );

  useEffect(() => {
    if (items.length === 0) return;
    function handleKeyDown(event: KeyboardEvent) {
      handleToastKeyDown(event);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [items.length]);

  return (
    <>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-6 right-6 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2.5"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} />
        ))}
      </div>
    </>
  );
}
