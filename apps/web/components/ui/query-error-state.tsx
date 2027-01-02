'use client';

import { useCallback, useState } from 'react';
import { AlertCircle, FileQuestion, Lock, LogIn } from 'lucide-react';
import { ErrorRecoveryView } from '@/components/ui/error-recovery-view';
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

  const retryAction = canRetry
    ? {
        onClick: handleRetry,
        label: pending ? retryingLabel : retryLabel,
        disabled: pending,
        pending,
      }
    : undefined;

  const secondaryAction =
    effectiveActionHref && effectiveActionLabel
      ? {
          href: effectiveActionHref,
          label: effectiveActionLabel,
          primary: variant === 'card' && !canRetry,
        }
      : undefined;

  if (variant === 'inline') {
    return (
      <ErrorRecoveryView
        variant="inline"
        title={heading}
        description={description}
        icon={<ErrorIcon kind={classified.kind} className="h-4 w-4" />}
        retryAction={retryAction}
        secondaryAction={secondaryAction}
        className={className}
      />
    );
  }

  return (
    <div
      className={`flex h-full min-h-[320px] items-center justify-center p-6 sm:p-8 ${className}`.trim()}
    >
      <ErrorRecoveryView
        variant="card"
        headingLevel="h1"
        title={heading}
        description={description}
        icon={<ErrorIcon kind={classified.kind} className="h-6 w-6" />}
        retryAction={retryAction}
        secondaryAction={secondaryAction}
      />
    </div>
  );
}
