import { getGithubSyncQueue, type GithubSyncJobData } from './queue';

export async function enqueueGithubSync(
  integrationId: string,
  trigger: GithubSyncJobData['trigger']
): Promise<void> {
  const queue = getGithubSyncQueue();
  // No custom jobId — BullMQ dedupes by ID across all states including
  // completed, which would block legitimate re-runs after the first one
  // finishes. Worker concurrency + idempotent push (skips when up-to-date)
  // are sufficient protection against rapid clicks.
  await queue.add(`gh-sync:${trigger}`, { integrationId, trigger });
}
