import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { cache } from 'react';

import { loadPublishedPage } from '@/server/published-page';
import { SHARE_UNLOCK_COOKIE_NAME } from '@/server/share-unlock-cookie';
import {
  buildPublishedPageMetadata,
  PublishedPageView,
  slugFrom,
  type PublishedPageParams,
} from '@/app/pub/[workspaceSlug]/[...pagePath]/published-page-view';

import '@/components/editor/editor-styles.css';
import '@/components/published/published-styles.css';

// Internal rewrite target for /pub/[workspaceSlug]/[...pagePath] requests
// carrying the `nogaps_pub_unlock` cookie. Always dynamic so password-protected
// HTML and metadata never enter the Next.js origin ISR cache.
export const dynamic = 'force-dynamic';

const getUnlockedPage = cache(
  async (slug: string, unlockCookieValue?: string) =>
    loadPublishedPage(slug, undefined, { unlockCookieValue })
);

export async function generateMetadata({
  params,
}: {
  params: PublishedPageParams;
}): Promise<Metadata> {
  const p = await params;
  const slug = slugFrom(p);
  const cookieStore = await cookies();
  const unlockCookieValue = cookieStore.get(SHARE_UNLOCK_COOKIE_NAME)?.value;
  const result = await getUnlockedPage(slug, unlockCookieValue);
  return buildPublishedPageMetadata(result, slug);
}

export default async function UnlockedPublishedPage({
  params,
}: {
  params: PublishedPageParams;
}) {
  const p = await params;
  const slug = slugFrom(p);
  const cookieStore = await cookies();
  const unlockCookieValue = cookieStore.get(SHARE_UNLOCK_COOKIE_NAME)?.value;
  const result = await getUnlockedPage(slug, unlockCookieValue);

  return <PublishedPageView result={result} slug={slug} />;
}
