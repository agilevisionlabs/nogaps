import { NextResponse, type NextRequest } from 'next/server';

const PUBLIC_FILE_PATH =
  /\.(?:ico|png|jpg|jpeg|gif|webp|svg|css|js|map|woff2?|txt|xml)$/i;

// Cache for 60s at the CDN with a short 30s stale-while-revalidate window.
// Applied to published-slug pages (/pub/<ws>/*) when no unlock cookie is present
// so search engines and readers get a fast response while keeping revocation fresh.
const PUBLISHED_CACHE_CONTROL =
  'public, s-maxage=60, stale-while-revalidate=30';

const SHARE_UNLOCK_COOKIE_NAME = 'nogaps_pub_unlock';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "connect-src 'self' ws: wss:",
].join('; ');

function sanitizeCallbackUrl(pathname: string, search: string): string {
  const combined = `${pathname}${search}`.replace(/[\r\n\0]/g, '');
  if (!combined.startsWith('/') || combined.startsWith('//')) {
    return '/';
  }
  return combined;
}

function applyHeaders(
  res: NextResponse,
  pathname: string,
  req: NextRequest
): NextResponse {
  // Attachment serving routes set their own restrictive sandbox/image CSP.
  if (!pathname.startsWith('/api/attachments/')) {
    res.headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }

  if (pathname.startsWith('/pub/') || pathname.startsWith('/pub-unlocked/')) {
    res.headers.set('Referrer-Policy', 'no-referrer');
  }

  if (pathname.startsWith('/pub/') && !pathname.startsWith('/pub/link/')) {
    res.headers.set(
      'Cache-Control',
      req.cookies.has(SHARE_UNLOCK_COOKIE_NAME)
        ? 'private, no-store'
        : PUBLISHED_CACHE_CONTROL
    );
  } else if (
    pathname.startsWith('/pub/link/') ||
    pathname.startsWith('/pub-unlocked/')
  ) {
    res.headers.set('Cache-Control', 'private, no-store');
  } else if (pathname === '/api/trpc' || pathname.startsWith('/api/trpc/')) {
    res.headers.set('Cache-Control', 'no-store');
  }

  return res;
}

export default function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const callbackUrl = sanitizeCallbackUrl(pathname, search);

  // Strip/overwrite any incoming x-callback-url header on every request
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set('x-callback-url', callbackUrl);

  // Internal dynamic render target for cookie-unlocked /pub/* requests.
  // Block direct unauthenticated requests to /pub-unlocked/* while allowing
  // rewritten requests carrying the unlock cookie to reach the dynamic route.
  if (pathname === '/pub-unlocked' || pathname.startsWith('/pub-unlocked/')) {
    if (
      !pathname.startsWith('/pub-unlocked/') ||
      !req.cookies.has(SHARE_UNLOCK_COOKIE_NAME)
    ) {
      return new NextResponse('Not Found', {
        status: 404,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
    return applyHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      pathname,
      req
    );
  }

  // Route published-slug requests carrying an unlock cookie to a dedicated
  // force-dynamic route so password-protected HTML/metadata never enters the
  // shared Next.js origin ISR cache for /pub/[workspaceSlug]/[...pagePath].
  if (
    pathname.startsWith('/pub/') &&
    !pathname.startsWith('/pub/link/') &&
    req.cookies.has(SHARE_UNLOCK_COOKIE_NAME)
  ) {
    const rewriteUrl = req.nextUrl.clone();
    rewriteUrl.pathname = `/pub-unlocked${pathname.slice('/pub'.length)}`;
    return applyHeaders(
      NextResponse.rewrite(rewriteUrl, {
        request: { headers: requestHeaders },
      }),
      pathname,
      req
    );
  }

  // Public routes and API endpoints that perform their own auth / shareToken checks
  if (
    PUBLIC_FILE_PATH.test(pathname) ||
    pathname === '/' ||
    pathname.startsWith('/pub/') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/verify') ||
    pathname === '/api/health' ||
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/trpc') ||
    pathname.startsWith('/api/attachments/') ||
    pathname.startsWith('/api/v1') ||
    pathname.startsWith('/api/mcp') ||
    (pathname.startsWith('/api/dev/') &&
      process.env.NODE_ENV !== 'production' &&
      process.env.ALLOW_E2E_LOGIN === 'true') ||
    pathname.startsWith('/_next') ||
    pathname === '/favicon.ico' ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml'
  ) {
    return applyHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      pathname,
      req
    );
  }

  // Check for session cookie presence. Actual session validation
  // happens server-side in route handlers and tRPC procedures.
  // This avoids importing the full auth config (which pulls in pg/crypto)
  // into the edge runtime.
  const hasSession =
    req.cookies.has('authjs.session-token') ||
    req.cookies.has('__Secure-authjs.session-token');

  if (!hasSession) {
    const loginUrl = new URL('/login', req.url);
    loginUrl.searchParams.set('callbackUrl', callbackUrl);
    const res = NextResponse.redirect(loginUrl);
    return applyHeaders(res, pathname, req);
  }

  return applyHeaders(
    NextResponse.next({ request: { headers: requestHeaders } }),
    pathname,
    req
  );
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
