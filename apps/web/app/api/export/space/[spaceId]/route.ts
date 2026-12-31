import { Readable } from 'node:stream';
import { NextRequest, NextResponse } from 'next/server';
import JSZip from 'jszip';
import { auth } from '@nogaps/auth';
import { adminDb, withWorkspace } from '@nogaps/db';
import {
  attachments,
  pages,
  spaces,
  workspaces,
  workspaceMembers,
} from '@nogaps/db';
import { eq, and, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { WorkspaceRole } from '@nogaps/shared';

import {
  buildHierarchicalExportPlan,
  isExcludedPath,
  formatExportDate,
  createBackend,
} from '@/server/export-utils';
import {
  requireSpaceAccess,
  requireSpaceNavigationAccess,
} from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';
import { enforceRateLimit } from '@/server/rate-limit';

const uuidSchema = z.string().uuid();
const MAX_EXPORT_FILES = 2000;
const MAX_EXPORT_BYTES = 100 * 1024 * 1024;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
) {
  const { spaceId } = await params;
  if (!uuidSchema.safeParse(spaceId).success) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userId = session.user.id;

  // Look up the space
  const space = await adminDb.query.spaces.findFirst({
    where: eq(spaces.id, spaceId),
  });
  if (!space) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Verify workspace membership
  const membership = await adminDb.query.workspaceMembers.findFirst({
    where: and(
      eq(workspaceMembers.workspaceId, space.workspaceId),
      eq(workspaceMembers.userId, userId)
    ),
  });
  if (!membership) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const userRole = membership.role as WorkspaceRole;

  // Enforce private space & restricted guest access (returns 404 when unshared)
  let access;
  try {
    access = await requireSpaceNavigationAccess({
      workspaceId: space.workspaceId,
      userId,
      userRole,
      spaceId: space.id,
    });
  } catch (error) {
    return toNextErrorResponse(error, 'Not found');
  }

  if (userRole === 'guest' || !access.hasFullSpaceAccess) {
    return NextResponse.json(
      { error: 'Insufficient permissions to export this space' },
      { status: 403 }
    );
  }

  try {
    const { effectiveLevel } = await requireSpaceAccess({
      workspaceId: space.workspaceId,
      userId,
      userRole,
      spaceId: space.id,
      action: 'edit_page',
    });
    if (effectiveLevel !== 'editor' && effectiveLevel !== 'admin') {
      return NextResponse.json(
        { error: 'Insufficient permissions to export this space' },
        { status: 403 }
      );
    }
  } catch (error) {
    return toNextErrorResponse(
      error,
      'Insufficient permissions to export this space'
    );
  }

  if (
    !(await enforceRateLimit({
      key: `export:${userId}`,
      limit: 10,
      windowMs: 60_000,
    }))
  ) {
    return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });
  }

  // Get workspace for backend config
  const workspace = await adminDb.query.workspaces.findFirst({
    where: eq(workspaces.id, space.workspaceId),
  });
  if (!workspace) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Export only active, authorized pages and their attachments (never
  // soft-deleted pages or pages outside the user's permission scope).
  const exportEntries = await withWorkspace(space.workspaceId, async (db) => {
    const pageConditions = [
      eq(pages.workspaceId, space.workspaceId),
      eq(pages.spaceId, space.id),
      isNull(pages.deletedAt),
    ];

    const authorizedPages = await db
      .select({
        id: pages.id,
        spaceId: pages.spaceId,
        parentPageId: pages.parentPageId,
        filePath: pages.filePath,
      })
      .from(pages)
      .where(and(...pageConditions));

    const pageIds = authorizedPages
      .filter((p) => !isExcludedPath(p.filePath))
      .map((p) => p.id);

    const authorizedAttachments =
      pageIds.length > 0
        ? await db
            .select({
              pageId: attachments.pageId,
              filePath: attachments.filePath,
            })
            .from(attachments)
            .where(
              and(
                eq(attachments.workspaceId, space.workspaceId),
                inArray(attachments.pageId, pageIds)
              )
            )
        : [];

    return buildHierarchicalExportPlan({
      pages: authorizedPages,
      spaces: [{ id: space.id, gitPath: space.gitPath }],
      attachments: authorizedAttachments,
      includeSpacePrefix: false,
    });
  });

  if (exportEntries.length > MAX_EXPORT_FILES) {
    return NextResponse.json(
      { error: 'Export exceeds maximum file count' },
      { status: 413 }
    );
  }

  const backend = createBackend(workspace);
  const zip = new JSZip();
  let totalBytes = 0;

  for (const entry of exportEntries) {
    try {
      const content = await backend.readFile(entry.storagePath);
      if (totalBytes + content.length > MAX_EXPORT_BYTES) {
        return NextResponse.json(
          { error: 'Export exceeds maximum byte size' },
          { status: 413 }
        );
      }
      totalBytes += content.length;
      zip.file(entry.zipPath, content);
    } catch (err) {
      console.warn(`[export] Failed to read file ${entry.storagePath}:`, err);
    }
  }

  const nodeStream = zip.generateNodeStream({
    type: 'nodebuffer',
    streamFiles: true,
  });
  const webStream = Readable.toWeb(
    nodeStream as unknown as Readable
  ) as unknown as ReadableStream<Uint8Array>;
  const filename = `${workspace.slug}_${space.slug}_${formatExportDate()}.zip`;

  return new NextResponse(webStream, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
