'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { Loader2, Lock, FileX } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';

// Safety: `html` returned by sharing.getPublishedPage is produced by
// `renderMarkdown()` in packages/markdown, which runs rehype-sanitize with
// a restricted attribute allow-list. The string is safe to render directly.

export function PasswordGate({ slug }: { slug: string }) {
  const [password, setPassword] = useState('');

  const unlockMutation = trpc.sharing.getPublishedPage.useMutation();
  const { data, isPending, error } = unlockMutation;

  useEffect(() => {
    if (data) {
      document.title = `${data.title} \u2014 ${data.workspaceName}`;
    }
  }, [data]);

  const wrongPassword =
    error?.data?.code === 'UNAUTHORIZED' &&
    error.message === 'Invalid password';

  const rateLimited = error?.data?.code === 'TOO_MANY_REQUESTS';

  const isExpired =
    error?.data?.code === 'FORBIDDEN' && error.message?.includes('expired');

  const errorMessage = wrongPassword
    ? 'Incorrect password. Please try again.'
    : rateLimited
      ? formatTrpcError(error)
      : error && !isExpired
        ? formatTrpcError(
            error,
            'Unable to unlock this page. Please try again.'
          )
        : null;

  if (data) {
    const htmlMarkup = { __html: data.html };
    return (
      <div
        className="flex min-h-screen flex-col"
        style={{ background: 'var(--bg-primary)' }}
      >
        <main className="mx-auto w-full max-w-prose flex-1 px-6 py-12 sm:px-8 sm:py-16">
          <h1
            className="text-3xl font-bold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            {data.title}
          </h1>
          <article
            className="nogaps-content mt-8"
            dangerouslySetInnerHTML={htmlMarkup}
          />
        </main>
        <footer
          className="py-6 text-center"
          style={{ borderTop: '0.5px solid var(--border-weak)' }}
        >
          <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
            Published on{' '}
            <span
              className="font-medium"
              style={{ color: 'var(--text-secondary)' }}
            >
              {data.workspaceName}
            </span>
            {' \u00b7 '}
            <Link
              href="/login"
              className="underline-offset-2 hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              Sign in
            </Link>
          </p>
        </footer>
      </div>
    );
  }

  if (isPending) {
    return (
      <div
        className="flex min-h-screen items-center justify-center"
        style={{ background: 'var(--bg-primary)' }}
      >
        <Loader2
          className="h-6 w-6 animate-spin"
          style={{ color: 'var(--text-tertiary)' }}
        />
      </div>
    );
  }

  if (isExpired) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center px-4"
        style={{ background: 'var(--bg-primary)' }}
      >
        <FileX
          className="h-10 w-10"
          style={{ color: 'var(--text-tertiary)' }}
        />
        <h1
          className="mt-4 text-lg font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Page expired
        </h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          This published page is no longer available.
        </p>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-screen items-center justify-center px-4"
      style={{ background: 'var(--bg-primary)' }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!password.trim()) return;
          unlockMutation.mutate({ slug, password });
        }}
        className="w-full max-w-sm rounded-xl p-6"
        style={{
          background: 'var(--bg-secondary)',
          border: '0.5px solid var(--border-weak)',
        }}
      >
        <div className="flex flex-col items-center text-center">
          <Lock className="h-8 w-8" style={{ color: 'var(--text-tertiary)' }} />
          <h1
            className="mt-3 text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            This page is password protected
          </h1>
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            Enter the password to view this page.
          </p>
        </div>

        <div className="mt-6">
          <FormField label="Password" required error={errorMessage}>
            {(controlProps) => (
              <input
                {...controlProps}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="block w-full rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1"
                style={{
                  background: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                  border: errorMessage
                    ? '1px solid var(--danger)'
                    : '0.5px solid var(--border-mid)',
                }}
              />
            )}
          </FormField>
        </div>

        <button
          type="submit"
          disabled={!password.trim() || isPending}
          className="mt-4 w-full rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          style={{
            background: 'var(--accent)',
            border: 'none',
            cursor: 'pointer',
          }}
        >
          Unlock
        </button>
      </form>
    </div>
  );
}
