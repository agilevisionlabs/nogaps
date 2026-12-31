'use client';

import { useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const utils = trpc.useUtils();
  const attemptedRef = useRef(false);

  const acceptInvite = trpc.workspace.acceptInvite.useMutation({
    onSuccess: (data) => {
      utils.workspace.list.invalidate();
      utils.workspace.myInvitations.invalidate();
      router.replace(`/${data.workspaceSlug}`);
    },
  });

  useEffect(() => {
    if (!token || attemptedRef.current) return;
    attemptedRef.current = true;
    acceptInvite.mutate({ token });
  }, [token, acceptInvite]);

  if (acceptInvite.isSuccess && acceptInvite.data) {
    return (
      <main
        className="flex min-h-screen items-center justify-center px-4"
        style={{ background: 'var(--bg-tertiary)' }}
      >
        <div
          className="w-full max-w-md p-6 text-center"
          style={{
            background: 'var(--bg-primary)',
            border: '0.5px solid var(--border-weak)',
            borderRadius: 'var(--radius-lg)',
          }}
        >
          <CheckCircle2
            className="mx-auto h-8 w-8"
            style={{ color: 'var(--teal-text)' }}
          />
          <h1
            className="mt-3 text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Invitation accepted
          </h1>
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            Redirecting you to {acceptInvite.data.workspaceName}&hellip;
          </p>
        </div>
      </main>
    );
  }

  if (acceptInvite.error) {
    return (
      <main
        className="flex min-h-screen items-center justify-center px-4"
        style={{ background: 'var(--bg-tertiary)' }}
      >
        <div
          className="w-full max-w-md p-6 text-center"
          style={{
            background: 'var(--bg-primary)',
            border: '0.5px solid var(--border-weak)',
            borderRadius: 'var(--radius-lg)',
          }}
        >
          <AlertCircle className="mx-auto h-8 w-8 text-red-500" />
          <h1
            className="mt-3 text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Unable to accept invitation
          </h1>
          <p
            className="mt-2 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            {formatTrpcError(acceptInvite.error)}
          </p>
          <div className="mt-5 flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => token && acceptInvite.mutate({ token })}
              disabled={acceptInvite.isPending}
              className="px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              style={{
                background: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
            <Link
              href="/dashboard"
              className="px-3 py-1.5 text-sm font-medium"
              style={{
                background: 'var(--bg-secondary)',
                border: '0.5px solid var(--border-mid)',
                borderRadius: 'var(--radius-md)',
                color: 'var(--text-primary)',
                textDecoration: 'none',
              }}
            >
              Go to dashboard
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main
      className="flex min-h-screen items-center justify-center px-4"
      style={{ background: 'var(--bg-tertiary)' }}
    >
      <div className="flex flex-col items-center gap-3 text-center">
        <Loader2
          className="h-6 w-6 animate-spin"
          style={{ color: 'var(--text-tertiary)' }}
        />
        <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
          Accepting workspace invitation&hellip;
        </p>
      </div>
    </main>
  );
}
