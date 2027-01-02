'use client';

import { useEffect } from 'react';
import { ErrorRecoveryView } from '@/components/ui/error-recovery-view';

export default function WorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled workspace route error:', error);
  }, [error]);

  return (
    <div className="flex h-full min-h-[360px] items-center justify-center p-6 sm:p-8">
      <ErrorRecoveryView
        variant="card"
        headingLevel="h1"
        title="Something went wrong"
        description="An unexpected error interrupted this view. Your sidebar and other pages are still available."
        retryAction={{ onClick: reset, label: 'Try again' }}
        secondaryAction={{ label: 'Go to dashboard', href: '/dashboard' }}
      />
    </div>
  );
}
