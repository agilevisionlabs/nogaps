'use client';

import { useEffect, useId, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { useDocumentTitle } from '@/lib/use-document-title';
import { FormField } from '@/components/ui/form-field';
import {
  Loader2,
  ChevronRight,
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
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
  } = trpc.workspace.getBySlug.useQuery({ slug: workspaceSlug });

  useDocumentTitle(['GitHub Sync', 'Settings', workspace?.name]);

  if (wsLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  if (wsError || !workspace) {
    return (
      <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-10 sm:px-8">
        <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Workspace not found
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {formatTrpcError(
              wsError,
              'You do not have access to this workspace or it does not exist.'
            )}
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-block text-sm font-medium text-[var(--accent)] underline"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    );
  }

  const isAdmin = workspace.role === 'owner' || workspace.role === 'admin';
  if (!isAdmin) {
    const isGuest = workspace.role === 'guest';
    return (
      <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
        <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Access denied
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Only workspace owners and admins can manage GitHub sync.
          </p>
          <Link
            href={isGuest ? `/${workspaceSlug}` : `/${workspaceSlug}/settings`}
            className="mt-4 inline-block text-sm font-medium text-[var(--text-primary)] underline"
          >
            {isGuest ? 'Back to workspace' : 'Back to settings'}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl px-4 py-6 sm:px-8 sm:py-10">
      <nav className="flex flex-wrap items-center gap-1.5 text-sm text-[var(--text-secondary)]">
        <Link
          href={`/${workspaceSlug}`}
          className="truncate hover:text-[var(--text-primary)]"
        >
          {workspace.name}
        </Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        <Link
          href={`/${workspaceSlug}/settings`}
          className="hover:text-[var(--text-primary)]"
        >
          Settings
        </Link>
        <ChevronRight className="h-3.5 w-3.5 shrink-0" />
        <span className="text-[var(--text-primary)]">GitHub Sync</span>
      </nav>

      <h1 className="mt-6 flex items-center gap-2 text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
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
    <div className="mt-6 rounded-lg border border-amber-300 bg-[var(--amber-bg)] p-5">
      <h2 className="flex items-center gap-2 text-sm font-medium text-[var(--amber-text)]">
        <AlertCircle className="h-4 w-4" />
        Not available for this workspace
      </h2>
      <p className="mt-2 text-sm text-[var(--amber-text)] opacity-90">
        GitHub sync requires a git-backed workspace. This workspace uses S3
        storage. Contact support to migrate.
      </p>
    </div>
  );
}

function Body({ workspaceId }: { workspaceId: string }) {
  const utilsRoot = trpc.useUtils();
  const { data: integration, isLoading } = trpc.githubIntegrations.get.useQuery(
    { workspaceId },
    {
      refetchInterval: (q) =>
        q.state.data?.lastSyncStatus === 'running' ? 1500 : false,
    }
  );

  // Whenever the integration's status flips, refresh the runs list so the
  // history panel reflects the latest run without waiting for its own poll.
  useEffect(() => {
    if (!integration) return;
    utilsRoot.githubIntegrations.recentRuns.invalidate({ workspaceId });
  }, [
    integration?.lastSyncStatus,
    integration?.lastSyncedAt,
    utilsRoot,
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

  if (!integration) {
    return <ConnectForm workspaceId={workspaceId} />;
  }

  return <StatusCard workspaceId={workspaceId} integration={integration} />;
}

function ConnectForm({ workspaceId }: { workspaceId: string }) {
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('');
  const [token, setToken] = useState('');
  const utils = trpc.useUtils();

  const connect = trpc.githubIntegrations.connect.useMutation({
    onSuccess: () => {
      setRepoUrl('');
      setBranch('');
      setToken('');
      utils.githubIntegrations.get.invalidate();
    },
  });

  function handleSubmit(e: React.FormEvent) {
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
              className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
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
              className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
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
              className="block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 font-mono text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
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
            className="mt-2 text-xs text-red-600 dark:text-red-400"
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
  const utils = trpc.useUtils();
  const [showRotate, setShowRotate] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const update = trpc.githubIntegrations.update.useMutation({
    onSuccess: () => utils.githubIntegrations.get.invalidate(),
  });
  const syncNow = trpc.githubIntegrations.syncNow.useMutation({
    onMutate: async () => {
      await utils.githubIntegrations.get.cancel({ workspaceId });
      utils.githubIntegrations.get.setData({ workspaceId }, (prev) =>
        prev ? { ...prev, lastSyncStatus: 'running' } : prev
      );
    },
    onSettled: () => {
      utils.githubIntegrations.get.invalidate();
      utils.githubIntegrations.recentRuns.invalidate({ workspaceId });
    },
  });
  const disconnect = trpc.githubIntegrations.disconnect.useMutation({
    onSuccess: () => {
      utils.githubIntegrations.get.invalidate();
      utils.githubIntegrations.recentRuns.invalidate();
    },
  });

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

          {confirmDisconnect ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-red-600 dark:text-red-400">
                Disconnect?
              </span>
              <button
                type="button"
                onClick={() => disconnect.mutate({ workspaceId })}
                disabled={disconnect.isPending}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                {disconnect.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                Yes, disconnect
              </button>
              <button
                type="button"
                onClick={() => setConfirmDisconnect(false)}
                className="rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDisconnect(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-300 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/60 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Disconnect
            </button>
          )}
        </div>

        {(update.error || syncNow.error || disconnect.error) && (
          <p className="mt-3 text-xs text-red-600 dark:text-red-400">
            {formatTrpcError(update.error ?? syncNow.error ?? disconnect.error)}
          </p>
        )}

        {integration.lastSyncStatus === 'failed' &&
          integration.lastSyncError && (
            <div className="mt-4 rounded-md border border-red-300 bg-red-50 p-3 dark:border-red-900/60 dark:bg-red-950/40">
              <p className="text-xs font-medium text-red-800 dark:text-red-300">
                Last sync failed
              </p>
              <div className="mt-1 w-full min-w-0 overflow-x-auto">
                <pre className="whitespace-pre-wrap break-all text-xs text-red-700 dark:text-red-300">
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
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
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
  const utils = trpc.useUtils();
  const rotate = trpc.githubIntegrations.rotateToken.useMutation({
    onSuccess: () => {
      setToken('');
      utils.githubIntegrations.get.invalidate();
      onDone();
    },
  });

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
        className="mt-1 block w-full rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-3 py-1.5 font-mono text-sm text-[var(--text-primary)] shadow-sm focus:border-[var(--accent)]"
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
        <p className="mt-2 text-xs text-red-600 dark:text-red-400">
          {formatTrpcError(rotate.error)}
        </p>
      )}
    </form>
  );
}

function RecentRuns({ workspaceId }: { workspaceId: string }) {
  const { data: runs } = trpc.githubIntegrations.recentRuns.useQuery(
    { workspaceId, limit: 10 },
    { refetchInterval: 5000 }
  );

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
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-green-600 dark:text-green-400" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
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
