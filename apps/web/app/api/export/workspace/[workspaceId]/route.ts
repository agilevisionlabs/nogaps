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
import { buildAccessiblePagesFilter } from '@/server/access';
import { enforceRateLimit } from '@/server/rate-limit';

const uuidSchema = z.string().uuid();
const MAX_EXPORT_FILES = 2000;
const MAX_EXPORT_BYTES = 100 * 1024 * 1024;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ workspaceId: string }> }
) {
  const { workspaceId } = await params;
  if (!uuidSchema.safeParse(workspaceId).success) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const userId = session.user.id;

  // Verify workspace membership
  const membership = await adminDb.query.workspaceMembers.findFirst({
    where: and(
      eq(workspaceMembers.workspaceId, workspaceId),
      eq(workspaceMembers.userId, userId)
    ),
  });
  if (!membership) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const userRole = membership.role as WorkspaceRole;
  if (userRole === 'guest') {
    return NextResponse.json(
      { error: 'Guests cannot export workspaces' },
      { status: 403 }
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

  // Get workspace config
  const workspace = await adminDb.query.workspaces.findFirst({
    where: eq(workspaces.id, workspaceId),
  });
  if (!workspace) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Export only active pages and attachments that the user is authorized to
  // view (respecting private spaces and restricted guest access).
  const exportResult = await withWorkspace(workspaceId, async (db) => {
    const accessFilter = await buildAccessiblePagesFilter(db, {
      workspaceId,
      userId,
      userRole,
    });

    if (!accessFilter.allowed) {
      return { allowed: false as const, entries: [] };
    }

    const pageConditions = [
      eq(pages.workspaceId, workspaceId),
      isNull(pages.deletedAt),
    ];
    if (accessFilter.condition) {
      pageConditions.push(accessFilter.condition);
    }

    const [authorizedPages, workspaceSpaces] = await Promise.all([
      db
        .select({
          id: pages.id,
          spaceId: pages.spaceId,
          parentPageId: pages.parentPageId,
          filePath: pages.filePath,
        })
        .from(pages)
        .where(and(...pageConditions)),
      db
        .select({ id: spaces.id, gitPath: spaces.gitPath })
        .from(spaces)
        .where(eq(spaces.workspaceId, workspaceId)),
    ]);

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
                eq(attachments.workspaceId, workspaceId),
                inArray(attachments.pageId, pageIds)
              )
            )
        : [];

    const entries = buildHierarchicalExportPlan({
      pages: authorizedPages,
      spaces: workspaceSpaces,
      attachments: authorizedAttachments,
      includeSpacePrefix: true,
    });

    return { allowed: true as const, entries };
  });

  if (!exportResult.allowed) {
    return NextResponse.json(
      { error: 'No accessible content to export' },
      { status: 403 }
    );
  }

  if (exportResult.entries.length > MAX_EXPORT_FILES) {
    return NextResponse.json(
      { error: 'Export exceeds maximum file count' },
      { status: 413 }
    );
  }

  const backend = createBackend(workspace);
  const zip = new JSZip();
  let totalBytes = 0;

  for (const entry of exportResult.entries) {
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
  const filename = `${workspace.slug}_${formatExportDate()}.zip`;

  return new NextResponse(webStream, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}
