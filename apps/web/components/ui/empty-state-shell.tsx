import type { ReactNode } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface EmptyStateShellProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  error?: ReactNode;
  onRetry?: () => void;
  isRetrying?: boolean;
  retryLabel?: string;
  maxWidthClassName?: string;
  className?: string;
}

export function EmptyStateShell({
  icon,
  title,
  description,
  children,
  error,
  onRetry,
  isRetrying = false,
  retryLabel = 'Retry',
  maxWidthClassName = 'max-w-sm',
  className,
}: EmptyStateShellProps) {
  return (
    <div
      className={cn('flex h-full items-center justify-center px-4', className)}
    >
      <div className={cn('w-full text-center', maxWidthClassName)}>
        {icon && <div className="mb-3 flex justify-center">{icon}</div>}
        <h2
          className="text-lg font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          {title}
        </h2>
        {description && (
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            {description}
          </p>
        )}

        {children}

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-md px-3 py-2.5 text-left text-xs"
            style={{
              backgroundColor: 'var(--error-bg)',
              border: '1px solid var(--error-border)',
              color: 'var(--error-text)',
            }}
          >
            <p>{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                disabled={isRetrying}
                className="mt-2 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--bg-primary)',
                  border: '1px solid var(--error-border)',
                  color: 'var(--error-text)',
                  cursor: 'pointer',
                }}
              >
                {isRetrying ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                {retryLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
