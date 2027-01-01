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

  if (!integration.enabled) {
    await unregisterSchedule(integrationId);
    return;
  }

  const queue = getGithubSyncQueue();
  const data: GithubSyncJobData = { integrationId, trigger: 'scheduled' };
  await queue.upsertJobScheduler(
    repeatableJobKey(integrationId),
    { pattern: cronForCadence(integration.cadence) },
    { name: 'gh-sync:scheduled', data }
  );
}

export async function unregisterSchedule(integrationId: string): Promise<void> {
  const queue = getGithubSyncQueue();
  await queue.removeJobScheduler(repeatableJobKey(integrationId));
}

/**
 * Reconcile DB integrations → BullMQ job schedulers.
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

  // Remove orphaned schedulers.
  const schedulers = await queue.getJobSchedulers();
  for (const s of schedulers) {
    if (!s.key.startsWith(REPEATABLE_PREFIX)) continue;
    if (!desired.has(s.key)) {
      await queue.removeJobScheduler(s.key);
    }
  }

  // Ensure each enabled integration has a scheduler.
  const existingKeys = new Set(schedulers.map((s) => s.key));
  for (const integration of integrations) {
    if (!integration.enabled) continue;
    const key = repeatableJobKey(integration.id);
    if (existingKeys.has(key)) continue;
    const data: GithubSyncJobData = {
      integrationId: integration.id,
      trigger: 'scheduled',
    };
    await queue.upsertJobScheduler(
      key,
      { pattern: cronForCadence(integration.cadence) },
      { name: 'gh-sync:scheduled', data }
    );
  }
}
