import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import { revokeApiKey } from '@/server/api-keys';

const uuidSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid API key ID', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const revoked = await revokeApiKey(db, ctx.workspaceId, id);
    if (!revoked) {
      return jsonError('API key not found', 404);
    }
    return jsonOk({ success: true });
  });
}
