'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertCircle, RefreshCw } from 'lucide-react';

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
        <h1
          className="text-xl font-semibold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          Something went wrong
        </h1>
        <p
          className="mt-2 text-sm leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          An unexpected error interrupted this page. You can try again or return
          to your dashboard.
        </p>
        <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover)]"
            style={{
              backgroundColor: 'var(--accent)',
              borderRadius: 'var(--radius-md)',
              border: 'none',
              cursor: 'pointer',
            }}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Try again</span>
          </button>
          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors hover:!bg-[var(--bg-secondary)]"
            style={{
              backgroundColor: 'var(--bg-primary)',
              border: '1px solid var(--border-mid)',
              borderRadius: 'var(--radius-md)',
              color: 'var(--text-primary)',
              textDecoration: 'none',
            }}
          >
            Go to dashboard
          </Link>
        </div>
      </section>
    </main>
  );
}
