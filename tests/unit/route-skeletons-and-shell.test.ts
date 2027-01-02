import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { hasDocumentMobileHeader } from '../../apps/web/lib/mobile-nav';
import {
  SIDEBAR_COLLAPSED_COOKIE_NAME,
  hasSidebarCollapsedCookie,
  parseSidebarCollapsedCookie,
  serializeSidebarCollapsedCookie,
} from '../../apps/web/lib/sidebar-preferences';
import { Skeleton } from '../../apps/web/components/ui/skeleton';
import {
  DashboardContentSkeleton,
  DashboardSkeleton,
  DocumentSkeleton,
  SearchResultsSkeleton,
  SearchSkeleton,
  SettingsContentSkeleton,
  SettingsRowsSkeleton,
  SidebarSpacesSkeleton,
} from '../../apps/web/components/ui/route-skeletons';

const webRequire = createRequire(
  path.resolve(__dirname, '../../apps/web/package.json')
);
const React = webRequire('react') as {
  createElement: (
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown;
};
const { renderToStaticMarkup } = webRequire('react-dom/server') as {
  renderToStaticMarkup: (element: unknown) => string;
};

// apps/web/tsconfig.json uses "jsx": "preserve", so tsx emits React.createElement
(globalThis as { React?: unknown }).React = React;

describe('sidebar collapsed cookie preferences', () => {
  it('parses truthy and falsy cookie values safely', () => {
    assert.equal(parseSidebarCollapsedCookie('1'), true);
    assert.equal(parseSidebarCollapsedCookie('true'), true);
    assert.equal(parseSidebarCollapsedCookie('0'), false);
    assert.equal(parseSidebarCollapsedCookie('false'), false);
    assert.equal(parseSidebarCollapsedCookie(''), false);
    assert.equal(parseSidebarCollapsedCookie(undefined), false);
    assert.equal(parseSidebarCollapsedCookie(null), false);
  });

  it('serializes cookie with Lax SameSite and optional Secure attribute', () => {
    const collapsed = serializeSidebarCollapsedCookie(true);
    assert.match(collapsed, new RegExp(`^${SIDEBAR_COLLAPSED_COOKIE_NAME}=1;`));
    assert.match(collapsed, /Path=\//);
    assert.match(collapsed, /SameSite=Lax/);
    assert.doesNotMatch(collapsed, /;\s*Secure\b/);

    const expandedSecure = serializeSidebarCollapsedCookie(false, {
      secure: true,
    });
    assert.match(
      expandedSecure,
      new RegExp(`^${SIDEBAR_COLLAPSED_COOKIE_NAME}=0;`)
    );
    assert.match(expandedSecure, /;\s*Secure$/);
  });

  it('detects whether the sidebar cookie is already present in document.cookie', () => {
    assert.equal(hasSidebarCollapsedCookie(''), false);
    assert.equal(hasSidebarCollapsedCookie('other=1; foo=bar'), false);
    assert.equal(
      hasSidebarCollapsedCookie(`foo=bar; ${SIDEBAR_COLLAPSED_COOKIE_NAME}=1`),
      true
    );
    assert.equal(
      hasSidebarCollapsedCookie(`${SIDEBAR_COLLAPSED_COOKIE_NAME}=0; foo=bar`),
      true
    );
  });
});

describe('deterministic mobile header route detection', () => {
  it('returns false for non-document workspace routes', () => {
    assert.equal(hasDocumentMobileHeader('/acme', 'acme'), false);
    assert.equal(hasDocumentMobileHeader('/acme/', 'acme'), false);
    assert.equal(hasDocumentMobileHeader('/acme/search', 'acme'), false);
    assert.equal(hasDocumentMobileHeader('/acme/search?q=test', 'acme'), false);
    assert.equal(hasDocumentMobileHeader('/acme/settings', 'acme'), false);
    assert.equal(
      hasDocumentMobileHeader('/acme/settings/members', 'acme'),
      false
    );
    assert.equal(
      hasDocumentMobileHeader('/acme/settings/api-keys/new', 'acme'),
      false
    );
    assert.equal(hasDocumentMobileHeader('/acme/docs', 'acme'), false);
    assert.equal(hasDocumentMobileHeader('/other/docs/intro', 'acme'), false);
    assert.equal(hasDocumentMobileHeader(null, 'acme'), false);
  });

  it('returns true for document routes at any depth and with query params', () => {
    assert.equal(hasDocumentMobileHeader('/acme/docs/intro', 'acme'), true);
    assert.equal(
      hasDocumentMobileHeader('/acme/docs/guides/getting-started', 'acme'),
      true
    );
    assert.equal(
      hasDocumentMobileHeader('/acme/docs/intro?view=history', 'acme'),
      true
    );
    assert.equal(hasDocumentMobileHeader('/my%20ws/docs/intro', 'my ws'), true);
  });
});

describe('Skeleton primitive and route skeletons', () => {
  it('renders Skeleton with theme tokens, reduced-motion pulse, and aria-hidden', () => {
    const defaultHtml = renderToStaticMarkup(
      React.createElement(Skeleton, { className: 'h-4 w-32' })
    );
    assert.match(defaultHtml, /aria-hidden="true"/);
    assert.match(defaultHtml, /motion-safe:animate-pulse/);
    assert.match(defaultHtml, /bg-\[var\(--bg-tertiary\)\]/);
    assert.match(defaultHtml, /h-4 w-32/);

    const subtleHtml = renderToStaticMarkup(
      React.createElement(Skeleton, { tone: 'subtle', className: 'h-6 w-20' })
    );
    assert.match(subtleHtml, /bg-\[var\(--bg-secondary\)\]/);
    assert.match(subtleHtml, /motion-safe:animate-pulse/);
  });

  it('renders DocumentSkeleton with 44px top bar, 38px tab bar, and optional mobile trigger', () => {
    const docHtml = renderToStaticMarkup(
      React.createElement(DocumentSkeleton, {
        showMobileTopBar: true,
        workspaceName: 'Acme Engineering',
        spaceName: 'Product Docs',
      })
    );
    assert.match(docHtml, /role="status"/);
    assert.match(docHtml, /aria-busy="true"/);
    assert.match(docHtml, /min-h-\[44px\]/);
    assert.match(docHtml, /min-h-\[38px\]/);
    assert.match(docHtml, /aria-label="Open navigation"/);
    assert.match(docHtml, /Acme Engineering/);
    assert.match(docHtml, /Product Docs/);
    assert.match(docHtml, /motion-safe:animate-pulse/);
    assert.doesNotMatch(docHtml, /animate-spin/);

    const shellFallbackHtml = renderToStaticMarkup(
      React.createElement(DocumentSkeleton, { showMobileTopBar: false })
    );
    assert.doesNotMatch(shellFallbackHtml, /aria-label="Open navigation"/);
    assert.match(shellFallbackHtml, /hidden min-h-\[44px\].*md:flex/);
  });

  it('renders dashboard, search, settings, and sidebar skeletons without spinners', () => {
    const rendered = [
      renderToStaticMarkup(React.createElement(DashboardSkeleton, null)),
      renderToStaticMarkup(React.createElement(DashboardContentSkeleton, null)),
      renderToStaticMarkup(React.createElement(SearchSkeleton, null)),
      renderToStaticMarkup(React.createElement(SearchResultsSkeleton, null)),
      renderToStaticMarkup(React.createElement(SettingsContentSkeleton, null)),
      renderToStaticMarkup(
        React.createElement(SettingsRowsSkeleton, { rows: 2 })
      ),
      renderToStaticMarkup(React.createElement(SidebarSpacesSkeleton, null)),
    ];

    for (const html of rendered) {
      assert.match(html, /role="status"/);
      assert.match(html, /aria-busy="true"/);
      assert.match(html, /motion-safe:animate-pulse/);
      assert.doesNotMatch(html, /animate-spin/);
    }
  });
});
