'use client';

import { useEffect } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import './globals.css';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled global application error:', error);
  }, [error]);

  return (
    <html lang="en">
      <body
        className="min-h-screen antialiased"
        style={{
          background: 'var(--bg-tertiary, #eeecea)',
          color: 'var(--text-primary, #1a1a18)',
          fontFamily:
            "var(--font-sans, -apple-system, BlinkMacSystemFont, 'Segoe UI', Inter, sans-serif)",
        }}
      >
        <main className="flex min-h-screen items-center justify-center px-4 py-8">
          <section
            role="alert"
            className="flex w-full max-w-[420px] flex-col items-center rounded-xl p-8 text-center"
            style={{
              background: 'var(--bg-primary, #ffffff)',
              border: '1px solid var(--border-weak, rgba(0, 0, 0, 0.1))',
              borderRadius: 'var(--radius-lg, 12px)',
              boxShadow: '0 8px 24px -4px rgba(28, 25, 23, 0.08)',
            }}
          >
            <div
              className="mb-5 flex h-12 w-12 items-center justify-center rounded-full"
              style={{
                background: 'var(--bg-secondary, #f6f5f2)',
                color: 'var(--text-secondary, #56564f)',
              }}
            >
              <AlertCircle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h1
              className="text-xl font-semibold tracking-tight"
              style={{ color: 'var(--text-primary, #1a1a18)' }}
            >
              Something went wrong
            </h1>
            <p
              className="mt-2 text-sm leading-relaxed"
              style={{ color: 'var(--text-secondary, #56564f)' }}
            >
              An unexpected error prevented NoGaps from loading properly. You
              can try again or return to your dashboard.
            </p>
            <div className="mt-6 flex w-full flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={reset}
                className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors hover:!bg-[var(--accent-hover,#534ab7)]"
                style={{
                  backgroundColor: 'var(--accent, #7f77dd)',
                  borderRadius: 'var(--radius-md, 8px)',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Try again</span>
              </button>
              {}
              <a
                href="/dashboard"
                className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors hover:!bg-[var(--bg-secondary,#f6f5f2)]"
                style={{
                  backgroundColor: 'var(--bg-primary, #ffffff)',
                  border: '1px solid var(--border-mid, rgba(0, 0, 0, 0.18))',
                  borderRadius: 'var(--radius-md, 8px)',
                  color: 'var(--text-primary, #1a1a18)',
                  textDecoration: 'none',
                }}
              >
                Go to dashboard
              </a>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
