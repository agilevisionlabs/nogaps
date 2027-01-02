'use client';

import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { classifyQueryError, formatTrpcError } from '@/lib/format-error';
import { getPollingBackoffInterval } from '@/lib/query-cache-error';
import { useDocumentTitle } from '@/lib/use-document-title';
import { FormField } from '@/components/ui/form-field';
import { ConfirmAction } from '@/components/ui/confirm-action';
import { QueryErrorState } from '@/components/ui/query-error-state';
import {
  AdminOnlyNotice,
  useSettingsWorkspace,
} from '../_components/settings-context';
import {
  Loader2,
  Github,
  RefreshCw,
  Trash2,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  Pause,
  Play,
  Clock,
} from 'lucide-react';

export default function GithubIntegrationSettingsPage() {
  const { workspace, workspaceSlug, isAdmin } = useSettingsWorkspace();

  useDocumentTitle(['GitHub Sync', 'Settings', workspace.name]);

  if (!isAdmin) {
    return (
      <AdminOnlyNotice
        workspaceSlug={workspaceSlug}
        description="Only workspace owners and admins can manage GitHub sync."
      />
    );
  }

  return (
    <div>
      <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
        <Github className="h-6 w-6" />
        GitHub Sync
      </h1>
      <p className="mt-2 text-sm text-[var(--text-secondary)]">
        Mirror your workspace to a GitHub repo. Pushes happen automatically on
        an hourly or daily schedule and on demand. Push only — changes on GitHub
        are not pulled back.
      </p>

      {workspace.storageBackend !== 'git' ? (
        <UnsupportedStorageNotice />
      ) : (
        <Body workspaceId={workspace.id} />
      )}
    </div>
  );
}

function UnsupportedStorageNotice() {
  return (
    <div className="mt-6 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-bg)] p-5">
      <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--warning-text)]">
        <AlertCircle className="h-4 w-4" />
        Not available for this workspace
      </h2>
      <p className="mt-2 text-sm text-[var(--warning-text)] opacity-90">
        GitHub sync isn&apos;t available with this workspace&apos;s current
        configuration. Contact your workspace administrator for help enabling
        it.
      </p>
    </div>
  );
}

function Body({ workspaceId }: { workspaceId: string }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const {
    data: integration,
    isLoading,
    error,
    refetch,
    isFetching,
  } = useQuery(
    trpc.githubIntegrations.get.queryOptions(
      { workspaceId },
      {
        meta: { resource: 'github_integration' },
        refetchInterval: (q) =>
          q.state.data?.lastSyncStatus === 'running' ? 1500 : false,
      }
    )
  );

  // Whenever the integration's status flips, refresh the runs list so the
  // history panel reflects the latest run without waiting for its own poll.
  useEffect(() => {
    if (!integration) return;
    queryClient.invalidateQueries(
      trpc.githubIntegrations.recentRuns.queryFilter({ workspaceId })
    );
  }, [
    integration?.lastSyncStatus,
    integration?.lastSyncedAt,
    queryClient,
    trpc,
    workspaceId,
    integration,
  ]);

  if (isLoading) {
    return (
      <div className="mt-6 flex justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  if (error && integration === undefined) {
    return (
      <QueryErrorState
        error={error}
        resource="github_integration"
        onRetry={() => refetch()}
        isRetrying={isFetching}
        className="mt-6 min-h-[260px]"
      />
    );
  }

  if (!integration) {
    return <ConnectForm workspaceId={workspaceId} />;
  }

  return <StatusCard workspaceId={workspaceId} integration={integration} />;
}

function ConnectForm({ workspaceId }: { workspaceId: string }) {
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [token, setToken] = useState('');
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const connect = useMutation(
    trpc.githubIntegrations.connect.mutationOptions({
      onSuccess: () => {
        setRepoUrl('');
        setBranch('');
        setToken('');
        queryClient.invalidateQueries(trpc.githubIntegrations.get.pathFilter());
      },
    })
  );

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!repoUrl.trim() || !token.trim()) return;
    connect.mutate({
      workspaceId,
      repoUrl: repoUrl.trim(),
      branch: branch.trim() || undefined,
      token: token.trim(),
    });
  }

  const connectErrorId = useId();
  const isDisabled = connect.isPending || !repoUrl.trim() || !token.trim();
  const disabledTitle = !repoUrl.trim()
    ? 'Enter a GitHub repository URL or owner/repo'
    : !token.trim()
      ? 'Enter a personal access token'
      : undefined;

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-6 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5"
    >
      <h2 className="text-sm font-medium text-[var(--text-primary)]">
        Connect a repository
      </h2>

      <div className="mt-3 space-y-3">
        <FormField
          label="Repository"
          required
          invalid={Boolean(connect.error)}
          describedBy={connect.error ? connectErrorId : undefined}
        >
          {(controlProps) => (
            <input
              {...controlProps}
              type="text"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/owner/repo  or  owner/repo"
              className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent-text)]"
            />
          )}
        </FormField>

        <FormField
          label={
            <>
              Branch{' '}
              <span className="text-[var(--text-tertiary)]">
                (default: repo default)
              </span>
            </>
          }
        >
          {(controlProps) => (
            <input
              {...controlProps}
              type="text"
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              placeholder="main"
              className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent-text)]"
            />
          )}
        </FormField>

        <FormField
          label="Personal access token"
          required
          invalid={Boolean(connect.error)}
          describedBy={connect.error ? connectErrorId : undefined}
          hint={
            <>
              Needs{' '}
              <code className="rounded bg-[var(--bg-secondary)] px-1 font-mono">
                repo
              </code>{' '}
              scope (classic) or <em>Contents: read &amp; write</em>{' '}
              (fine-grained).{' '}
              <a
                href="https://github.com/settings/tokens"
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                Create one
              </a>
              .
            </>
          }
        >
          {(controlProps) => (
            <input
              {...controlProps}
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="ghp_… or github_pat_…"
              autoComplete="off"
              className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 font-mono text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent-text)]"
            />
          )}
        </FormField>

        <button
          type="submit"
          disabled={isDisabled}
          title={disabledTitle}
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {connect.isPending && (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          )}
          Connect
        </button>

        {connect.error && (
          <p
            id={connectErrorId}
            role="alert"
            className="mt-2 text-xs text-[var(--error-text)]"
          >
            {formatTrpcError(connect.error)}
          </p>
        )}
      </div>
    </form>
  );
}

