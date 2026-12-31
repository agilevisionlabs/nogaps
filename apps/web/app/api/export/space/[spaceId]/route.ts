import { NextRequest, NextResponse } from 'next/server';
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
  MAX_EXPORT_BYTES,
  MAX_EXPORT_FILES,
  buildHierarchicalExportPlan,
  createBackend,
  createExportZipResponse,
  formatExportDate,
  isExcludedPath,
  sumAttachmentBytes,
} from '@/server/export-utils';
import {
  requireSpaceAccess,
  requireSpaceNavigationAccess,
} from '@/server/access';
import { toNextErrorResponse } from '@/server/http-error';
import { enforceRateLimit } from '@/server/rate-limit';

const uuidSchema = z.string().uuid();

export async function GET(
  request: NextRequest,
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
  const { entries: exportEntries, estimatedAttachmentBytes } =
    await withWorkspace(space.workspaceId, async (db) => {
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
                sizeBytes: attachments.sizeBytes,
              })
              .from(attachments)
              .where(
                and(
                  eq(attachments.workspaceId, space.workspaceId),
                  inArray(attachments.pageId, pageIds)
                )
              )
          : [];

      const entries = buildHierarchicalExportPlan({
        pages: authorizedPages,
        spaces: [{ id: space.id, gitPath: space.gitPath }],
        attachments: authorizedAttachments,
        includeSpacePrefix: false,
      });

      const includedPaths = new Set(entries.map((e) => e.storagePath));
      const estimatedAttachmentBytes = sumAttachmentBytes(
        authorizedAttachments,
        includedPaths
      );

      return { entries, estimatedAttachmentBytes };
    });

  if (exportEntries.length > MAX_EXPORT_FILES) {
    return NextResponse.json(
      { error: 'Export exceeds maximum file count' },
      { status: 413 }
    );
  }

  if (estimatedAttachmentBytes > BigInt(MAX_EXPORT_BYTES)) {
    return NextResponse.json(
      { error: 'Export exceeds maximum byte size' },
      { status: 413 }
    );
  }

  const backend = createBackend(workspace);
  const filename = `${workspace.slug}_${space.slug}_${formatExportDate()}.zip`;

  return createExportZipResponse({
    entries: exportEntries,
    backend,
    filename,
    signal: request.signal,
  });
}
