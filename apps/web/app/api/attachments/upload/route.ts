import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@nogaps/auth';
import { adminDb, withWorkspace } from '@nogaps/db';
import { workspaces, workspaceMembers, attachments } from '@nogaps/db';
import { eq, and } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import type { WorkspaceRole } from '@nogaps/shared';

import { requirePageAccessById } from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';
import { createWorkspaceStorageBackend } from '@/server/storage-backend';
import { validateAttachmentUpload } from '@/lib/attachment-urls';

const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const MAX_MULTIPART_CONTENT_LENGTH = MAX_ATTACHMENT_BYTES + 1024 * 1024;
const uuidSchema = z.string().uuid();

function sanitizeFilename(filename: string): string {
  const ext = path.posix
    .extname(path.posix.basename(filename))
    .toLowerCase()
    .replace(/[^.a-z0-9]/g, '')
    .slice(0, 16);
  const base = path.posix
    .basename(filename, ext)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  return `${base || 'file'}-${randomUUID()}${ext}`;
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const user = session.user;
  const userId = user.id;
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_MULTIPART_CONTENT_LENGTH
    ) {
      return NextResponse.json({ error: 'File is too large' }, { status: 413 });
    }
  }

  const formData = await request.formData();
  const file = formData.get('file') as File | null;
  const workspaceId = formData.get('workspaceId') as string | null;
  const pageId = formData.get('pageId') as string | null;

  if (!file || !workspaceId || !pageId) {
    return NextResponse.json(
      { error: 'Missing file, workspaceId, or pageId' },
      { status: 400 }
    );
  }

  if (
    !uuidSchema.safeParse(workspaceId).success ||
    !uuidSchema.safeParse(pageId).success
  ) {
    return NextResponse.json(
      { error: 'Invalid workspaceId or pageId' },
      { status: 400 }
    );
  }

  if (file.size > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json({ error: 'File is too large' }, { status: 413 });
  }

  // Verify workspace membership
  const membership = await adminDb.query.workspaceMembers.findFirst({
    where: and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, session.user.id)
    ),
  });

  if (!membership) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const userRole = membership.role as WorkspaceRole;
  let page: Awaited<ReturnType<typeof requirePageAccessById>>['page'];
  try {
    ({ page } = await requirePageAccessById({
      workspaceId,
      userId: session.user.id,
      userRole,
      pageId,
      action: 'edit_page',
    }));
  } catch (error) {
    return toNextErrorResponse(error, 'Unable to upload attachment');
  }

  // Get workspace for storage backend config
  const workspace = await adminDb.query.workspaces.findFirst({
    where: eq(workspaces.id, workspaceId),
  });

  if (!workspace) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 });
  }

  // Read file content and validate magic bytes + extension + MIME allowlist
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    return NextResponse.json({ error: 'File is too large' }, { status: 413 });
  }

  const validation = validateAttachmentUpload({
    buffer,
    filename: file.name || 'file',
    declaredMimeType: file.type,
  });
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 415 });
  }

  const storedFilename = sanitizeFilename(file.name || 'file');
  const pageDir = path.posix.dirname(page.filePath);
  const filePath = `${pageDir}/.attachments/${page.id}/${storedFilename}`;

  // Write to storage backend
  const backend = createWorkspaceStorageBackend(workspace);

  await backend.writeFile(filePath, buffer, {
    authorId: userId,
    authorName: user.name || 'Unknown',
    authorEmail: user.email || '',
    message: `Upload ${file.name}`,
  });

  // Record in DB
  const attachmentId = randomUUID();
  await withWorkspace(workspaceId, async (db) => {
    await db.insert(attachments).values({
      id: attachmentId,
      workspaceId,
      pageId: page.id,
      filePath,
      filename: file.name,
      mimeType: validation.mimeType,
      sizeBytes: BigInt(buffer.length),
      uploadedBy: userId,
    });
  });

  const url = `/api/attachments/${attachmentId}`;

  return NextResponse.json({ id: attachmentId, url, filePath });
}
