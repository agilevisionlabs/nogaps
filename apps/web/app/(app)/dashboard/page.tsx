'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SLUG_PATTERN, slugify } from '@nogaps/shared';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { buildInviteDestination } from '@/lib/invite-redirect';
import { Plus, Briefcase, ArrowRight, Loader2, Mail } from 'lucide-react';
import { AccountMenu } from '@/components/account-menu';
import { FormField } from '@/components/ui/form-field';
import { QueryErrorState } from '@/components/ui/query-error-state';

function CreateParamSync({ onOpenCreate }: { onOpenCreate: () => void }) {
  const searchParams = useSearchParams();
  const shouldCreate = searchParams.get('create') === '1';

  useEffect(() => {
    if (shouldCreate) {
      onOpenCreate();
    }
  }, [shouldCreate, onOpenCreate]);

  return null;
}

export default function DashboardPage() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const {
    data: workspaces,
    isLoading,
    error: workspacesError,
    refetch: refetchWorkspaces,
    isFetching: workspacesFetching,
  } = trpc.workspace.list.useQuery();
  const {
    data: myInvitations,
    isLoading: invitesLoading,
    error: invitesError,
    refetch: refetchInvites,
    isFetching: invitesFetching,
  } = trpc.workspace.myInvitations.useQuery();
  const [showCreate, setShowCreate] = useState(false);
  const [acceptingInviteId, setAcceptingInviteId] = useState<string | null>(
    null
  );

  const openCreate = useCallback(() => {
    setShowCreate(true);
  }, []);

  const acceptInviteById = trpc.workspace.acceptInviteById.useMutation({
    onMutate: ({ invitationId }) => {
      setAcceptingInviteId(invitationId);
    },
    onSuccess: (data) => {
      utils.workspace.list.invalidate();
      utils.workspace.myInvitations.invalidate();
      router.push(
        buildInviteDestination(data.workspaceSlug, data.targetPagePath)
      );
    },
    onError: () => {
      setAcceptingInviteId(null);
    },
  });

  const isInitialLoading =
    (isLoading && !workspacesError) ||
    (invitesLoading && !invitesError && !workspacesError);

  const hasWorkspaces = workspaces && workspaces.length > 0;
  const hasInvitations = myInvitations && myInvitations.length > 0;

  return (
    <div className="flex min-h-screen flex-col">
      <header
        className="sticky top-0 z-30 w-full border-b"
        style={{
          backgroundColor: 'var(--bg-primary)',
          borderColor: 'var(--border-weak)',
        }}
      >
        <div className="flex h-16 w-full items-center justify-between px-4 sm:px-6">
          <Link
            href="/dashboard"
            className="text-lg font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            NoGaps
          </Link>
          <AccountMenu variant="topbar" />
        </div>
      </header>

      {isInitialLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2
            className="h-6 w-6 animate-spin"
            style={{ color: 'var(--text-tertiary)' }}
          />
        </div>
      ) : (
        <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-12 sm:px-6">
          <Suspense fallback={null}>
            <CreateParamSync onOpenCreate={openCreate} />
          </Suspense>

          {invitesError && !workspacesError && (
            <QueryErrorState
              variant="inline"
              error={invitesError}
              title="Unable to load pending invitations"
              message="A temporary connection issue prevented your pending invitations from loading. Please try again."
              onRetry={refetchInvites}
              isRetrying={invitesFetching}
              className="mb-8"
            />
          )}

          {hasInvitations && (
            <section
              className="mb-8 rounded-lg p-5"
              style={{
                border: '1px solid var(--border-mid)',
                backgroundColor: 'var(--bg-secondary)',
              }}
            >
              <h2
                className="flex items-center gap-2 text-sm font-semibold"
                style={{ color: 'var(--text-primary)' }}
              >
                <Mail className="h-4 w-4" />
                Pending workspace invitations
              </h2>
              <ul className="mt-3 space-y-2">
                {myInvitations.map((inv) => {
                  const isAccepting =
                    acceptInviteById.isPending && acceptingInviteId === inv.id;
                  return (
                    <li
                      key={inv.id}
                      className="flex items-center justify-between gap-3 rounded-md px-3 py-2.5"
                      style={{
                        backgroundColor: 'var(--bg-primary)',
                        border: '1px solid var(--border-weak)',
                      }}
                    >
                      <div className="min-w-0">
                        <p
                          className="truncate text-sm font-medium"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {inv.workspaceName}
                        </p>
                        <p
                          className="text-xs"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          Role: {inv.role} · Expires{' '}
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (acceptInviteById.isPending) return;
                          acceptInviteById.mutate({ invitationId: inv.id });
                        }}
                        disabled={acceptInviteById.isPending}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-white transition-opacity ${
                          isAccepting ? 'cursor-wait opacity-80' : ''
                        }`}
                        style={{ backgroundColor: 'var(--accent)' }}
                      >
                        {isAccepting && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        Accept
                      </button>
                    </li>
                  );
                })}
              </ul>
              {acceptInviteById.error && (
                <p className="mt-2 text-xs text-[var(--error-text)]">
                  {formatTrpcError(acceptInviteById.error)}
                </p>
              )}
            </section>
          )}

          <h1
            className="text-2xl font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Your Workspaces
          </h1>
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            Select a workspace to get started, or create a new one.
          </p>

          {workspacesError ? (
            <QueryErrorState
              error={workspacesError}
              resource="workspaces"
              onRetry={() => {
                void refetchWorkspaces();
                if (invitesError) {
                  void refetchInvites();
                }
              }}
              isRetrying={workspacesFetching}
              className="mt-6 min-h-[260px]"
            />
          ) : (
            <>
              {hasWorkspaces && (
                <ul className="mt-8 space-y-2">
                  {workspaces.map((ws) => (
                    <li key={ws.id}>
                      <Link
                        href={`/${ws.slug}`}
                        className="flex items-center justify-between rounded-lg px-4 py-3 transition-colors"
                        style={{
                          border: '1px solid var(--border-weak)',
                          backgroundColor: 'var(--bg-primary)',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.borderColor =
                            'var(--border-mid)';
                          e.currentTarget.style.backgroundColor =
                            'var(--bg-secondary)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.borderColor =
                            'var(--border-weak)';
                          e.currentTarget.style.backgroundColor =
                            'var(--bg-primary)';
                        }}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md"
                            style={{
                              backgroundColor: 'var(--bg-secondary)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            <Briefcase className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p
                              className="truncate text-sm font-medium"
                              style={{ color: 'var(--text-primary)' }}
                            >
                              {ws.name}
                            </p>
                            <p
                              className="truncate text-xs"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              /{ws.slug}
                            </p>
                          </div>
                        </div>
                        <ArrowRight
                          className="h-4 w-4 shrink-0"
                          style={{ color: 'var(--text-tertiary)' }}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              {!hasWorkspaces && <CreateWorkspaceForm />}

              {hasWorkspaces && !showCreate && (
                <button
                  type="button"
                  onClick={() => setShowCreate(true)}
                  className="mt-6 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
                  style={{
                    border: '1px solid var(--border-weak)',
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--text-secondary)',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.backgroundColor =
                      'var(--bg-secondary)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.backgroundColor = 'var(--bg-primary)';
                  }}
                >
                  <Plus className="h-4 w-4" />
                  New workspace
                </button>
              )}
            </>
          )}

          {hasWorkspaces && showCreate && (
            <CreateWorkspaceForm onCancel={() => setShowCreate(false)} />
          )}
        </main>
      )}
    </div>
  );
}

function CreateWorkspaceForm({ onCancel }: { onCancel?: () => void }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [showSlugInput, setShowSlugInput] = useState(false);
  const [slugEdited, setSlugEdited] = useState(false);
  const [slug, setSlug] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const autoSlug = useMemo(() => slugify(name), [name]);
  const finalSlug = slugEdited ? slug : autoSlug;

  const createWorkspace = trpc.workspace.create.useMutation({
    onSuccess: (created) => {
      utils.workspace.list.invalidate();
      router.push(created.starterPath || `/${created.slug}`);
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    const trimmedSlug = finalSlug.trim();
    if (!trimmedName || !trimmedSlug) return;

    if (!SLUG_PATTERN.test(trimmedSlug)) {
      setShowSlugInput(true);
      setValidationError(
        'Workspace URL can only use lowercase letters, numbers, and hyphens.'
      );
      return;
    }

    setValidationError(null);
    createWorkspace.mutate({
      name: trimmedName,
      slug: trimmedSlug,
    });
  }

  const errorMessage =
    validationError ??
    (createWorkspace.error ? formatTrpcError(createWorkspace.error) : null);

  const isSubmitDisabled =
    createWorkspace.isPending || !name.trim() || !finalSlug.trim();

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-8 space-y-4 rounded-lg p-5"
      style={{
        border: '1px solid var(--border-weak)',
        backgroundColor: 'var(--bg-primary)',
      }}
    >
      <h2
        className="text-sm font-medium"
        style={{ color: 'var(--text-primary)' }}
      >
        Create workspace
      </h2>

      <FormField id="ws-name" label="Name" required>
        {(controlProps) => (
          <input
            {...controlProps}
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="My Team"
            className="block w-full rounded-md px-3 py-1.5 text-sm shadow-sm focus:outline-none focus:ring-1"
            style={{
              border: '1px solid var(--border-mid)',
              color: 'var(--text-primary)',
              backgroundColor: 'var(--bg-primary)',
            }}
            onFocus={(e) => {
              e.currentTarget.style.borderColor = 'var(--accent)';
              e.currentTarget.style.boxShadow = '0 0 0 1px var(--accent)';
            }}
            onBlur={(e) => {
              e.currentTarget.style.borderColor = 'var(--border-mid)';
              e.currentTarget.style.boxShadow = 'none';
            }}
          />
        )}
      </FormField>

      {!showSlugInput ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span
              className="truncate"
              style={{ color: 'var(--text-secondary)' }}
            >
              URL:{' '}
              <span
                className="font-mono"
                style={{ color: 'var(--text-primary)' }}
              >
                /{finalSlug || 'my-team'}
              </span>
            </span>
            <button
              type="button"
              onClick={() => setShowSlugInput(true)}
              className="shrink-0 font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--accent)' }}
            >
              Edit URL
            </button>
          </div>
          {errorMessage && (
            <p role="alert" className="text-xs text-[var(--error-text)]">
              {errorMessage}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-1">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowSlugInput(false)}
              className="text-xs font-medium underline-offset-2 hover:underline"
              style={{ color: 'var(--text-secondary)' }}
            >
              Hide URL
            </button>
          </div>
          <FormField
            id="ws-slug"
            label="Workspace URL"
            required
            hint="Used in your workspace link. Use lowercase letters, numbers, and hyphens."
            error={errorMessage}
          >
            {(controlProps) => (
              <input
                {...controlProps}
                type="text"
                value={finalSlug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder="my-team"
                className="block w-full rounded-md px-3 py-1.5 text-sm shadow-sm focus:outline-none focus:ring-1"
                style={{
                  border: '1px solid var(--border-mid)',
                  color: 'var(--text-primary)',
                  backgroundColor: 'var(--bg-primary)',
                }}
                onFocus={(e) => {
                  e.currentTarget.style.borderColor = 'var(--accent)';
                  e.currentTarget.style.boxShadow = '0 0 0 1px var(--accent)';
                }}
                onBlur={(e) => {
                  e.currentTarget.style.borderColor = 'var(--border-mid)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              />
            )}
          </FormField>
        </div>
      )}

      <div className="flex items-center gap-2 pt-2">
        <button
          type="submit"
          disabled={isSubmitDisabled}
          title={
            !name.trim() || !finalSlug.trim()
              ? 'Enter a workspace name to create'
              : undefined
          }
          className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 transition-colors"
          style={{ backgroundColor: 'var(--accent)' }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--accent-hover)';
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'var(--accent)';
          }}
        >
          {createWorkspace.isPending && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          Create
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-sm font-medium transition-colors"
            style={{ color: 'var(--text-secondary)' }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = 'var(--text-primary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = 'var(--text-secondary)';
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
