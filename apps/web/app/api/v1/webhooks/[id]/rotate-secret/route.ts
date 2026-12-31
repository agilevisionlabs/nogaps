import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import { rotateWebhookSecret } from '@/server/webhooks';

const uuidSchema = z.string().uuid();

export async function POST(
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

    const newSecret = await rotateWebhookSecret(db, ctx.workspaceId, id);
    if (!newSecret) {
      return jsonError('Webhook not found', 404);
    }
    return jsonOk({ signing_secret: newSecret });
  });
}
