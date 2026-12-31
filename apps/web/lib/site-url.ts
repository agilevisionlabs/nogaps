/**
 * Absolute base URL of the site, e.g. "https://nogaps.app".
 * Prefers NEXT_PUBLIC_SITE_URL (settable per-environment for SEO metadata),
 * falls back to AUTH_URL which is always configured for Auth.js.
 */
export function getSiteUrl(): string {
  const url =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.AUTH_URL?.trim() ||
    '';
  if (!url) {
    if (
      process.env.NODE_ENV === 'production' &&
      process.env.NEXT_PHASE !== 'phase-production-build'
    ) {
      throw new Error(
        'NEXT_PUBLIC_SITE_URL or AUTH_URL must be set in production'
      );
    }
    return 'http://localhost:4000';
  }
  return url.replace(/\/+$/, '');
}
