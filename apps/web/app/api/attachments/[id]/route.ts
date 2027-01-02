import { NextRequest, NextResponse } from 'next/server';
import { adminDb, attachments } from '@nogaps/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import {
  resolveAttachmentAuthContext,
  serveAuthorizedAttachment,
} from '@/server/attachment-serving';

const uuidSchema = z.uuid();

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const authResult = await resolveAttachmentAuthContext(request);
  if (!authResult.ok) {
    return authResult.response;
  }

  // Find the attachment across all workspaces (admin query)
  const attachment = await adminDb.query.attachments.findFirst({
    where: eq(attachments.id, id),
  });

  return serveAuthorizedAttachment({
    attachment,
    authContext: authResult.context,
    primaryAllowlist: 'id',
  });
}
