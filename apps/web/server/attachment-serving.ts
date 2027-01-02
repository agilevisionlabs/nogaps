import 'server-only';

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@nogaps/auth';
import {
  adminDb,
  workspaces,
  workspaceMembers,
  pages,
  shareLinks,
  type attachments,
} from '@nogaps/db';
import { eq, and, isNull } from 'drizzle-orm';
import type { WorkspaceRole } from '@nogaps/shared';

import {
  verifyAttachmentShareToken,
  type AttachmentShareTokenPayload,
} from '@/server/attachment-share-token';
import { requirePageAccessById } from '@/server/access';
import { createWorkspaceStorageBackend } from '@/server/storage-backend';
import { sniffInlineRasterImage } from '@/lib/attachment-urls';

export interface AttachmentAuthContext {
  userId: string | null;
  shareAccess: AttachmentShareTokenPayload | null;
}

export type AttachmentRecord = Pick<
  typeof attachments.$inferSelect,
  'id' | 'workspaceId' | 'pageId' | 'filePath' | 'filename' | 'mimeType'
>;

export async function resolveAttachmentAuthContext(
  request: NextRequest
): Promise<
  | { ok: true; context: AttachmentAuthContext }
  | { ok: false; response: NextResponse }
> {
  const shareToken = request.nextUrl.searchParams.get('shareToken');
  const shareAccess = shareToken
    ? await verifyAttachmentShareToken(shareToken)
    : null;
  const session = await auth();
  const userId = session?.user?.id || null;

  if (!userId && !shareAccess) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }
  return { ok: true, context: { userId, shareAccess } };
}

function isAllowedByShareToken(
  shareAccess: AttachmentShareTokenPayload,
  attachment: Pick<AttachmentRecord, 'id' | 'filePath'>,
  primaryAllowlist: 'id' | 'path'
): boolean {
  const idCheck: [string[] | undefined, string] = [
    shareAccess.allowedAttachmentIds,
    attachment.id.toLowerCase(),
  ];
  const pathCheck: [string[] | undefined, string] = [
    shareAccess.allowedPaths,
    attachment.filePath,
  ];
  const [primary, fallback] =
    primaryAllowlist === 'id' ? [idCheck, pathCheck] : [pathCheck, idCheck];
  const active = primary[0] !== undefined ? primary : fallback;
  return active[0] === undefined || active[0].includes(active[1]);
}

const notFound = () =>
  NextResponse.json({ error: 'Not found' }, { status: 404 });

export async function serveAuthorizedAttachment({
  attachment,
  authContext,
  primaryAllowlist,
}: {
  attachment: AttachmentRecord | null | undefined;
  authContext: AttachmentAuthContext;
  primaryAllowlist: 'id' | 'path';
}): Promise<NextResponse> {
  if (!attachment?.pageId) return notFound();

  const { userId, shareAccess } = authContext;
  let authorized = false;

  if (userId) {
    const membership = await adminDb.query.workspaceMembers.findFirst({
      where: and(
        eq(workspaceMembers.workspaceId, attachment.workspaceId),
        eq(workspaceMembers.userId, userId)
      ),
    });

    if (membership) {
      try {
        await requirePageAccessById({
          workspaceId: attachment.workspaceId,
          userId,
          userRole: membership.role as WorkspaceRole,
          pageId: attachment.pageId,
          action: 'view_page',
        });
        authorized = true;
      } catch {
        // Fallback to share-token authorization when present.
      }
    }
  }

  if (!authorized && shareAccess) {
    if (
      shareAccess.pageId !== attachment.pageId ||
      shareAccess.workspaceId !== attachment.workspaceId ||
      !isAllowedByShareToken(shareAccess, attachment, primaryAllowlist)
    ) {
      return notFound();
    }

    const [linkRow] = await adminDb
      .select({ link: shareLinks })
      .from(shareLinks)
      .innerJoin(pages, eq(pages.id, shareLinks.pageId))
      .where(
        and(eq(shareLinks.id, shareAccess.shareLinkId), isNull(pages.deletedAt))
      )
      .limit(1);

    const link = linkRow?.link;
    if (
      !link ||
      link.workspaceId !== attachment.workspaceId ||
      link.pageId !== attachment.pageId ||
      (link.expiresAt && link.expiresAt < new Date())
    ) {
      return notFound();
    }

    authorized = true;
  }

  if (!authorized) return notFound();

  const workspace = await adminDb.query.workspaces.findFirst({
    where: eq(workspaces.id, attachment.workspaceId),
  });
  if (!workspace) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
  }

  const backend = createWorkspaceStorageBackend(workspace);

  try {
    const content = await backend.readFile(attachment.filePath);
    const inlineMime = sniffInlineRasterImage(content, attachment.mimeType);
    const encodedFilename = encodeURIComponent(attachment.filename);

    return new NextResponse(new Uint8Array(content), {
      headers: {
        'Content-Type': inlineMime ?? 'application/octet-stream',
        'Content-Disposition': `${inlineMime ? 'inline' : 'attachment'}; filename*=UTF-8''${encodedFilename}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': inlineMime
          ? "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'"
          : "sandbox; default-src 'none'",
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
}
