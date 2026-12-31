'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  FileQuestion,
  Lock,
  LogIn,
  RefreshCw,
} from 'lucide-react';
import {
  classifyQueryError,
  type QueryErrorKind,
  type QueryErrorResource,
} from '@/lib/format-error';

export interface QueryErrorStateProps {
  error?: unknown;
  resource?: QueryErrorResource;
  title?: string;
  message?: string;
  variant?: 'card' | 'inline';
  onRetry?: () => unknown | Promise<unknown>;
  isRetrying?: boolean;
  retryLabel?: string;
  retryingLabel?: string;
  actionHref?: string;
  actionLabel?: string;
  className?: string;
}

function ErrorIcon({
  kind,
  className,
}: {
  kind: QueryErrorKind;
  className?: string;
}) {
  switch (kind) {
    case 'not_found':
      return <FileQuestion className={className} aria-hidden="true" />;
    case 'forbidden':
      return <Lock className={className} aria-hidden="true" />;
    case 'unauthorized':
      return <LogIn className={className} aria-hidden="true" />;
    default:
      return <AlertCircle className={className} aria-hidden="true" />;
  }
}

export function QueryErrorState({
  error,
  resource = 'content',
  title,
  message,
  variant = 'card',
  onRetry,
  isRetrying = false,
  retryLabel = 'Try again',
  retryingLabel = 'Retrying\u2026',
  actionHref,
  actionLabel,
  className = '',
}: QueryErrorStateProps) {
  const [localRetrying, setLocalRetrying] = useState(false);
  const classified = classifyQueryError(error, { resource });
  const heading = title ?? classified.title;
  const description = message ?? classified.message;
  const canRetry = Boolean(onRetry && classified.canRetry);
  const pending = isRetrying || localRetrying;

  const effectiveActionHref =
    classified.kind === 'unauthorized' ? '/login' : actionHref;
  const effectiveActionLabel =
    classified.kind === 'unauthorized' ? 'Sign in' : actionLabel;

  const handleRetry = useCallback(async () => {
    if (!onRetry || pending) return;
    setLocalRetrying(true);
    try {
      await onRetry();
    } finally {
      setLocalRetrying(false);
    }
  }, [onRetry, pending]);

  if (variant === 'inline') {
    return (
      <div
        role="alert"
        className={`rounded-lg p-3 text-left ${className}`.trim()}
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-weak)',
        }}
      >
        <div className="flex items-start gap-2.5">
          <div
            className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
            style={{
              background: 'var(--bg-primary)',
              color: 'var(--text-secondary)',
              border: '0.5px solid var(--border-weak)',
            }}
          >
            <ErrorIcon kind={classified.kind} className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0 flex-1">
            <p
              className="text-xs font-semibold leading-snug"
              style={{ color: 'var(--text-primary)' }}
            >
              {heading}
            </p>
            <p
              className="mt-0.5 text-xs leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {description}
            </p>
            {(canRetry || (effectiveActionHref && effectiveActionLabel)) && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {canRetry && (
                  <button
                    type="button"
                    onClick={handleRetry}
                    disabled={pending}
                    className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-white transition-colors hover:!bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--accent)',
                      border: 'none',
                      cursor: pending ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${pending ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{pending ? retryingLabel : retryLabel}</span>
                  </button>
                )}
                {effectiveActionHref && effectiveActionLabel && (
                  <Link
                    href={effectiveActionHref}
                    className="inline-flex items-center justify-center rounded-md px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-primary)]"
                    style={{
                      border: '0.5px solid var(--border-mid)',
                      color: 'var(--text-primary)',
                      textDecoration: 'none',
                    }}
                  >
                    {effectiveActionLabel}
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`flex h-full min-h-[320px] items-center justify-center p-6 sm:p-8 ${className}`.trim()}
    >
      <section
        role="alert"
        className="flex w-full max-w-[420px] flex-col items-center rounded-xl p-8 text-center"
        style={{
          background: 'var(--bg-primary)',
          border: '1px solid var(--border-weak)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: '0 8px 24px -4px rgba(28, 25, 23, 0.08)',
        }}
      >
        <div
          className="mb-5 flex h-12 w-12 items-center justify-center rounded-full"
          style={{
            background: 'var(--bg-secondary)',
            color: 'var(--text-secondary)',
          }}
        >
          <ErrorIcon kind={classified.kind} className="h-6 w-6" />
        </div>
        <h1
          className="text-xl font-semibold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          {heading}
        </h1>
        <p
          className="mt-2 text-sm leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          {description}
        </p>
        {(canRetry || (effectiveActionHref && effectiveActionLabel)) && (
          <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-3">
            {canRetry && (
              <button
                type="button"
                onClick={handleRetry}
                disabled={pending}
                className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--accent)',
                  borderRadius: 'var(--radius-md)',
                  border: 'none',
                  cursor: pending ? 'not-allowed' : 'pointer',
                }}
              >
                <RefreshCw
                  className={`h-4 w-4 ${pending ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{pending ? retryingLabel : retryLabel}</span>
              </button>
            )}
            {effectiveActionHref && effectiveActionLabel && (
              <Link
                href={effectiveActionHref}
                className={
                  canRetry
                    ? 'inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors hover:!bg-[var(--bg-secondary)]'
                    : 'inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover)]'
                }
                style={
                  canRetry
                    ? {
                        backgroundColor: 'var(--bg-primary)',
                        border: '1px solid var(--border-mid)',
                        borderRadius: 'var(--radius-md)',
                        color: 'var(--text-primary)',
                        textDecoration: 'none',
                      }
                    : {
                        backgroundColor: 'var(--accent)',
                        borderRadius: 'var(--radius-md)',
                        textDecoration: 'none',
                      }
                }
              >
                {effectiveActionLabel}
              </Link>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
