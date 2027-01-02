import { NextRequest, NextResponse } from 'next/server';
import { adminDb, attachments } from '@nogaps/db';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';

import {
  resolveAttachmentAuthContext,
  serveAuthorizedAttachment,
} from '@/server/attachment-serving';

const uuidSchema = z.uuid();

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

  const authResult = await resolveAttachmentAuthContext(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  const attachment = await adminDb.query.attachments.findFirst({
    where: and(
      eq(attachments.workspaceId, workspaceId),
      eq(attachments.filePath, filePath)
    ),
  });

  return serveAuthorizedAttachment({
    attachment,
    authContext: authResult.context,
    primaryAllowlist: 'path',
  });
}
