import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import { createApiKey, listApiKeys } from '@/server/api-keys';

export async function GET(request: NextRequest) {
  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const keys = await listApiKeys(db, ctx.workspaceId);
    return jsonOk(keys);
  });
}

const createSchema = z.object({
  name: z.string().min(1).max(100),
  expiresAt: z.string().datetime().optional(),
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

    const result = await createApiKey(db, {
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      name: parsed.data.name,
      expiresAt: parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null,
    });

    return jsonOk(result, 201);
  });
}
