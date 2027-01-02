'use client';

import { useEffect } from 'react';
import { ErrorRecoveryView } from '@/components/ui/error-recovery-view';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error:', error);
  }, [error]);

  return (
    <main
      className="flex min-h-screen items-center justify-center px-4 py-8"
      style={{ background: 'var(--bg-tertiary)' }}
    >
      <ErrorRecoveryView
        variant="card"
        headingLevel="h1"
        title="Something went wrong"
        description="An unexpected error interrupted this page. You can try again or return to your dashboard."
        retryAction={{ onClick: reset, label: 'Try again' }}
        secondaryAction={{ label: 'Go to dashboard', href: '/dashboard' }}
      />
    </main>
  );
}
