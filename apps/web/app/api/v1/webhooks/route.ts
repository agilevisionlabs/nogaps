import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import type { WebhookEventType } from '@nogaps/shared';
import { createWebhookEndpoint, listWebhookEndpoints } from '@/server/webhooks';

export async function GET(request: NextRequest) {
  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const endpoints = await listWebhookEndpoints(db, ctx.workspaceId);
    return jsonOk(endpoints);
  });
}

const createSchema = z.object({
  url: z.string().url(),
  events: z.array(z.string()).min(1),
  description: z.string().max(200).optional(),
});

export async function POST(request: NextRequest) {
  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const body = await request.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    try {
      const result = await createWebhookEndpoint(db, {
        workspaceId: ctx.workspaceId,
        url: parsed.data.url,
        events: parsed.data.events as WebhookEventType[],
        description: parsed.data.description,
      });

      return jsonOk(result, 201);
    } catch (err) {
      return jsonError(
        err instanceof Error ? err.message : 'Failed to create webhook',
        400
      );
    }
  });
}
