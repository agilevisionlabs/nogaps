import Link from 'next/link';
import { FileQuestion } from 'lucide-react';

export default function NotFound() {
  return (
    <main
      className="flex min-h-screen items-center justify-center px-4"
      style={{ background: 'var(--bg-tertiary)' }}
    >
      <div
        className="w-full max-w-md p-8 text-center"
        style={{
          background: 'var(--bg-primary)',
          border: '0.5px solid var(--border-weak)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
        }}
      >
        <div
          className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full"
          style={{
            background: 'var(--bg-secondary)',
            color: 'var(--text-tertiary)',
          }}
        >
          <FileQuestion className="h-6 w-6" aria-hidden="true" />
        </div>
        <p
          className="text-xs font-medium uppercase tracking-wider"
          style={{ color: 'var(--text-tertiary)' }}
        >
          404
        </p>
        <h1
          className="mt-1 text-xl font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Page not found
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          The page you&apos;re looking for doesn&apos;t exist or you may not
          have access to it.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white transition-colors"
            style={{
              background: 'var(--accent)',
              borderRadius: 'var(--radius-md)',
              textDecoration: 'none',
            }}
          >
            Go to dashboard
          </Link>
          <Link
            href="/"
            className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium transition-colors"
            style={{
              background: 'var(--bg-secondary)',
              border: '0.5px solid var(--border-mid)',
              borderRadius: 'var(--radius-md)',
              color: 'var(--text-primary)',
              textDecoration: 'none',
            }}
          >
            Go home
          </Link>
        </div>
      </div>
    </main>
  );
}
