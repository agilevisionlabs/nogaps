import { Queue } from 'bullmq';
import { getValKeyConnection } from '../webhooks/queue';

export const GITHUB_SYNC_QUEUE_NAME = 'nogaps-github-sync';

let _queue: Queue | undefined;

export function getGithubSyncQueue(): Queue {
  if (!_queue) {
    _queue = new Queue(GITHUB_SYNC_QUEUE_NAME, {
      connection: getValKeyConnection(),
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: { count: 200 },
        removeOnFail: { count: 500 },
      },
    });
  }
  return _queue;
}

export interface GithubSyncJobData {
  integrationId: string;
  trigger: 'scheduled' | 'manual' | 'initial';
}

// BullMQ rejects ':' in custom job IDs, so use '__' as the separator.
export const REPEATABLE_PREFIX = 'gh-sync-repeat__';

export function repeatableJobKey(integrationId: string): string {
  return `${REPEATABLE_PREFIX}${integrationId}`;
}

export function manualJobId(integrationId: string): string {
  return `gh-sync-manual__${integrationId}`;
}
