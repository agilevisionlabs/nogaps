'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import {
  dismissLatestToast,
  dismissToast,
  getToastsSnapshot,
  subscribeToasts,
  type ToastItem,
  type ToastVariant,
} from '@/lib/toast-store';

const EMPTY_TOASTS: readonly ToastItem[] = [];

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

function ToastCard({ item }: { item: ToastItem }) {
  const { accentBorder } = VARIANT_STYLES[item.variant];
  const isError = item.variant === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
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
            className="-mr-1 -mt-0.5 rounded-lg p-0.5 text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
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
      if (event.key === 'Escape') {
        dismissLatestToast();
      }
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
