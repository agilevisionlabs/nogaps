import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { FileX, FileText } from 'lucide-react';

import type {
  PublishedPageOk,
  PublishedPageResult,
} from '@/server/published-page';
import { getSiteUrl } from '@/lib/site-url';
import { PublishedDocumentShell } from '@/components/published/published-document-shell';
import { PasswordGate } from './password-gate';

export type PublishedPageParams = Promise<{
  workspaceSlug: string;
  pagePath: string[];
}>;

export function slugFrom(p: {
  workspaceSlug: string;
  pagePath: string[];
}): string {
  return `${p.workspaceSlug}/${p.pagePath.join('/')}`;
}

export function buildPublishedPageMetadata(
  result: PublishedPageResult,
  slug: string
): Metadata {
  const siteUrl = getSiteUrl();
  const url = `${siteUrl}/pub/${slug}`;

  if (result.status === 'not-found') {
    return { title: 'Page not found', robots: { index: false, follow: false } };
  }
  if (result.status === 'expired') {
    return {
      title: 'Page unavailable',
      robots: { index: false, follow: false },
    };
  }
  if (result.status === 'needs-password') {
    return {
      title: 'Password required',
      robots: { index: false, follow: false },
    };
  }
  if (result.status !== 'ok') {
    return { robots: { index: false, follow: false } };
  }

  const { title, description, workspaceName, allowIndexing } = result;
  const pageTitle = `${title} \u2014 ${workspaceName}`;
  const desc = description || undefined;

  return {
    title: pageTitle,
    description: desc,
    alternates: { canonical: url },
    robots: allowIndexing
      ? { index: true, follow: true }
      : { index: false, follow: false },
    openGraph: {
      type: 'article',
      url,
      title: pageTitle,
      description: desc,
      siteName: workspaceName,
    },
    twitter: {
      card: 'summary_large_image',
      title: pageTitle,
      description: desc,
    },
  };
}

export function buildPublishedPageLdJson(
  result: PublishedPageOk,
  slug: string
): Record<string, unknown> {
  const siteUrl = getSiteUrl();
  const url = `${siteUrl}/pub/${slug}`;

  const ldJson: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: result.title,
    url,
    dateModified: result.updatedAt,
    publisher: { '@type': 'Organization', name: result.workspaceName },
  };
  if (result.description) ldJson.description = result.description;
  if (result.publishedAt) ldJson.datePublished = result.publishedAt;
  if (result.authors.length > 0) {
    ldJson.author = result.authors.map((name) => ({
      '@type': 'Person',
      name,
    }));
  }
  return ldJson;
}

export function serializePublishedPageLdJson(
  ldJson: Record<string, unknown>
): string {
  return JSON.stringify(ldJson)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function PublishedPageView({
  result,
  slug,
  serializedLdJson,
}: {
  result: PublishedPageResult;
  slug: string;
  serializedLdJson?: string;
}) {
  if (result.status === 'not-found') notFound();
  if (result.status === 'expired') {
    return (
      <SimpleMessage
        title="Page expired"
        body="This published page is no longer available."
      />
    );
  }
  if (result.status === 'unsupported') {
    return (
      <SimpleMessage
        title="Unavailable"
        body="This page cannot be displayed."
      />
    );
  }
  if (
    result.status === 'needs-password' ||
    result.status === 'wrong-password'
  ) {
    return <PasswordGate slug={slug} />;
  }

  const {
    title,
    html,
    headings,
    readingTimeMinutes,
    workspaceName,
    updatedAt,
    authors,
    breadcrumbs,
    navLinks,
  } = result;
  const childLinks = navLinks.filter((l) => l.isChild);
  const siblingLinks = navLinks.filter((l) => !l.isChild);

  // Escape HTML-significant characters in JSON-LD so user strings cannot
  // break out of the <script type="application/ld+json"> tag.
  const ldMarkup = {
    __html:
      serializedLdJson ??
      serializePublishedPageLdJson(buildPublishedPageLdJson(result, slug)),
  };

  const relatedLinksSlot =
    navLinks.length > 0 ? (
      <nav
        aria-label="Related published pages"
        className="mt-12 space-y-6 pt-8"
        style={{ borderTop: '1px solid var(--editor-border)' }}
      >
        {childLinks.length > 0 && (
          <div>
            <h2
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Subpages
            </h2>
            <ul className="mt-3 grid gap-3 sm:grid-cols-2">
              {childLinks.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="group flex items-center gap-3 rounded-xl px-4 py-3.5 text-sm font-medium transition-colors hover:bg-[var(--bg-secondary)]"
                    style={{
                      border: '1px solid var(--editor-border)',
                      background: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                      textDecoration: 'none',
                    }}
                  >
                    <FileText
                      className="h-4 w-4 shrink-0 transition-colors group-hover:text-[var(--accent-text)]"
                      style={{ color: 'var(--text-tertiary)' }}
                    />
                    <span className="truncate transition-colors group-hover:text-[var(--accent-text)]">
                      {item.title}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {siblingLinks.length > 0 && (
          <div>
            <h2
              className="text-xs font-semibold uppercase tracking-wider"
              style={{ color: 'var(--text-tertiary)' }}
            >
              More in this space
            </h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {siblingLinks.map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
                    style={{
                      border: '1px solid var(--editor-border)',
                      color: 'var(--text-secondary)',
                      textDecoration: 'none',
                    }}
                  >
                    <span>{item.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </nav>
    ) : null;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={ldMarkup} />
      <PublishedDocumentShell
        title={title}
        html={html}
        headings={headings}
        readingTimeMinutes={readingTimeMinutes}
        workspaceName={workspaceName}
        updatedAt={updatedAt}
        authors={authors}
        breadcrumbs={breadcrumbs}
        footerSlot={relatedLinksSlot}
      />
    </>
  );
}

function SimpleMessage({ title, body }: { title: string; body: string }) {
  return (
    <div
      className="flex min-h-screen flex-col items-center justify-center px-4"
      style={{ background: 'var(--bg-primary)' }}
    >
      <FileX className="h-10 w-10" style={{ color: 'var(--text-tertiary)' }} />
      <h1
        className="mt-4 text-lg font-semibold"
        style={{ color: 'var(--text-primary)' }}
      >
        {title}
      </h1>
      <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
        {body}
      </p>
      <Link
        href="/login"
        className="mt-5 text-xs font-medium underline-offset-2 hover:underline"
        style={{ color: 'var(--accent-text)' }}
      >
        Sign in
      </Link>
    </div>
  );
}
