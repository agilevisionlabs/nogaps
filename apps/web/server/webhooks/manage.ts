import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { fetch as undiciFetch } from 'undici';
import type { Database } from '@nogaps/db';
import { adminDb, withWorkspace } from '@nogaps/db';
import { webhookEndpoints, webhookDeliveries } from '@nogaps/db';
import { encryptSecret, decryptSecret } from '../lib/secret-box';
import {
  validateWebhookTargetUrl,
  getPinnedWebhookDispatcher,
  readResponseBodyCapped,
} from './targets';
import {
  ALL_WEBHOOK_EVENT_TYPES,
  type WebhookEventType,
  type WebhookPayload,
} from './events';

const MAX_ENDPOINTS_PER_WORKSPACE = 10;

function generateSigningSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function decryptWebhookSigningSecret(
  storedSecret: string,
  workspaceId: string,
  endpointId: string
): string {
  const aad = `${workspaceId}:${endpointId}`;
  if (/^v\d+:/.test(storedSecret)) {
    return decryptSecret(storedSecret, aad);
  }
  try {
    return decryptSecret(storedSecret, aad);
  } catch {
    return storedSecret;
  }
}

export async function createWebhookEndpoint(params: {
  workspaceId: string;
  url: string;
  events: WebhookEventType[];
  description?: string;
}): Promise<{ id: string; signingSecret: string }> {
  await validateWebhookTargetUrl(params.url);

  const invalidEvents = params.events.filter(
    (e) => !ALL_WEBHOOK_EVENT_TYPES.includes(e)
  );
  if (invalidEvents.length > 0) {
    throw new Error(`Invalid event types: ${invalidEvents.join(', ')}`);
  }

  return withWorkspace(params.workspaceId, async (db) => {
    const existing = await db
      .select({ count: sql<number>`count(*)` })
      .from(webhookEndpoints)
      .where(eq(webhookEndpoints.workspaceId, params.workspaceId));

    if (existing[0].count >= MAX_ENDPOINTS_PER_WORKSPACE) {
      throw new Error(
        `Maximum of ${MAX_ENDPOINTS_PER_WORKSPACE} webhook endpoints reached`
      );
    }

    const endpointId = randomUUID();
    const signingSecret = generateSigningSecret();
    const encryptedSecret = encryptSecret(
      signingSecret,
      `${params.workspaceId}:${endpointId}`
    );

    const [inserted] = await db
      .insert(webhookEndpoints)
      .values({
        id: endpointId,
        workspaceId: params.workspaceId,
        url: params.url,
        signingSecret: encryptedSecret,
        events: params.events,
        description: params.description ?? '',
      })
      .returning({ id: webhookEndpoints.id });

    return { id: inserted.id, signingSecret };
  });
}

export async function listWebhookEndpoints(db: Database, workspaceId: string) {
  return db
    .select({
      id: webhookEndpoints.id,
      url: webhookEndpoints.url,
      description: webhookEndpoints.description,
      events: webhookEndpoints.events,
      enabled: webhookEndpoints.enabled,
      createdAt: webhookEndpoints.createdAt,
      updatedAt: webhookEndpoints.updatedAt,
    })
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.workspaceId, workspaceId))
    .orderBy(desc(webhookEndpoints.createdAt));
}

export async function updateWebhookEndpoint(
  workspaceId: string,
  id: string,
  updates: {
    url?: string;
    events?: WebhookEventType[];
    description?: string;
    enabled?: boolean;
  }
): Promise<boolean> {
  if (updates.url !== undefined) {
    await validateWebhookTargetUrl(updates.url);
  }
  if (updates.events !== undefined) {
    const invalid = updates.events.filter(
      (e) => !ALL_WEBHOOK_EVENT_TYPES.includes(e)
    );
    if (invalid.length > 0) {
      throw new Error(`Invalid event types: ${invalid.join(', ')}`);
    }
  }

  const setValues: Partial<typeof webhookEndpoints.$inferInsert> = {
    updatedAt: sql`now()` as unknown as Date,
  };
  if (updates.url !== undefined) setValues.url = updates.url;
  if (updates.events !== undefined) setValues.events = updates.events;
  if (updates.description !== undefined)
    setValues.description = updates.description;
  if (updates.enabled !== undefined) setValues.enabled = updates.enabled;

  return withWorkspace(workspaceId, async (db) => {
    const updated = await db
      .update(webhookEndpoints)
      .set(setValues)
      .where(
        and(
          eq(webhookEndpoints.id, id),
          eq(webhookEndpoints.workspaceId, workspaceId)
        )
      )
      .returning({ id: webhookEndpoints.id });

    return updated.length > 0;
  });
}

