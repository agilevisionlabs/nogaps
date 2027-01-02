'use client';

import type React from 'react';
import Link from 'next/link';
import { AlertCircle, RefreshCw } from 'lucide-react';

export interface ErrorRecoveryRetryAction {
  onClick: () => void;
  label?: string;
  disabled?: boolean;
  pending?: boolean;
}

export interface ErrorRecoverySecondaryAction {
  label: string;
  href: string;
  primary?: boolean;
}

export interface ErrorRecoveryViewProps {
  variant?: 'card' | 'inline';
  title: string;
  description: string;
  icon?: React.ReactNode;
  headingLevel?: 'h1' | 'h2';
  retryAction?: ErrorRecoveryRetryAction;
  secondaryAction?: ErrorRecoverySecondaryAction;
  className?: string;
}

export function ErrorRecoveryView({
  variant = 'card',
  title,
  description,
  icon,
  headingLevel = 'h1',
  retryAction,
  secondaryAction,
  className = '',
}: ErrorRecoveryViewProps) {
  const isRetryDisabled = Boolean(
    retryAction?.disabled || retryAction?.pending
  );
  const retryLabel = retryAction?.label ?? 'Try again';
  const hasActions = Boolean(retryAction || secondaryAction);

  if (variant === 'inline') {
    const resolvedIcon = icon ?? (
      <AlertCircle className="h-4 w-4" aria-hidden="true" />
    );

    return (
      <div
        role="alert"
        className={`rounded-lg p-4 text-left ${className}`.trim()}
        style={{
          background: 'var(--bg-secondary)',
          border: '1px solid var(--border-weak)',
        }}
      >
        <div className="flex items-start gap-3">
          <div
            className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
            style={{
              background: 'var(--bg-primary)',
              color: 'var(--text-secondary)',
              border: '0.5px solid var(--border-weak)',
            }}
          >
            {resolvedIcon}
          </div>
          <div className="min-w-0 flex-1">
            <p
              className="text-sm font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              {title}
            </p>
            <p
              className="mt-1 text-xs leading-relaxed"
              style={{ color: 'var(--text-secondary)' }}
            >
              {description}
            </p>
            {hasActions && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {retryAction && (
                  <button
                    type="button"
                    onClick={retryAction.onClick}
                    disabled={isRetryDisabled}
                    className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-white transition-colors hover:!bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                    style={{
                      backgroundColor: 'var(--accent)',
                      border: 'none',
                      cursor: isRetryDisabled ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${retryAction.pending ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>{retryLabel}</span>
                  </button>
                )}
                {secondaryAction && (
                  <Link
                    href={secondaryAction.href}
                    className={
                      secondaryAction.primary
                        ? 'inline-flex items-center justify-center rounded-md px-3 py-1.5 text-xs font-medium text-white transition-colors hover:!bg-[var(--accent-hover)]'
                        : 'inline-flex items-center justify-center rounded-md px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-primary)]'
                    }
                    style={
                      secondaryAction.primary
                        ? {
                            backgroundColor: 'var(--accent)',
                            textDecoration: 'none',
                          }
                        : {
                            border: '0.5px solid var(--border-mid)',
                            color: 'var(--text-primary)',
                            textDecoration: 'none',
                          }
                    }
                  >
                    {secondaryAction.label}
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const HeadingTag = headingLevel;
  const resolvedIcon = icon ?? (
    <AlertCircle className="h-6 w-6" aria-hidden="true" />
  );

  return (
    <section
      role="alert"
      className={`flex w-full max-w-[420px] flex-col items-center rounded-xl p-8 text-center ${className}`.trim()}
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
        {resolvedIcon}
      </div>
      <HeadingTag
        className={
          headingLevel === 'h1'
            ? 'text-xl font-semibold tracking-tight'
            : 'text-lg font-semibold tracking-tight'
        }
        style={{ color: 'var(--text-primary)' }}
      >
        {title}
      </HeadingTag>
      <p
        className="mt-2 text-sm leading-relaxed"
        style={{ color: 'var(--text-secondary)' }}
      >
        {description}
      </p>
      {hasActions && (
        <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-3">
          {retryAction && (
            <button
              type="button"
              onClick={retryAction.onClick}
              disabled={isRetryDisabled}
              className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60"
              style={{
                backgroundColor: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: isRetryDisabled ? 'not-allowed' : 'pointer',
              }}
            >
              <RefreshCw
                className={`h-4 w-4 ${retryAction.pending ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{retryLabel}</span>
            </button>
          )}
          {secondaryAction && (
            <Link
              href={secondaryAction.href}
              className={
                secondaryAction.primary
                  ? 'inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover)]'
                  : 'inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors hover:!bg-[var(--bg-secondary)]'
              }
              style={
                secondaryAction.primary
                  ? {
                      backgroundColor: 'var(--accent)',
                      borderRadius: 'var(--radius-md)',
                      textDecoration: 'none',
                    }
                  : {
                      backgroundColor: 'var(--bg-primary)',
                      border: '1px solid var(--border-mid)',
                      borderRadius: 'var(--radius-md)',
                      color: 'var(--text-primary)',
                      textDecoration: 'none',
                    }
              }
            >
              {secondaryAction.label}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
