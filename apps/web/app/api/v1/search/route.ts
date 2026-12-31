import { type NextRequest } from 'next/server';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { buildAccessiblePagesFilter } from '@/server/access';
import { pages } from '@nogaps/db';

const uuidSchema = z.string().uuid();

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q');
  const spaceId = searchParams.get('spaceId');

  if (!q || q.length < 1 || q.length > 200) {
    return jsonError("Query parameter 'q' must be 1-200 characters", 400);
  }
  if (spaceId && !uuidSchema.safeParse(spaceId).success) {
    return jsonError('Invalid spaceId', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    const accessFilter = await buildAccessiblePagesFilter(db, {
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      userRole: ctx.userRole,
      spaceId: spaceId ?? undefined,
    });

    if (!accessFilter.allowed) {
      return spaceId ? jsonError('Space not found', 404) : jsonOk([]);
    }

    const conditions = [
      eq(pages.workspaceId, ctx.workspaceId),
      isNull(pages.deletedAt),
      sql`${pages.contentTsv} @@ plainto_tsquery('english', ${q})`,
    ];

    if (accessFilter.condition) {
      conditions.push(accessFilter.condition);
    }

    const results = await db
      .select({
        id: pages.id,
        title: pages.title,
        spaceId: pages.spaceId,
        filePath: pages.filePath,
        lastModifiedAt: pages.lastModifiedAt,
      })
      .from(pages)
      .where(and(...conditions))
      .limit(50);

    return jsonOk(results);
  });
}
