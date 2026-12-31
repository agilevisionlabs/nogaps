import { Worker, UnrecoverableError, type Job } from 'bullmq';
import { eq, sql } from 'drizzle-orm';
import {
  adminDb,
  githubIntegrations,
  githubSyncRuns,
  workspaces,
} from '@nogaps/db';

import { getValKeyConnection } from '../webhooks/queue';
import { flushWebhookEvents } from '../webhooks/emit';
import {
  resolveWorkspaceGitRepoPath,
  buildWorkspaceGitRepoPath,
} from '../storage-backend';
import { decryptSecret } from '../lib/secret-box';
import { GITHUB_SYNC_QUEUE_NAME, type GithubSyncJobData } from './queue';
import { pushWorkspaceToGithub, GithubPushError } from './push';

const RUN_HISTORY_LIMIT = 50;

const PERMANENT_PUSH_ERROR_CODES = new Set<GithubPushError['code']>([
  'AUTH_FAILED',
  'NOT_FAST_FORWARD',
  'EMPTY_LOCAL_REPO',
  'NO_LOCAL_BRANCH',
]);

export function isPermanentGithubPushError(err: unknown): boolean {
  return (
    err instanceof GithubPushError && PERMANENT_PUSH_ERROR_CODES.has(err.code)
  );
}

async function processJob(job: Job<GithubSyncJobData>): Promise<void> {
  const { integrationId, trigger } = job.data;

  const [integration] = await adminDb
    .select()
    .from(githubIntegrations)
    .where(eq(githubIntegrations.id, integrationId))
    .limit(1);

  if (!integration) {
    // Integration was deleted after job was enqueued — drop silently.
    return;
  }
  if (!integration.enabled && trigger === 'scheduled') {
    return;
  }

  const [workspace] = await adminDb
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, integration.workspaceId))
    .limit(1);

  if (!workspace) return;

  if (workspace.storageBackend !== 'git') {
    await recordFailure(
      integration.id,
      integration.workspaceId,
      trigger,
      'Workspace is not git-backed; GitHub sync is only available for git workspaces.'
    );
    return;
  }

  const repoPath = workspace.gitRepoPath?.trim()
    ? resolveWorkspaceGitRepoPath(workspace.gitRepoPath)
    : workspace.slug?.trim()
      ? buildWorkspaceGitRepoPath(workspace.slug)
      : null;

  if (!repoPath) {
    await recordFailure(
      integration.id,
      integration.workspaceId,
      trigger,
      'Workspace has no git repo path configured.'
    );
    return;
  }

  await adminDb
    .update(githubIntegrations)
    .set({ lastSyncStatus: 'running', updatedAt: sql`now()` })
    .where(eq(githubIntegrations.id, integration.id));

  const startedAt = new Date();
  const previousRemoteShaBeforePush = integration.lastPushedSha;

  let token: string;
  try {
    token = decryptSecret(integration.encryptedToken);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to decrypt token';
    await recordFailure(integration.id, integration.workspaceId, trigger, msg);
    return;
  }

  try {
    const outcome = await pushWorkspaceToGithub({
      repoPath,
      remoteUrl: integration.repoUrl,
      branch: integration.branch,
      token,
    });

    const finishedAt = new Date();

    await adminDb.insert(githubSyncRuns).values({
      integrationId: integration.id,
      workspaceId: integration.workspaceId,
      trigger,
      status: 'success',
      commitFromSha: outcome.previousRemoteSha ?? previousRemoteShaBeforePush,
      commitToSha: outcome.pushedSha,
      startedAt,
      finishedAt,
    });

    await adminDb
      .update(githubIntegrations)
      .set({
        lastSyncedAt: finishedAt,
        lastSyncStatus: 'success',
        lastSyncError: null,
        lastPushedSha: outcome.pushedSha,
        updatedAt: sql`now()`,
      })
      .where(eq(githubIntegrations.id, integration.id));

    await pruneOldRuns(integration.id);

    await flushWebhookEvents(integration.workspaceId, [
      {
        type: 'github.sync.succeeded',
        data: {
          integration_id: integration.id,
          repo_url: integration.repoUrl,
          branch: integration.branch,
          commit_sha: outcome.pushedSha,
          up_to_date: outcome.upToDate,
          trigger,
        },
      },
    ]);
  } catch (err) {
    const message = errorMessage(err);
    await recordFailure(
      integration.id,
      integration.workspaceId,
      trigger,
      message,
      startedAt
    );
    if (isPermanentGithubPushError(err)) {
      throw new UnrecoverableError(message);
    }
    // Re-throw transient errors so BullMQ records attempt + applies backoff.
    throw err;
  }
}

async function recordFailure(
  integrationId: string,
  workspaceId: string,
  trigger: GithubSyncJobData['trigger'],
  message: string,
  startedAt: Date = new Date()
): Promise<void> {
  const finishedAt = new Date();
  await adminDb.insert(githubSyncRuns).values({
    integrationId,
    workspaceId,
    trigger,
    status: 'failed',
    error: message.slice(0, 2000),
    startedAt,
    finishedAt,
  });

  await adminDb
    .update(githubIntegrations)
    .set({
      lastSyncedAt: finishedAt,
      lastSyncStatus: 'failed',
      lastSyncError: message.slice(0, 2000),
      updatedAt: sql`now()`,
    })
    .where(eq(githubIntegrations.id, integrationId));

  await pruneOldRuns(integrationId);

  await flushWebhookEvents(workspaceId, [
    {
      type: 'github.sync.failed',
      data: {
        integration_id: integrationId,
        error: message.slice(0, 500),
        trigger,
      },
    },
  ]);
}

function errorMessage(err: unknown): string {
  if (err instanceof GithubPushError) {
    return `[${err.code}] ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

async function pruneOldRuns(integrationId: string): Promise<void> {
  // Keep last RUN_HISTORY_LIMIT rows per integration.
  await adminDb.execute(sql`
    DELETE FROM github_sync_runs
    WHERE integration_id = ${integrationId}
      AND id NOT IN (
        SELECT id FROM github_sync_runs
        WHERE integration_id = ${integrationId}
        ORDER BY started_at DESC
        LIMIT ${RUN_HISTORY_LIMIT}
      )
  `);
}

let _worker: Worker | undefined;

export function startGithubSyncWorker(): void {
  if (_worker) return;
  if (process.env.GITHUB_SYNC_WORKER_ENABLED === 'false') return;

  _worker = new Worker<GithubSyncJobData>(GITHUB_SYNC_QUEUE_NAME, processJob, {
    connection: getValKeyConnection(),
    concurrency: 2,
  });

  _worker.on('failed', (job, err) => {
    console.error(
      `[github-sync-worker] Job ${job?.id} failed (attempt ${job?.attemptsMade}):`,
      err.message
    );
  });

  console.log('[github-sync-worker] Started');
}

export function stopGithubSyncWorker(): Promise<void> {
  if (!_worker) return Promise.resolve();
  const w = _worker;
  _worker = undefined;
  return w.close();
}
