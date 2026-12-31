import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import { listWebhookDeliveries } from '@/server/webhooks';

const uuidSchema = z.string().uuid();

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid webhook ID', 400);
  }

  const { searchParams } = new URL(request.url);
  const rawLimit = Number.parseInt(searchParams.get('limit') ?? '20', 10);
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 20;

  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const deliveries = await listWebhookDeliveries(
      db,
      ctx.workspaceId,
      id,
      limit
    );
    if (deliveries === null) {
      return jsonError('Webhook not found', 404);
    }
    return jsonOk(deliveries);
  });
}