interface Integration {
  id: string;
  repoOwner: string;
  repoName: string;
  repoUrl: string;
  branch: string;
  tokenLastFour: string;
  tokenScopes: string[] | null;
  enabled: boolean;
  cadence: string;
  lastSyncedAt: Date | null;
  lastSyncStatus: string | null;
  lastSyncError: string | null;
  lastPushedSha: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function StatusCard({
  workspaceId,
  integration,
}: {
  workspaceId: string;
  integration: Integration;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [showRotate, setShowRotate] = useState(false);

  const update = useMutation(
    trpc.githubIntegrations.update.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries(trpc.githubIntegrations.get.pathFilter()),
    })
  );
  const syncNow = useMutation(
    trpc.githubIntegrations.syncNow.mutationOptions({
      onMutate: async () => {
        await queryClient.cancelQueries(
          trpc.githubIntegrations.get.queryFilter({ workspaceId })
        );
        queryClient.setQueryData(
          trpc.githubIntegrations.get.queryKey({ workspaceId }),
          (prev) => (prev ? { ...prev, lastSyncStatus: 'running' } : prev)
        );
      },
      onSettled: () => {
        queryClient.invalidateQueries(trpc.githubIntegrations.get.pathFilter());
        queryClient.invalidateQueries(
          trpc.githubIntegrations.recentRuns.queryFilter({ workspaceId })
        );
      },
    })
  );
  const disconnect = useMutation(
    trpc.githubIntegrations.disconnect.mutationOptions({
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.githubIntegrations.get.pathFilter());
        queryClient.invalidateQueries(
          trpc.githubIntegrations.recentRuns.pathFilter()
        );
      },
    })
  );

  const cadenceSummary = !integration.enabled
    ? 'Scheduled auto-sync is paused'
    : integration.cadence === 'daily'
      ? 'Runs daily at 06:00 UTC'
      : 'Runs every hour';

  return (
    <section className="mt-6 space-y-4">
      <div className="min-w-0 rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-wide text-[var(--text-secondary)]">
              Connected to
            </p>
            <a
              href={integration.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-0.5 block truncate text-sm font-medium text-[var(--text-primary)] hover:underline"
            >
              {integration.repoOwner}/{integration.repoName}
            </a>
            <p className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-[var(--text-secondary)]">
              <span>branch</span>
              <code className="rounded bg-[var(--bg-secondary)] px-1 font-mono text-[var(--text-primary)]">
                {integration.branch}
              </code>
              <span>·</span>
              <span>token ending in</span>
              <code className="rounded bg-[var(--bg-secondary)] px-1 font-mono text-[var(--text-primary)]">
                {integration.tokenLastFour}
              </code>
            </p>
          </div>
          <div className="shrink-0 self-start">
            <StatusBadge
              status={integration.lastSyncStatus}
              enabled={integration.enabled}
            />
          </div>
        </div>

        {/* Schedule cadence selector */}
        <div className="mt-4 flex flex-col gap-2 border-t border-[var(--border-weak)] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
            <label
              htmlFor="gh-schedule-cadence"
              className="text-xs font-medium text-[var(--text-primary)]"
            >
              Schedule
            </label>
            <span className="text-xs text-[var(--text-secondary)]">
              ({cadenceSummary})
            </span>
          </div>
          <select
            id="gh-schedule-cadence"
            value={integration.cadence === 'daily' ? 'daily' : 'hourly'}
            onChange={(e) =>
              update.mutate({
                workspaceId,
                cadence: e.target.value as 'hourly' | 'daily',
              })
            }
            disabled={update.isPending}
            aria-label="Sync schedule cadence"
            className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50"
          >
            <option value="hourly">Hourly (every hour)</option>
            <option value="daily">Daily (06:00 UTC)</option>
          </select>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-weak)] pt-4">
          <button
            type="button"
            onClick={() => syncNow.mutate({ workspaceId })}
            disabled={
              syncNow.isPending || integration.lastSyncStatus === 'running'
            }
            title={
              integration.lastSyncStatus === 'running'
                ? 'A sync is currently in progress'
                : undefined
            }
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {syncNow.isPending || integration.lastSyncStatus === 'running' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Sync now
          </button>

          <button
            type="button"
            onClick={() =>
              update.mutate({ workspaceId, enabled: !integration.enabled })
            }
            disabled={update.isPending}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-50"
          >
            {integration.enabled ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {integration.enabled ? 'Pause auto-sync' : 'Resume auto-sync'}
          </button>

          <button
            type="button"
            onClick={() => setShowRotate(!showRotate)}
            aria-expanded={showRotate}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-mid)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Rotate token
          </button>

          <ConfirmAction
            trigger={
              <>
                <Trash2 className="h-3.5 w-3.5" />
                Disconnect
              </>
            }
            triggerClassName="inline-flex items-center gap-1.5 rounded-md border border-[var(--danger-border)] px-3 py-1.5 text-xs font-medium text-[var(--danger-text)] hover:bg-[var(--danger-bg-subtle)]"
            containerClassName="flex flex-wrap items-center gap-2"
            prompt={
              <span className="text-xs text-[var(--danger-text)]">
                Disconnect?
              </span>
            }
            confirmLabel={
              <>
                {disconnect.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Yes, disconnect
              </>
            }
            confirmClassName="inline-flex items-center gap-1.5 bg-[var(--danger)] px-3 py-1.5 hover:bg-[var(--danger-hover)]"
            groupAriaLabel="Confirm disconnecting GitHub integration"
            isPending={disconnect.isPending}
            onConfirm={() => disconnect.mutateAsync({ workspaceId })}
          />
        </div>

        {(update.error || syncNow.error || disconnect.error) && (
          <p className="mt-3 text-xs text-[var(--error-text)]">
            {formatTrpcError(update.error ?? syncNow.error ?? disconnect.error)}
          </p>
        )}

        {integration.lastSyncStatus === 'failed' &&
          integration.lastSyncError && (
            <div className="mt-4 rounded-md border border-[var(--error-border)] bg-[var(--error-bg)] p-3">
              <p className="text-xs font-medium text-[var(--error-text)]">
                Last sync failed
              </p>
              <div className="mt-1 w-full min-w-0 overflow-x-auto">
                <pre className="whitespace-pre-wrap break-all text-xs text-[var(--error-text)]">
                  {integration.lastSyncError}
                </pre>
              </div>
            </div>
          )}

        {showRotate && (
          <RotateTokenForm
            workspaceId={workspaceId}
            onDone={() => setShowRotate(false)}
          />
        )}
      </div>

      <RecentRuns workspaceId={workspaceId} />
    </section>
  );
}

