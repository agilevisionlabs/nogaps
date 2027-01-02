'use client';

import React from 'react';
import { ErrorRecoveryView } from '@/components/ui/error-recovery-view';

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
        <ErrorRecoveryView
          variant="inline"
          title={title}
          description={description}
          retryAction={{ onClick: this.handleReset, label: resetLabel }}
          secondaryAction={secondaryAction}
          className={className}
        />
      );
    }

    return (
      <div
        className={`flex min-h-[280px] items-center justify-center p-6 ${className}`.trim()}
      >
        <ErrorRecoveryView
          variant="card"
          headingLevel="h2"
          title={title}
          description={description}
          retryAction={{ onClick: this.handleReset, label: resetLabel }}
          secondaryAction={secondaryAction}
        />
      </div>
    );
  }
}
