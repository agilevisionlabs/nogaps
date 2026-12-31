import { type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonError, jsonOk } from '@/server/api-response';
import { hasMinRole } from '@nogaps/permissions';
import { workspaceMembers, users } from '@nogaps/db';

export async function GET(request: NextRequest) {
  return withApiWorkspace(request, async (db, ctx) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required', 403);
    }

    const rows = await db
      .select({
        userId: workspaceMembers.userId,
        role: workspaceMembers.role,
        joinedAt: workspaceMembers.joinedAt,
        name: users.name,
        email: users.email,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, ctx.workspaceId));

    return jsonOk(rows);
  });
}