function StatusBadge({
  status,
  enabled,
}: {
  status: string | null;
  enabled: boolean;
}) {
  if (!enabled) {
    return (
      <span className="rounded-full bg-[var(--bg-secondary)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
        Paused
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-info)] px-2 py-0.5 text-xs font-medium text-[var(--text-info)]">
        <Loader2 className="h-3 w-3 animate-spin" /> Syncing
      </span>
    );
  }
  if (status === 'success') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--teal-bg)] px-2 py-0.5 text-xs font-medium text-[var(--teal-text)]">
        <CheckCircle2 className="h-3 w-3" /> Active
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--error-bg)] px-2 py-0.5 text-xs font-medium text-[var(--error-text)]">
        <AlertCircle className="h-3 w-3" /> Failed
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[var(--bg-secondary)] px-2 py-0.5 text-xs font-medium text-[var(--text-secondary)]">
      Pending
    </span>
  );
}

function RotateTokenForm({
  workspaceId,
  onDone,
}: {
  workspaceId: string;
  onDone: () => void;
}) {
  const [token, setToken] = useState('');
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const rotate = useMutation(
    trpc.githubIntegrations.rotateToken.mutationOptions({
      onSuccess: () => {
        setToken('');
        queryClient.invalidateQueries(trpc.githubIntegrations.get.pathFilter());
        onDone();
      },
    })
  );

  const isDisabled = rotate.isPending || !token.trim();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!token.trim()) return;
        rotate.mutate({ workspaceId, token: token.trim() });
      }}
      className="mt-4 rounded-md border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-3"
    >
      <label
        htmlFor="gh-rotate-token"
        className="block text-xs font-medium text-[var(--text-secondary)]"
      >
        New token
      </label>
      <input
        id="gh-rotate-token"
        type="password"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder="ghp_… or github_pat_…"
        autoComplete="off"
        className="mt-1 block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 font-mono text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent-text)]"
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={isDisabled}
          title={
            !token.trim() ? 'Enter a new personal access token' : undefined
          }
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 py-1.5 text-xs font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {rotate.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Save
        </button>
        <button
          type="button"
          onClick={onDone}
          className="rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          Cancel
        </button>
      </div>
      {rotate.error && (
        <p className="mt-2 text-xs text-[var(--error-text)]">
          {formatTrpcError(rotate.error)}
        </p>
      )}
    </form>
  );
}

