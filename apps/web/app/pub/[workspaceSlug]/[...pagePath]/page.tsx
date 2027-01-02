import type { Metadata } from 'next';
import { cache } from 'react';

import { loadPublishedPage } from '@/server/published-page';
import {
  buildPublishedPageLdJson,
  buildPublishedPageMetadata,
  PublishedPageView,
  slugFrom,
  type PublishedPageParams,
} from './published-page-view';

// Content typography. The same stylesheet is imported by milkdown-editor.tsx
// for the authenticated editor — importing it here too is how the static
// `<article class="nogaps-content">` picks up the parallel `.nogaps-content`
// rules (headings, paragraphs, lists, code blocks, tables, images). Without
// this, the public page has no margins because Next only ships a CSS chunk
// when the importing module is actually loaded on that route.
import '@/components/editor/editor-styles.css';
import '@/components/published/published-styles.css';

// Origin renders at most once per URL every 60 seconds; everything else is
// served from the Next.js origin ISR cache / CDN. Requests carrying the
// `nogaps_pub_unlock` cookie are rewritten by middleware.ts to the
// force-dynamic `/pub-unlocked` route so protected pages never enter this
// shared cache.
export const revalidate = 60;
export const dynamicParams = true;

// Register this dynamic route for on-demand ISR in Next.js without querying
// the database at build time.
export function generateStaticParams() {
  return [];
}

const getPage = cache(async (slug: string) => loadPublishedPage(slug));

export async function generateMetadata({
  params,
}: {
  params: PublishedPageParams;
}): Promise<Metadata> {
  const p = await params;
  const slug = slugFrom(p);
  const result = await getPage(slug);
  return buildPublishedPageMetadata(result, slug);
}

export default async function PublishedPage({
  params,
}: {
  params: PublishedPageParams;
}) {
  const p = await params;
  const slug = slugFrom(p);
  const result = await getPage(slug);

  const serializedLdJson =
    result.status === 'ok'
      ? JSON.stringify(buildPublishedPageLdJson(result, slug))
          .replace(/</g, '\\u003c')
          .replace(/>/g, '\\u003e')
          .replace(/&/g, '\\u0026')
          .replace(/\u2028/g, '\\u2028')
          .replace(/\u2029/g, '\\u2029')
      : undefined;

  return (
    <PublishedPageView
      result={result}
      slug={slug}
      serializedLdJson={serializedLdJson}
    />
  );
}
