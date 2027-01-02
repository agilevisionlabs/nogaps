import { type NextRequest } from 'next/server';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { withApiAuthAndEvents, withApiWorkspace } from '@/server/api-auth';
import { jsonOk, jsonError } from '@/server/api-response';
import {
  buildAccessiblePagesFilter,
  requirePageAccessById,
  requireSpaceAccess,
} from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';
import {
  pages,
  PAGE_METADATA_COLUMNS,
  withWorkspace,
  workspaces,
} from '@nogaps/db';
import { stripMarkdownForExcerpt } from '@nogaps/markdown';

const uuidSchema = z.string().uuid();

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const spaceId = searchParams.get('spaceId');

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
    ];
    if (accessFilter.condition) {
      conditions.push(accessFilter.condition);
    }

    const rows = await db
      .select({
        id: pages.id,
        spaceId: pages.spaceId,
        parentPageId: pages.parentPageId,
        filePath: pages.filePath,
        title: pages.title,
        sortOrder: pages.sortOrder,
        lastModifiedAt: pages.lastModifiedAt,
        createdAt: pages.createdAt,
      })
      .from(pages)
      .where(and(...conditions))
      .orderBy(pages.sortOrder);

    return jsonOk(rows);
  });
}

const createSchema = z.object({
  title: z.string().min(1).max(200),
  spaceId: z.string().uuid(),
  parentPageId: z.string().uuid().optional(),
  content: z.string().max(2_000_000).default(''),
});

export async function POST(request: NextRequest) {
  return withApiAuthAndEvents(request, async (ctx, emit) => {
    const body = await request.json().catch(() => null);
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0].message, 400);
    }

    const { title, spaceId, parentPageId, content } = parsed.data;

    const slugify = (text: string) =>
      text
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '')
        .replace(/[\s_]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '');

    const prep = await withWorkspace(ctx.workspaceId, async (db) => {
      let space;
      try {
        if (parentPageId) {
          const parent = await requirePageAccessById({
            workspaceId: ctx.workspaceId,
            userId: ctx.userId,
            userRole: ctx.userRole,
            pageId: parentPageId,
            action: 'edit_page',
          });
          if (parent.space.id !== spaceId) {
            return {
              ok: false as const,
              response: jsonError(
                'Parent page must belong to the same space',
                400
              ),
            };
          }
          space = parent.space;
        } else {
          ({ space } = await requireSpaceAccess({
            workspaceId: ctx.workspaceId,
            userId: ctx.userId,
            userRole: ctx.userRole,
            spaceId,
            action: 'edit_page',
          }));
        }
      } catch (error) {
        return {
          ok: false as const,
          response: toNextErrorResponse(
            error,
            'Unable to authorize page creation'
          ),
        };
      }

      const baseSlug = slugify(title) || 'untitled';
      let filePath = `${space.gitPath}/${baseSlug}.md`;
      const existingRows = await db
        .select({ filePath: pages.filePath })
        .from(pages)
        .where(eq(pages.workspaceId, ctx.workspaceId));
      const existingPaths = new Set(existingRows.map((r) => r.filePath));
      if (existingPaths.has(filePath)) {
        let counter = 2;
        while (
          existingPaths.has(`${space.gitPath}/${baseSlug}-${counter}.md`)
        ) {
          counter++;
        }
        filePath = `${space.gitPath}/${baseSlug}-${counter}.md`;
      }

      const [workspace] = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, ctx.workspaceId))
        .limit(1);

      return { ok: true as const, filePath, workspace };
    });

    if (!prep.ok) return prep.response;

    const { filePath, workspace } = prep;

    const { serializePage } = await import('@nogaps/markdown');
    const { createWorkspaceStorageBackend } =
      await import('@/server/storage-backend');

    const authorName = ctx.userName || 'API';
    const backend = createWorkspaceStorageBackend(workspace);
    const serialized = serializePage({ title, authors: [authorName] }, content);

    const revision = await backend.writeFile(
      filePath,
      Buffer.from(serialized, 'utf-8'),
      {
        authorId: ctx.userId,
        authorName,
        authorEmail: ctx.userEmail,
        message: `Create page: ${title}`,
      }
    );

    const page = await withWorkspace(ctx.workspaceId, async (db) => {
      const [row] = await db
        .insert(pages)
        .values({
          workspaceId: ctx.workspaceId,
          spaceId,
          parentPageId: parentPageId ?? null,
          filePath,
          title,
          lastRevisionId: revision.id,
          lastModifiedAt: new Date(),
          lastModifiedBy: ctx.userId,
          contentTsv: sql`to_tsvector('english', ${title} || ' ' || ${content})`,
          contentPlain: stripMarkdownForExcerpt(content),
        })
        .returning(PAGE_METADATA_COLUMNS);
      return row;
    });

    emit({
      type: 'page.created',
      data: { id: page.id, title, spaceId, filePath },
    });

    return jsonOk(page, 201);
  });
}
