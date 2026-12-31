import type { MetadataRoute } from 'next';
import { getSiteUrl } from '@/lib/site-url';

export default function robots(): MetadataRoute.Robots {
  const siteUrl = getSiteUrl();

  // Most crawlers resolve conflicts by longest-match: `Allow: /pub/` lets
  // published pages through, but `Disallow: /pub/link/` (more specific) still
  // excludes token-based share URLs, and `Disallow: /` blocks the rest of
  // the authenticated app at the origin root.
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/pub/',
        disallow: ['/pub/link/', '/'],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  };
}
