'use client';

import React from 'react';
import Link from 'next/link';
import { AlertCircle, RefreshCw } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  description?: string;
  resetLabel?: string;
  variant?: 'card' | 'inline';
  resetKeys?: ReadonlyArray<unknown>;
  onReset?: () => void;
  secondaryAction?: {
    label: string;
    href: string;
  };
  className?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

function areResetKeysEqual(
  a?: ReadonlyArray<unknown>,
  b?: ReadonlyArray<unknown>
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.setState({ hasError: false });
    }
  }

  private handleReset = () => {
    this.props.onReset?.();
    this.setState({ hasError: false });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      title = 'Something went wrong',
      description = 'An unexpected error interrupted this view. You can reload it or continue using the sidebar.',
      resetLabel = 'Try again',
      variant = 'card',
      secondaryAction,
      className = '',
    } = this.props;

    if (variant === 'inline') {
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
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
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
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-white transition-colors hover:!bg-[var(--accent-hover)]"
                  style={{
                    backgroundColor: 'var(--accent)',
                    border: 'none',
                    cursor: 'pointer',
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{resetLabel}</span>
                </button>
                {secondaryAction && (
                  <Link
                    href={secondaryAction.href}
                    className="inline-flex items-center justify-center rounded-md px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-primary)]"
                    style={{
                      border: '0.5px solid var(--border-mid)',
                      color: 'var(--text-primary)',
                      textDecoration: 'none',
                    }}
                  >
                    {secondaryAction.label}
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        className={`flex min-h-[280px] items-center justify-center p-6 ${className}`.trim()}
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
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2
            className="text-lg font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            {title}
          </h2>
          <p
            className="mt-2 text-sm leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {description}
          </p>
          <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover)]"
              style={{
                backgroundColor: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>{resetLabel}</span>
            </button>
            {secondaryAction && (
              <Link
                href={secondaryAction.href}
                className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors hover:!bg-[var(--bg-secondary)]"
                style={{
                  backgroundColor: 'var(--bg-primary)',
                  border: '1px solid var(--border-mid)',
                  borderRadius: 'var(--radius-md)',
                  color: 'var(--text-primary)',
                  textDecoration: 'none',
                }}
              >
                {secondaryAction.label}
              </Link>
            )}
          </div>
        </section>
      </div>
    );
  }
}
