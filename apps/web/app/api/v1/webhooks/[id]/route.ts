import { type NextRequest } from 'next/server';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { webhookEndpoints } from '@nogaps/db';
import { hasMinRole } from '@nogaps/permissions';
import type { WebhookEventType } from '@nogaps/shared';
import {
  updateWebhookEndpoint,
  deleteWebhookEndpoint,
} from '@/server/webhooks';

const uuidSchema = z.string().uuid();

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid webhook ID', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const [endpoint] = await db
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
      .where(
        and(
          eq(webhookEndpoints.id, id),
          eq(webhookEndpoints.workspaceId, ctx.workspaceId)
        )
      )
      .limit(1);

    if (!endpoint) return jsonError('Webhook not found', 404);
    return jsonOk(endpoint);
  });
}

const updateSchema = z.object({
  url: z.string().url().optional(),
  events: z.array(z.string()).min(1).optional(),
  description: z.string().max(200).optional(),
  enabled: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid webhook ID', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const body = await request.json().catch(() => null);
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    try {
      const updated = await updateWebhookEndpoint(db, ctx.workspaceId, id, {
        ...(parsed.data.url !== undefined ? { url: parsed.data.url } : {}),
        ...(parsed.data.events !== undefined
          ? { events: parsed.data.events as WebhookEventType[] }
          : {}),
        ...(parsed.data.description !== undefined
          ? { description: parsed.data.description }
          : {}),
        ...(parsed.data.enabled !== undefined
          ? { enabled: parsed.data.enabled }
          : {}),
      });
      if (!updated) {
        return jsonError('Webhook not found', 404);
      }
      return jsonOk({ success: true });
    } catch (err) {
      return jsonError(
        err instanceof Error ? err.message : 'Failed to update webhook',
        400
      );
    }
  });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid webhook ID', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const deleted = await deleteWebhookEndpoint(db, ctx.workspaceId, id);
    if (!deleted) {
      return jsonError('Webhook not found', 404);
    }
    return jsonOk({ success: true });
  });
}
