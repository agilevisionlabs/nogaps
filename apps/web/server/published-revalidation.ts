import 'server-only';

import { revalidatePath } from 'next/cache';
import { and, eq, inArray } from 'drizzle-orm';

import { adminDb, pages, shareLinks, workspaces } from '@nogaps/db';

export async function revalidatePublishedSlugsForPages(
  pageIds: string[]
): Promise<void> {
  const uniquePageIds = [...new Set(pageIds.filter(Boolean))];
  if (uniquePageIds.length === 0) return;

  const rows = await adminDb
    .select({
      publishedSlug: shareLinks.publishedSlug,
      workspaceSlug: workspaces.slug,
      filePath: pages.filePath,
    })
    .from(shareLinks)
    .innerJoin(workspaces, eq(workspaces.id, shareLinks.workspaceId))
    .leftJoin(pages, eq(pages.id, shareLinks.pageId))
    .where(
      and(
        inArray(shareLinks.pageId, uniquePageIds),
        eq(shareLinks.mode, 'published')
      )
    );

  const paths = new Set<string>();
  for (const row of rows) {
    if (row.publishedSlug) {
      paths.add(`/pub/${row.publishedSlug}`);
    }
    if (row.workspaceSlug && row.filePath) {
      paths.add(
        `/pub/${row.workspaceSlug}/${row.filePath.replace(/\.md$/, '')}`
      );
    }
  }

  for (const p of paths) {
    try {
      revalidatePath(p);
    } catch {
      // Ignore if invoked outside a Next.js request/render context (e.g. unit tests)
    }
  }
}

export async function revalidatePublishedSlugsForPage(
  pageId: string
): Promise<void> {
  await revalidatePublishedSlugsForPages([pageId]);
}