function RecentRuns({ workspaceId }: { workspaceId: string }) {
  const trpc = useTRPC();
  const {
    data: runs,
    error,
    refetch,
    isFetching,
  } = useQuery(
    trpc.githubIntegrations.recentRuns.queryOptions(
      { workspaceId, limit: 10 },
      {
        meta: { resource: 'github_integration' },
        refetchInterval: (q) =>
          getPollingBackoffInterval(q.state, 5000, 30_000),
      }
    )
  );

  if (error && runs === undefined) {
    const isTransient =
      classifyQueryError(error, { resource: 'github_integration' }).kind ===
      'transient';
    return (
      <QueryErrorState
        variant="inline"
        error={error}
        resource="github_integration"
        title={isTransient ? 'Unable to load recent syncs' : undefined}
        message={
          isTransient
            ? 'A temporary connection issue prevented recent sync history from loading. Please try again.'
            : undefined
        }
        onRetry={() => refetch()}
        isRetrying={isFetching}
      />
    );
  }

  if (!runs || runs.length === 0) return null;

  return (
    <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-primary)] p-4 sm:p-5">
      <h3 className="text-sm font-medium text-[var(--text-primary)]">
        Recent syncs
      </h3>
      <ul className="mt-3 divide-y divide-[var(--border-weak)]">
        {runs.map((run) => (
          <li
            key={run.id}
            className="flex flex-col gap-1 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex flex-wrap items-center gap-2">
              {run.status === 'success' ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--success-text)]" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--error-text)]" />
              )}
              <span className="font-medium text-[var(--text-primary)]">
                {run.status === 'success' ? 'Success' : 'Failed'}
              </span>
              <span className="text-[var(--text-tertiary)]">·</span>
              <span className="text-[var(--text-secondary)]">
                {run.trigger}
              </span>
              {run.commitToSha && (
                <>
                  <span className="text-[var(--text-tertiary)]">·</span>
                  <code className="rounded bg-[var(--bg-secondary)] px-1 font-mono text-[10px] text-[var(--text-secondary)]">
                    {run.commitToSha.slice(0, 7)}
                  </code>
                </>
              )}
            </div>
            <span className="text-[var(--text-secondary)]">
              {new Date(run.startedAt).toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
