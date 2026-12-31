import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@nogaps/auth';
import { adminDb } from '@nogaps/db';
import {
  workspaces,
  workspaceMembers,
  attachments,
  pages,
  shareLinks,
} from '@nogaps/db';
import { eq, and, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { WorkspaceRole } from '@nogaps/shared';

import { verifyAttachmentShareToken } from '@/server/attachment-share-token';
import { requirePageAccessById } from '@/server/access';
import { createWorkspaceStorageBackend } from '@/server/storage-backend';
import { sniffInlineRasterImage } from '@/lib/attachment-urls';

const uuidSchema = z.string().uuid();

// Looks up an attachment by workspace + workspace-relative file path.
// Mirrors the [id] route's auth model — membership + per-page access, or a
// valid share token. Used by the editor and renderer to resolve relative
// image refs (e.g. ./.attachments/<pageId>/foo.png) baked into markdown.
export async function GET(request: NextRequest) {
  const search = request.nextUrl.searchParams;
  const workspaceId = search.get('workspaceId');
  const filePath = search.get('path');

  if (!workspaceId || !filePath) {
    return NextResponse.json(
      { error: 'workspaceId and path are required' },
      { status: 400 }
    );
  }
  if (!uuidSchema.safeParse(workspaceId).success) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (
    filePath.includes('\0') ||
    filePath.includes('..') ||
    filePath.startsWith('/')
  ) {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
  }

  const shareToken = search.get('shareToken');
  const shareAccess = shareToken
    ? await verifyAttachmentShareToken(shareToken)
    : null;
  const session = await auth();
  if (!session?.user?.id && !shareAccess) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const attachment = await adminDb.query.attachments.findFirst({
    where: and(
      eq(attachments.workspaceId, workspaceId),
      eq(attachments.filePath, filePath)
    ),
  });

  if (!attachment?.pageId) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let authorized = false;

  if (session?.user?.id) {
    const membership = await adminDb.query.workspaceMembers.findFirst({
      where: and(
        eq(workspaceMembers.workspaceId, attachment.workspaceId),
        eq(workspaceMembers.userId, session.user.id)
      ),
    });

    if (membership) {
      try {
        await requirePageAccessById({
          workspaceId: attachment.workspaceId,
          userId: session.user.id,
          userRole: membership.role as WorkspaceRole,
          pageId: attachment.pageId,
          action: 'view_page',
        });
        authorized = true;
      } catch {
        // Fallback to share-token auth if present.
      }
    }
  }

  if (!authorized && shareAccess) {
    if (
      shareAccess.pageId !== attachment.pageId ||
      shareAccess.workspaceId !== attachment.workspaceId
    ) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    if (
      shareAccess.allowedPaths !== undefined &&
      !shareAccess.allowedPaths.includes(attachment.filePath)
    ) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    if (
      shareAccess.allowedPaths === undefined &&
      shareAccess.allowedAttachmentIds !== undefined &&
      !shareAccess.allowedAttachmentIds.includes(attachment.id.toLowerCase())
    ) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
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
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    authorized = true;
  }

  if (!authorized) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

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

    if (inlineMime) {
      return new NextResponse(new Uint8Array(content), {
        headers: {
          'Content-Type': inlineMime,
          'Content-Disposition': `inline; filename*=UTF-8''${encodedFilename}`,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy':
            "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'",
          'Cache-Control': 'private, max-age=3600',
        },
      });
    }

    return new NextResponse(new Uint8Array(content), {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodedFilename}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
}
