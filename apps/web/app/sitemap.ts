import type { MetadataRoute } from 'next';
import { eq, and, isNull, or, gt, sql } from 'drizzle-orm';

import { adminDb, shareLinks, pages } from '@nogaps/db';
import { getSiteUrl } from '@/lib/site-url';

// Render on demand — the build environment has no DB, so prerendering is
// not possible. Sitemap requests come almost exclusively from search-engine
// crawlers, so the cost of skipping the cache is negligible.
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = getSiteUrl();

  const rows = await adminDb
    .select({
      slug: shareLinks.publishedSlug,
      lastModifiedAt: pages.lastModifiedAt,
      createdAt: pages.createdAt,
    })
    .from(shareLinks)
    .innerJoin(pages, eq(pages.id, shareLinks.pageId))
    .where(
      and(
        eq(shareLinks.mode, 'published'),
        eq(shareLinks.allowIndexing, true),
        isNull(shareLinks.passwordHash),
        or(
          sql`${shareLinks.expiresAt} IS NULL`,
          gt(shareLinks.expiresAt, new Date())
        ),
        isNull(pages.deletedAt)
      )
    );

  return rows
    .filter((row): row is typeof row & { slug: string } => Boolean(row.slug))
    .map((row) => ({
      url: `${siteUrl}/pub/${row.slug}`,
      lastModified: row.lastModifiedAt ?? row.createdAt,
      changeFrequency: 'weekly',
      priority: 0.7,
    }));
}
