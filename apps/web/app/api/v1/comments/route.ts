import { type NextRequest } from 'next/server';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { withApiWorkspace, withApiWorkspaceAndEvents } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { requirePageAccessById } from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';
import { comments } from '@nogaps/db';

const uuidSchema = z.string().uuid();

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const pageId = searchParams.get('pageId');

  if (!pageId) {
    return jsonError("Query parameter 'pageId' is required", 400);
  }
  if (!uuidSchema.safeParse(pageId).success) {
    return jsonError('Invalid pageId', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    try {
      await requirePageAccessById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pageId,
        action: 'view_page',
      });
    } catch (error) {
      return toNextErrorResponse(error, 'Page not found');
    }

    const rows = await db
      .select()
      .from(comments)
      .where(
        and(
          eq(comments.workspaceId, ctx.workspaceId),
          eq(comments.pageId, pageId)
        )
      )
      .orderBy(comments.createdAt);

    return jsonOk(rows);
  });
}

const createSchema = z.object({
  pageId: z.string().uuid(),
  body: z.string().min(1).max(10000),
  blockId: z.string().optional(),
  parentId: z.string().uuid().optional(),
});

export async function POST(request: NextRequest) {
  return withApiWorkspaceAndEvents(request, async (db, ctx, emit) => {
    const body = await request.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    try {
      await requirePageAccessById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pageId: parsed.data.pageId,
        action: 'comment',
      });
    } catch (error) {
      return toNextErrorResponse(error, 'Unable to authorize comment creation');
    }

    if (parsed.data.parentId) {
      const [parent] = await db
        .select({ id: comments.id, pageId: comments.pageId })
        .from(comments)
        .where(
          and(
            eq(comments.id, parsed.data.parentId),
            eq(comments.workspaceId, ctx.workspaceId)
          )
        )
        .limit(1);

      if (!parent) {
        return jsonError('Parent comment not found', 404);
      }
      if (parent.pageId !== parsed.data.pageId) {
        return jsonError('Replies must belong to the same page', 400);
      }
    }

    const [comment] = await db
      .insert(comments)
      .values({
        workspaceId: ctx.workspaceId,
        pageId: parsed.data.pageId,
        authorId: ctx.userId,
        body: parsed.data.body,
        blockId: parsed.data.blockId,
        parentId: parsed.data.parentId,
      })
      .returning();

    emit({
      type: 'comment.created',
      data: { id: comment.id, pageId: parsed.data.pageId },
    });

    return jsonOk(comment, 201);
  });
}
