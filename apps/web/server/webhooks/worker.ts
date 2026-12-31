import { Worker, type Job } from 'bullmq';
import { createHmac, randomUUID } from 'node:crypto';
import { eq, and, sql } from 'drizzle-orm';
import { fetch as undiciFetch } from 'undici';
import { adminDb } from '@nogaps/db';
import { webhookEndpoints, webhookDeliveries } from '@nogaps/db';
import { QUEUE_NAME, getValKeyConnection } from './queue';
import {
  validateWebhookTargetUrl,
  getPinnedWebhookDispatcher,
  readResponseBodyCapped,
} from './targets';
import { decryptWebhookSigningSecret } from './manage';
import type { WebhookPayload } from './events';
import type { WebhookDeliveryJobData } from './emit';

function signPayload(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

async function processWebhookJob(
  job: Job<WebhookDeliveryJobData>
): Promise<void> {
  const { endpointId } = job.data;
  const payload: WebhookPayload = {
    id: job.data.id,
    type: job.data.type,
    created_at: job.data.created_at,
    workspace_id: job.data.workspace_id,
    data: job.data.data,
  };

  const conditions = [
    eq(webhookEndpoints.workspaceId, payload.workspace_id),
    eq(webhookEndpoints.enabled, true),
    sql`${payload.type} = ANY(${webhookEndpoints.events})`,
  ];
  if (endpointId) {
    conditions.push(eq(webhookEndpoints.id, endpointId));
  }

  const endpoints = await adminDb
    .select()
    .from(webhookEndpoints)
    .where(and(...conditions));

  if (endpoints.length === 0) return;

  const bodyStr = JSON.stringify(payload);
  const errors: string[] = [];

  for (const endpoint of endpoints) {
    const deliveryId = randomUUID();
    const signingSecret = decryptWebhookSigningSecret(
      endpoint.signingSecret,
      endpoint.workspaceId,
      endpoint.id
    );
    const signature = signPayload(bodyStr, signingSecret);

    try {
      await validateWebhookTargetUrl(endpoint.url);

      const response = await undiciFetch(endpoint.url, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Nogaps-Signature': `sha256=${signature}`,
          'X-Nogaps-Event': payload.type,
          'X-Nogaps-Delivery': deliveryId,
          'User-Agent': 'Nogaps-Webhook/1.0',
        },
        body: bodyStr,
        signal: AbortSignal.timeout(10_000),
        dispatcher: getPinnedWebhookDispatcher(),
      });

      const responseBody = await readResponseBodyCapped(response, 10_240).catch(
        () => ''
      );
      const success = response.status >= 200 && response.status < 300;

      await adminDb.insert(webhookDeliveries).values({
        id: deliveryId,
        workspaceId: endpoint.workspaceId,
        webhookEndpointId: endpoint.id,
        eventType: payload.type,
        eventId: payload.id,
        payload,
        responseStatus: response.status,
        responseBody: responseBody.slice(0, 10_000),
        attempt: (job.attemptsMade ?? 0) + 1,
      });

      if (!success) {
        errors.push(`Endpoint ${endpoint.id}: HTTP ${response.status}`);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Unknown error';

      await adminDb.insert(webhookDeliveries).values({
        id: deliveryId,
        workspaceId: endpoint.workspaceId,
        webhookEndpointId: endpoint.id,
        eventType: payload.type,
        eventId: payload.id,
        payload,
        errorMessage,
        attempt: (job.attemptsMade ?? 0) + 1,
      });

      errors.push(`Endpoint ${endpoint.id}: ${errorMessage}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join('; '));
  }
}

let _worker: Worker | undefined;

export function startWebhookWorker(): void {
  if (_worker) return;
  if (process.env.WEBHOOK_WORKER_ENABLED === 'false') return;

  _worker = new Worker(QUEUE_NAME, processWebhookJob, {
    connection: getValKeyConnection(),
    concurrency: 5,
  });

  _worker.on('failed', (job, err) => {
    console.error(
      `[webhook-worker] Job ${job?.id} failed (attempt ${job?.attemptsMade}):`,
      err.message
    );
  });

  console.log('[webhook-worker] Started');
}

export function stopWebhookWorker(): Promise<void> {
  if (!_worker) return Promise.resolve();
  const w = _worker;
  _worker = undefined;
  return w.close();
}