export async function deleteWebhookEndpoint(
  db: Database,
  workspaceId: string,
  id: string
): Promise<boolean> {
  await db
    .delete(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.webhookEndpointId, id),
        eq(webhookDeliveries.workspaceId, workspaceId)
      )
    );

  const deleted = await db
    .delete(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.id, id),
        eq(webhookEndpoints.workspaceId, workspaceId)
      )
    )
    .returning({ id: webhookEndpoints.id });

  return deleted.length > 0;
}

export async function rotateWebhookSecret(
  db: Database,
  workspaceId: string,
  id: string
): Promise<string | null> {
  const newSecret = generateSigningSecret();
  const encryptedSecret = encryptSecret(newSecret, `${workspaceId}:${id}`);

  const updated = await db
    .update(webhookEndpoints)
    .set({ signingSecret: encryptedSecret, updatedAt: sql`now()` })
    .where(
      and(
        eq(webhookEndpoints.id, id),
        eq(webhookEndpoints.workspaceId, workspaceId)
      )
    )
    .returning({ id: webhookEndpoints.id });

  if (updated.length === 0) {
    return null;
  }

  return newSecret;
}

export async function listWebhookDeliveries(
  db: Database,
  workspaceId: string,
  endpointId: string,
  limit = 20
) {
  const [endpoint] = await db
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.id, endpointId),
        eq(webhookEndpoints.workspaceId, workspaceId)
      )
    )
    .limit(1);

  if (!endpoint) {
    return null;
  }

  const safeLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.trunc(limit), 1), 100)
    : 20;

  return db
    .select({
      id: webhookDeliveries.id,
      eventType: webhookDeliveries.eventType,
      eventId: webhookDeliveries.eventId,
      responseStatus: webhookDeliveries.responseStatus,
      errorMessage: webhookDeliveries.errorMessage,
      attempt: webhookDeliveries.attempt,
      deliveredAt: webhookDeliveries.deliveredAt,
    })
    .from(webhookDeliveries)
    .where(
      and(
        eq(webhookDeliveries.webhookEndpointId, endpointId),
        eq(webhookDeliveries.workspaceId, workspaceId)
      )
    )
    .orderBy(desc(webhookDeliveries.deliveredAt))
    .limit(safeLimit);
}

export async function testWebhookEndpoint(
  endpointId: string,
  workspaceId: string
): Promise<{
  deliveryId: string;
  status: number | null;
  success: boolean;
  error?: string;
}> {
  const [endpoint] = await adminDb
    .select()
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.id, endpointId),
        eq(webhookEndpoints.workspaceId, workspaceId)
      )
    )
    .limit(1);

  if (!endpoint) {
    throw new Error('Webhook endpoint not found');
  }

  const signingSecret = decryptWebhookSigningSecret(
    endpoint.signingSecret,
    workspaceId,
    endpoint.id
  );

  const payload: WebhookPayload = {
    id: randomUUID(),
    type: 'page.updated',
    created_at: new Date().toISOString(),
    workspace_id: workspaceId,
    data: { _test: true },
  };

  const bodyStr = JSON.stringify(payload);
  const signature = createHmac('sha256', signingSecret)
    .update(bodyStr)
    .digest('hex');
  const deliveryId = randomUUID();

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

    await adminDb.insert(webhookDeliveries).values({
      id: deliveryId,
      workspaceId,
      webhookEndpointId: endpointId,
      eventType: payload.type,
      eventId: payload.id,
      payload,
      responseStatus: response.status,
      responseBody: responseBody.slice(0, 10_000),
      attempt: 1,
    });

    return {
      deliveryId,
      status: response.status,
      success: response.status >= 200 && response.status < 300,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Unknown error';

    await adminDb.insert(webhookDeliveries).values({
      id: deliveryId,
      workspaceId,
      webhookEndpointId: endpointId,
      eventType: payload.type,
      eventId: payload.id,
      payload,
      errorMessage,
      attempt: 1,
    });

    return { deliveryId, status: null, success: false, error: errorMessage };
  }
}
