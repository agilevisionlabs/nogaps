import Link from 'next/link';
import { Mail, ArrowLeft } from 'lucide-react';

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawEmail = Array.isArray(params.email) ? params.email[0] : params.email;
  const emailHint = rawEmail?.trim() || null;

  return (
    <main
      className="flex min-h-screen items-center justify-center px-4"
      style={{ background: 'var(--bg-tertiary)' }}
    >
      <div
        className="w-full max-w-sm p-8 text-center"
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
            background: 'var(--accent-light)',
            color: 'var(--accent-text)',
          }}
        >
          <Mail className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1
          className="text-xl font-bold"
          style={{ color: 'var(--text-primary)' }}
        >
          Check your email
        </h1>
        <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
          {emailHint ? (
            <>
              We sent a sign-in link to{' '}
              <span
                className="font-medium break-words"
                style={{ color: 'var(--text-primary)' }}
              >
                {emailHint}
              </span>
              . Click it to continue.
            </>
          ) : (
            'We sent you a sign-in link. Click it to continue.'
          )}
        </p>

        <p className="mt-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
          Do not see it? Check your spam or junk folder, or return to sign in to
          request a new link.
        </p>

        <div className="mt-6">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-sm font-medium transition-colors"
            style={{ color: 'var(--accent-text)', textDecoration: 'none' }}
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to sign in
          </Link>
        </div>
      </div>
    </main>
  );
}
