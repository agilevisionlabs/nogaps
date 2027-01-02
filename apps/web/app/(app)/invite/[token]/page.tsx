'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { signOut } from 'next-auth/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import {
  buildInviteDestination,
  buildSwitchAccountCallbackUrl,
} from '@/lib/invite-redirect';
import {
  Loader2,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileText,
  ArrowRight,
  LogOut,
} from 'lucide-react';

function formatRoleLabel(role: string | null): string {
  if (!role) return '';
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function formatPageLevelLabel(level: 'editor' | 'viewer' | null): string {
  if (level === 'editor') return 'Editor';
  if (level === 'viewer') return 'Viewer';
  return '';
}

export default function AcceptInvitePage() {
  const { token } = useParams<{ token: string }>();
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [switchingAccount, setSwitchingAccount] = useState(false);

  const previewQuery = useQuery(
    trpc.workspace.previewInvite.queryOptions(
      { token: token ?? '' },
      {
        enabled: Boolean(token),
        retry: false,
      }
    )
  );

  const acceptInvite = useMutation(
    trpc.workspace.acceptInvite.mutationOptions({
      onSuccess: (data) => {
        queryClient.invalidateQueries(trpc.workspace.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.myInvitations.pathFilter()
        );
        router.replace(
          buildInviteDestination(data.workspaceSlug, data.targetPagePath)
        );
      },
    })
  );

  async function handleSwitchAccount() {
    setSwitchingAccount(true);
    try {
      await signOut({
        callbackUrl: buildSwitchAccountCallbackUrl(token),
      });
    } catch {
      setSwitchingAccount(false);
    }
  }

  if (acceptInvite.isSuccess && acceptInvite.data) {
    const destinationLabel =
      acceptInvite.data.targetPageTitle ?? acceptInvite.data.workspaceName;
    return (
      <main
        className="flex min-h-screen items-center justify-center p-6"
        style={{ background: 'var(--bg-tertiary)' }}
      >
        <div
          className="w-full max-w-[460px] p-8 text-center"
          style={{
            background: 'var(--bg-primary)',
            border: '0.5px solid var(--border-weak)',
            borderRadius: 'var(--radius-lg)',
            boxShadow: '0 2px 12px rgba(31, 30, 28, 0.04)',
          }}
        >
          <div
            className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-lg"
            style={{ background: 'var(--teal-bg)' }}
          >
            <CheckCircle2
              className="h-5 w-5"
              style={{ color: 'var(--teal-text)' }}
              aria-hidden="true"
            />
          </div>
          <h1
            className="text-[20px] font-semibold leading-snug tracking-[-0.015em]"
            style={{ color: 'var(--text-primary)' }}
          >
            Invitation accepted
          </h1>
          <p
            className="mt-1.5 text-[14px] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            Redirecting you to {destinationLabel}&hellip;
          </p>
        </div>
      </main>
    );
  }

  if (previewQuery.isLoading || !token) {
    return (
      <main
        className="flex min-h-screen items-center justify-center p-6"
        style={{ background: 'var(--bg-tertiary)' }}
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2
            className="h-6 w-6 animate-spin"
            style={{ color: 'var(--text-tertiary)' }}
            aria-hidden="true"
          />
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Loading invitation details&hellip;
          </p>
        </div>
      </main>
    );
  }

  if (previewQuery.error || !previewQuery.data) {
    return (
      <main
        className="flex min-h-screen items-center justify-center p-6"
        style={{ background: 'var(--bg-tertiary)' }}
      >
        <div
          className="w-full max-w-[460px] p-8 text-center"
          style={{
            background: 'var(--bg-primary)',
            border: '0.5px solid var(--border-weak)',
            borderRadius: 'var(--radius-lg)',
            boxShadow: '0 2px 12px rgba(31, 30, 28, 0.04)',
          }}
        >
          <div
            className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-lg"
            style={{ background: 'var(--error-bg)' }}
          >
            <AlertCircle
              className="h-5 w-5"
              style={{ color: 'var(--error-text)' }}
              aria-hidden="true"
            />
          </div>
          <h1
            className="text-[20px] font-semibold leading-snug tracking-[-0.015em]"
            style={{ color: 'var(--text-primary)' }}
          >
            Unable to load invitation
          </h1>
          <p
            className="mt-1.5 text-[14px] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {previewQuery.error
              ? formatTrpcError(previewQuery.error)
              : 'Something went wrong while loading this invitation.'}
          </p>
          <footer className="mt-7 flex flex-col items-center gap-3.5">
            <button
              type="button"
              onClick={() => previewQuery.refetch()}
              disabled={previewQuery.isFetching}
              className="flex h-11 w-full items-center justify-center gap-2 px-4 text-[14px] font-medium text-white transition-colors disabled:opacity-50"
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
              className="text-[13px] transition-colors"
              style={{ color: 'var(--text-secondary)', textDecoration: 'none' }}
            >
              Go to dashboard
            </Link>
          </footer>
        </div>
      </main>
    );
  }

  const preview = previewQuery.data;
  const isValid = preview.status === 'valid';
  const isSwitchableError =
    preview.status === 'email_mismatch' ||
    preview.status === 'unverified_email';

  let heading = "You're invited to collaborate";
  let subtitle = 'Review the invitation details before joining.';

  switch (preview.status) {
    case 'email_mismatch':
      heading = 'Wrong account signed in';
      subtitle =
        'This invitation was issued for a different email address. Switch accounts to continue.';
      break;
    case 'unverified_email':
      heading = 'Email verification required';
      subtitle =
        'Verify your email address before accepting this invitation, or switch to a verified account.';
      break;
    case 'expired':
      heading = 'Invitation expired';
      subtitle =
        'This invitation link has expired. Ask a workspace admin to send a new invitation.';
      break;
    case 'already_accepted':
      heading = 'Invitation already accepted';
      subtitle = 'This invitation has already been used to join the workspace.';
      break;
    case 'not_found':
      heading = 'Invitation not found';
      subtitle =
        'This invitation link is invalid or has been revoked by a workspace admin.';
      break;
    case 'valid':
    default:
      break;
  }

  const hasSummaryRows = Boolean(
    preview.workspaceName || preview.targetPageTitle || preview.signedInEmail
  );

  return (
    <main
      className="flex min-h-screen items-center justify-center p-6"
      style={{ background: 'var(--bg-tertiary)' }}
    >
      <div
        className="w-full max-w-[460px] p-8"
        style={{
          background: 'var(--bg-primary)',
          border: '0.5px solid var(--border-weak)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: '0 2px 12px rgba(31, 30, 28, 0.04)',
        }}
      >
        <header className="mb-7 flex flex-col items-center text-center">
          {isValid ? (
            <div
              className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg"
              style={{
                background: 'var(--purple-bg)',
                border: '0.5px solid var(--border-weak)',
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo-icon.svg"
                alt=""
                className="h-5 w-5"
                aria-hidden="true"
              />
            </div>
          ) : isSwitchableError ? (
            <div
              className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg"
              style={{ background: 'var(--amber-bg)' }}
            >
              <AlertTriangle
                className="h-5 w-5"
                style={{ color: 'var(--amber-text)' }}
                aria-hidden="true"
              />
            </div>
          ) : preview.status === 'already_accepted' ? (
            <div
              className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg"
              style={{ background: 'var(--teal-bg)' }}
            >
              <CheckCircle2
                className="h-5 w-5"
                style={{ color: 'var(--teal-text)' }}
                aria-hidden="true"
              />
            </div>
          ) : (
            <div
              className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg"
              style={{ background: 'var(--error-bg)' }}
            >
              <AlertCircle
                className="h-5 w-5"
                style={{ color: 'var(--error-text)' }}
                aria-hidden="true"
              />
            </div>
          )}

          <h1
            className="text-[20px] font-semibold leading-snug tracking-[-0.015em]"
            style={{ color: 'var(--text-primary)' }}
          >
            {heading}
          </h1>
          <p
            className="mt-1.5 text-[14px] leading-relaxed"
            style={{ color: 'var(--text-secondary)' }}
          >
            {subtitle}
          </p>
        </header>

        {hasSummaryRows && (
          <section
            aria-label="Invitation details"
            className="mb-7 overflow-hidden rounded-lg"
            style={{
              background: 'var(--bg-secondary)',
              border: '0.5px solid var(--border-weak)',
            }}
          >
            {preview.workspaceName && (
              <div
                className="flex items-center justify-between gap-4 px-4 py-3.5"
                style={{
                  borderBottom:
                    preview.targetPageTitle || preview.signedInEmail
                      ? '0.5px solid var(--border-weak)'
                      : undefined,
                }}
              >
                <span
                  className="shrink-0 text-[13px] font-medium"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  Workspace
                </span>
                <span
                  className="text-right text-[13.5px] font-medium"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {preview.workspaceName}
                  {preview.role && (
                    <span
                      className="font-normal"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {' '}
                      (Role: {formatRoleLabel(preview.role)})
                    </span>
                  )}
                </span>
              </div>
            )}

            {preview.targetPageTitle && (
              <div
                className="flex items-center justify-between gap-3 px-4 py-3.5"
                style={{
                  borderBottom: preview.signedInEmail
                    ? '0.5px solid var(--border-weak)'
                    : undefined,
                }}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileText
                    className="h-4 w-4 shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                    aria-hidden="true"
                  />
                  <span
                    className="truncate text-[13.5px] font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {preview.targetPageTitle}
                  </span>
                </div>
                {preview.targetPageLevel && (
                  <span
                    className="inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium"
                    style={{
                      background: 'var(--purple-bg)',
                      color: 'var(--purple-text)',
                    }}
                  >
                    {formatPageLevelLabel(preview.targetPageLevel)}
                  </span>
                )}
              </div>
            )}

            {preview.signedInEmail && (
              <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0">
                  <span
                    className="block text-[12px] leading-tight"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Signed in as
                  </span>
                  <span
                    className="mt-0.5 block truncate text-[13.5px] font-medium"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {preview.signedInEmail}
                  </span>
                </div>
                {isValid && (
                  <button
                    type="button"
                    onClick={handleSwitchAccount}
                    disabled={switchingAccount || acceptInvite.isPending}
                    className="shrink-0 bg-transparent text-[13px] font-medium transition-opacity hover:opacity-80 disabled:opacity-50"
                    style={{
                      color: 'var(--accent-text)',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                    }}
                  >
                    Switch account
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {acceptInvite.error && (
          <div
            role="alert"
            className="mb-5 flex items-start gap-2 rounded-md p-3 text-sm"
            style={{
              background: 'var(--error-bg)',
              border: '0.5px solid var(--error-border)',
              color: 'var(--error-text)',
            }}
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <span>{formatTrpcError(acceptInvite.error)}</span>
          </div>
        )}

        <footer className="flex flex-col items-center gap-3.5">
          {isValid && (
            <button
              type="button"
              onClick={() => acceptInvite.mutate({ token })}
              disabled={acceptInvite.isPending || switchingAccount}
              className="flex h-11 w-full items-center justify-center gap-2 px-4 text-[14px] font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-50"
              style={{
                background: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {acceptInvite.isPending ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Accepting&hellip;</span>
                </>
              ) : (
                <>
                  <span>
                    {preview.targetPagePath
                      ? 'Accept and open page'
                      : 'Accept invitation'}
                  </span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          )}

          {isSwitchableError && (
            <button
              type="button"
              onClick={handleSwitchAccount}
              disabled={switchingAccount}
              className="flex h-11 w-full items-center justify-center gap-2 px-4 text-[14px] font-medium text-white transition-opacity hover:opacity-95 disabled:opacity-50"
              style={{
                background: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {switchingAccount ? (
                <>
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Signing out&hellip;</span>
                </>
              ) : (
                <>
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>Switch account</span>
                </>
              )}
            </button>
          )}

          {preview.status === 'already_accepted' && preview.workspaceSlug && (
            <Link
              href={buildInviteDestination(
                preview.workspaceSlug,
                preview.targetPagePath
              )}
              className="flex h-11 w-full items-center justify-center gap-2 px-4 text-[14px] font-medium text-white transition-opacity hover:opacity-95"
              style={{
                background: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                textDecoration: 'none',
              }}
            >
              <span>
                {preview.targetPagePath ? 'Open shared page' : 'Open workspace'}
              </span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}

          <Link
            href="/dashboard"
            className={
              preview.status === 'expired' || preview.status === 'not_found'
                ? 'flex h-11 w-full items-center justify-center px-4 text-[14px] font-medium transition-opacity hover:opacity-80'
                : 'text-[13px] transition-opacity hover:opacity-80'
            }
            style={
              preview.status === 'expired' || preview.status === 'not_found'
                ? {
                    background: 'var(--bg-secondary)',
                    border: '0.5px solid var(--border-mid)',
                    borderRadius: 'var(--radius-md)',
                    color: 'var(--text-primary)',
                    textDecoration: 'none',
                  }
                : {
                    color: 'var(--text-secondary)',
                    textDecoration: 'none',
                  }
            }
          >
            Go to dashboard
          </Link>
        </footer>
      </div>
    </main>
  );
}
