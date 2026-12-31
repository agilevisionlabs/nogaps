import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { withApiWorkspace, withApiWorkspaceAndEvents } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { listAccessibleSpaces } from '@/server/access';
import { spaces } from '@nogaps/db';
import { hasMinRole } from '@nogaps/permissions';

export async function GET(request: NextRequest) {
  return withApiWorkspace(request, async (db, ctx) => {
    const accessible = await listAccessibleSpaces(db, {
      workspaceId: ctx.workspaceId,
      userId: ctx.userId,
      userRole: ctx.userRole,
    });

    const rows = accessible.map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      icon: s.icon,
      description: s.description,
      visibility: s.visibility,
      sortOrder: s.sortOrder,
      createdAt: s.createdAt,
    }));

    return jsonOk(rows);
  });
}

const createSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-z0-9-]+$/),
  icon: z.string().optional(),
  description: z.string().max(500).optional(),
  visibility: z.enum(['open', 'private']).default('open'),
});

export async function POST(request: NextRequest) {
  return withApiWorkspaceAndEvents(request, async (db, ctx, emit) => {
    if (!hasMinRole(ctx.userRole, 'admin')) {
      return jsonError('Admin role required to create spaces', 403);
    }

    const body = await request.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    const [space] = await db
      .insert(spaces)
      .values({
        workspaceId: ctx.workspaceId,
        name: parsed.data.name,
        slug: parsed.data.slug,
        icon: parsed.data.icon,
        description: parsed.data.description,
        visibility: parsed.data.visibility,
        gitPath: parsed.data.slug,
      })
      .returning();

    emit({
      type: 'space.created',
      data: { id: space.id, name: space.name, slug: space.slug },
    });

    return jsonOk(space, 201);
  });
}
