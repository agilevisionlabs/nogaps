import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import { testWebhookEndpoint } from '@/server/webhooks';

const uuidSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid webhook ID', 400);
  }

  return withApiWorkspace(request, async (_db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    try {
      const result = await testWebhookEndpoint(id, ctx.workspaceId);
      return jsonOk(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Test failed';
      return jsonError(
        message,
        message === 'Webhook endpoint not found' ? 404 : 400
      );
    }
  });
}
