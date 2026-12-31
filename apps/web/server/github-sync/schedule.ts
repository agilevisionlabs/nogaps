import { eq } from 'drizzle-orm';
import { adminDb, githubIntegrations } from '@nogaps/db';

import {
  getGithubSyncQueue,
  repeatableJobKey,
  REPEATABLE_PREFIX,
  type GithubSyncJobData,
} from './queue';

const HOURLY_CRON = '0 * * * *';

function cronForCadence(cadence: string): string {
  switch (cadence) {
    case 'daily':
      return '0 6 * * *';
    case 'hourly':
    default:
      return HOURLY_CRON;
  }
}

/**
 * Register a repeatable BullMQ job for an integration.
 * Idempotent — calling again with the same key replaces the existing schedule.
 */
export async function registerSchedule(integrationId: string): Promise<void> {
  const [integration] = await adminDb
    .select()
    .from(githubIntegrations)
    .where(eq(githubIntegrations.id, integrationId))
    .limit(1);
  if (!integration) return;

  await unregisterSchedule(integrationId);
  if (!integration.enabled) return;

  const queue = getGithubSyncQueue();
  const data: GithubSyncJobData = { integrationId, trigger: 'scheduled' };
  await queue.add('gh-sync:scheduled', data, {
    repeat: { pattern: cronForCadence(integration.cadence) },
    jobId: repeatableJobKey(integrationId),
  });
}

export async function unregisterSchedule(integrationId: string): Promise<void> {
  const queue = getGithubSyncQueue();
  const repeatables = await queue.getRepeatableJobs();
  for (const r of repeatables) {
    if (r.id === repeatableJobKey(integrationId)) {
      await queue.removeRepeatableByKey(r.key);
    }
  }
}

/**
 * Reconcile DB integrations → BullMQ repeatable schedules.
 * Called once at worker startup so a fresh process picks up existing
 * integrations even if BullMQ's state was wiped.
 */
export async function reconcileSchedules(): Promise<void> {
  const queue = getGithubSyncQueue();
  const integrations = await adminDb
    .select({
      id: githubIntegrations.id,
      enabled: githubIntegrations.enabled,
      cadence: githubIntegrations.cadence,
    })
    .from(githubIntegrations);

  const desired = new Set(
    integrations.filter((i) => i.enabled).map((i) => repeatableJobKey(i.id))
  );

  // Remove orphaned repeatables.
  const repeatables = await queue.getRepeatableJobs();
  for (const r of repeatables) {
    if (!r.id) continue;
    if (!r.id.startsWith(REPEATABLE_PREFIX)) continue;
    if (!desired.has(r.id)) {
      await queue.removeRepeatableByKey(r.key);
    }
  }

  // Ensure each enabled integration has a repeatable.
  const existingIds = new Set(repeatables.map((r) => r.id).filter(Boolean));
  for (const integration of integrations) {
    if (!integration.enabled) continue;
    const key = repeatableJobKey(integration.id);
    if (existingIds.has(key)) continue;
    const data: GithubSyncJobData = {
      integrationId: integration.id,
      trigger: 'scheduled',
    };
    await queue.add('gh-sync:scheduled', data, {
      repeat: { pattern: cronForCadence(integration.cadence) },
      jobId: key,
    });
  }
}
