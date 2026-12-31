'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { Loader2, Lock, FileX } from 'lucide-react';

export interface ShareLinkPageData {
  title: string;
  html: string;
  workspaceName: string;
  allowIndexing: boolean;
}

export function ShareLinkClient({
  token,
  initialPage,
}: {
  token: string;
  initialPage: ShareLinkPageData | null;
}) {
  const [password, setPassword] = useState('');

  const unlockMutation = trpc.sharing.unlockPublicPage.useMutation();
  const unlockedPage = unlockMutation.data ?? initialPage;

  useEffect(() => {
    if (unlockedPage) {
      document.title = `${unlockedPage.title} \u2014 ${unlockedPage.workspaceName}`;
    }
  }, [unlockedPage]);

  const unlockError = unlockMutation.error;
  const wrongPassword =
    unlockError?.data?.code === 'UNAUTHORIZED' &&
    unlockError.message === 'Invalid password';
  const rateLimited = unlockError?.data?.code === 'TOO_MANY_REQUESTS';
  const isExpired =
    unlockError?.data?.code === 'FORBIDDEN' &&
    unlockError.message?.includes('expired');

  if (unlockMutation.isPending) {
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
          Link expired
        </h1>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          This share link is no longer valid.
        </p>
        <Link
          href="/login"
          className="mt-5 text-xs font-medium underline-offset-2 hover:underline"
          style={{ color: 'var(--accent-text)' }}
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (!unlockedPage) {
    return (
      <div
        className="flex min-h-screen items-center justify-center px-4"
        style={{ background: 'var(--bg-primary)' }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!password.trim()) return;
            unlockMutation.mutate({ token, password });
          }}
          className="w-full max-w-sm rounded-xl p-6"
          style={{
            background: 'var(--bg-secondary)',
            border: '0.5px solid var(--border-weak)',
          }}
        >
          <div className="flex flex-col items-center text-center">
            <Lock
              className="h-8 w-8"
              style={{ color: 'var(--text-tertiary)' }}
            />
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
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password"
              aria-label="Password"
              autoFocus
              className="block w-full rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-1"
              style={{
                background: 'var(--bg-primary)',
                color: 'var(--text-primary)',
                border:
                  wrongPassword || rateLimited
                    ? '1px solid var(--text-danger)'
                    : '0.5px solid var(--border-mid)',
              }}
            />
            {wrongPassword && (
              <p
                role="alert"
                className="mt-1.5 text-sm text-[var(--text-danger)]"
              >
                Incorrect password. Please try again.
              </p>
            )}
            {rateLimited && (
              <p
                role="alert"
                className="mt-1.5 text-sm text-[var(--text-danger)]"
              >
                {unlockError.message}
              </p>
            )}
            {unlockError && !wrongPassword && !rateLimited && (
              <p
                role="alert"
                className="mt-1.5 text-sm text-[var(--text-danger)]"
              >
                {unlockError.message}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={!password.trim() || unlockMutation.isPending}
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

  // HTML is pre-sanitized server-side by renderMarkdown in published-page.ts / sharing.ts
  const htmlMarkup = { __html: unlockedPage.html };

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
          {unlockedPage.title}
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
            {unlockedPage.workspaceName}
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
