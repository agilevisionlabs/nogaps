import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { adminDb, webhookEndpoints } from '@nogaps/db';
import { getWebhookQueue } from './queue';
import type { WebhookEvent, WebhookPayload } from './events';

export interface WebhookDeliveryJobData extends WebhookPayload {
  endpointId?: string;
}

export async function flushWebhookEvents(
  workspaceId: string,
  events: WebhookEvent[]
): Promise<void> {
  if (events.length === 0) return;

  const endpoints = await adminDb
    .select({
      id: webhookEndpoints.id,
      events: webhookEndpoints.events,
    })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.workspaceId, workspaceId),
        eq(webhookEndpoints.enabled, true)
      )
    );

  if (endpoints.length === 0) return;

  const queue = getWebhookQueue();

  for (const event of events) {
    const matchingEndpoints = endpoints.filter((ep) =>
      ep.events.includes(event.type)
    );
    if (matchingEndpoints.length === 0) continue;

    const eventId = randomUUID();
    const createdAt = new Date().toISOString();

    for (const endpoint of matchingEndpoints) {
      const jobData: WebhookDeliveryJobData = {
        id: eventId,
        type: event.type,
        created_at: createdAt,
        workspace_id: workspaceId,
        data: event.data,
        endpointId: endpoint.id,
      };

      await queue.add(`webhook:${event.type}`, jobData, {
        jobId: `${eventId}__${endpoint.id}`,
      });
    }
  }
}
