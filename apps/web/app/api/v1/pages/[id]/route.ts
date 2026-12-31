import { type NextRequest } from 'next/server';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withApiWorkspace, withApiWorkspaceAndEvents } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import { requirePageAccessById } from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';
import { revalidatePublishedSlugsForPage } from '@/server/published-revalidation';
import { pages, workspaces } from '@nogaps/db';
import { stripMarkdownForExcerpt } from '@nogaps/markdown';

const uuidSchema = z.string().uuid();

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid page ID', 400);
  }

  return withApiWorkspace(request, async (db, ctx) => {
    let page;
    try {
      ({ page } = await requirePageAccessById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pageId: id,
        action: 'view_page',
      }));
    } catch (error) {
      return toNextErrorResponse(error, 'Page not found');
    }

    const [workspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, ctx.workspaceId))
      .limit(1);

    const { parsePage } = await import('@nogaps/markdown');
    const { createWorkspaceStorageBackend } =
      await import('@/server/storage-backend');

    const backend = createWorkspaceStorageBackend(workspace);
    const raw = await backend.readFile(page.filePath);
    const parsed = parsePage(raw.toString('utf-8'));

    return jsonOk({
      ...page,
      content: parsed.content,
      frontmatter: parsed.frontmatter,
    });
  });
}

const updateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().max(2_000_000).optional(),
});

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid page ID', 400);
  }

  return withApiWorkspaceAndEvents(request, async (db, ctx, emit) => {
    const body = await request.json().catch(() => null);
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    let page;
    try {
      ({ page } = await requirePageAccessById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pageId: id,
        action: 'edit_page',
      }));
    } catch (error) {
      return toNextErrorResponse(error, 'Unable to authorize page update');
    }

    const [workspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, ctx.workspaceId))
      .limit(1);

    const { parsePage, serializePage } = await import('@nogaps/markdown');
    const { createWorkspaceStorageBackend } =
      await import('@/server/storage-backend');

    const backend = createWorkspaceStorageBackend(workspace);
    const existingRaw = await backend.readFile(page.filePath);
    const existingParsed = parsePage(existingRaw.toString('utf-8'));

    const authorName = ctx.userName || 'API';
    const existingAuthors = existingParsed.frontmatter.authors ?? [];
    const nextAuthors =
      existingAuthors.length > 0 ? existingAuthors : [authorName];

    const newTitle = parsed.data.title ?? page.title;
    const newContent = parsed.data.content ?? existingParsed.content;
    const serialized = serializePage(
      {
        ...existingParsed.frontmatter,
        title: newTitle,
        authors: nextAuthors,
      },
      newContent
    );

    const revision = await backend.writeFile(
      page.filePath,
      Buffer.from(serialized, 'utf-8'),
      {
        authorId: ctx.userId,
        authorName,
        authorEmail: ctx.userEmail,
        message: `Update page: ${newTitle}`,
      }
    );

    const [updated] = await db
      .update(pages)
      .set({
        title: newTitle,
        lastRevisionId: revision.id,
        lastModifiedAt: new Date(),
        lastModifiedBy: ctx.userId,
        contentTsv: sql`to_tsvector('english', ${newTitle} || ' ' || ${newContent})`,
        contentPlain: stripMarkdownForExcerpt(newContent),
      })
      .where(and(eq(pages.id, id), eq(pages.workspaceId, ctx.workspaceId)))
      .returning();

    await revalidatePublishedSlugsForPage(id);

    emit({
      type: 'page.updated',
      data: { id: updated.id, title: newTitle },
    });

    return jsonOk(updated);
  });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return jsonError('Invalid page ID', 400);
  }

  return withApiWorkspaceAndEvents(request, async (db, ctx, emit) => {
    let page;
    try {
      ({ page } = await requirePageAccessById({
        workspaceId: ctx.workspaceId,
        userId: ctx.userId,
        userRole: ctx.userRole,
        pageId: id,
        action: 'delete_page',
      }));
    } catch (error) {
      return toNextErrorResponse(error, 'Unable to authorize page deletion');
    }

    await db
      .update(pages)
      .set({ deletedAt: new Date() })
      .where(
        and(
          eq(pages.id, id),
          eq(pages.workspaceId, ctx.workspaceId),
          isNull(pages.deletedAt)
        )
      );

    await revalidatePublishedSlugsForPage(id);

    emit({
      type: 'page.deleted',
      data: { id: page.id, title: page.title },
    });

    return jsonOk({ success: true });
  });
}
