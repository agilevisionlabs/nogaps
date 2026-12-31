import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { FileX, FileText } from 'lucide-react';

import {
  loadPublishedPage,
  loadPublishedNavLinks,
} from '@/server/published-page';
import { SHARE_UNLOCK_COOKIE_NAME } from '@/server/share-unlock-cookie';
import { getSiteUrl } from '@/lib/site-url';
import { PasswordGate } from './password-gate';

// Content typography. The same stylesheet is imported by milkdown-editor.tsx
// for the authenticated editor — importing it here too is how the static
// `<article class="nogaps-content">` picks up the parallel `.nogaps-content`
// rules (headings, paragraphs, lists, code blocks, tables, images). Without
// this, the public page has no margins because Next only ships a CSS chunk
// when the importing module is actually loaded on that route.
import '@/components/editor/editor-styles.css';

// Origin renders at most once per URL every 60 seconds; everything else is
// served from the Next.js data cache / CDN. Cache-Control headers for edge
// CDNs are set in middleware.ts.
export const revalidate = 60;

type Params = Promise<{ workspaceSlug: string; pagePath: string[] }>;

const getPage = cache(async (slug: string, unlockCookieValue?: string) =>
  loadPublishedPage(slug, undefined, { unlockCookieValue })
);

function slugFrom(p: { workspaceSlug: string; pagePath: string[] }): string {
  return `${p.workspaceSlug}/${p.pagePath.join('/')}`;
}

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const p = await params;
  const slug = slugFrom(p);
  const cookieStore = await cookies();
  const unlockCookieValue = cookieStore.get(SHARE_UNLOCK_COOKIE_NAME)?.value;
  const result = await getPage(slug, unlockCookieValue);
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

export default async function PublishedPage({ params }: { params: Params }) {
  const p = await params;
  const slug = slugFrom(p);
  const cookieStore = await cookies();
  const unlockCookieValue = cookieStore.get(SHARE_UNLOCK_COOKIE_NAME)?.value;
  const result = await getPage(slug, unlockCookieValue);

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

  const navLinks = await loadPublishedNavLinks(slug);
  const childLinks = navLinks.filter((l) => l.isChild);
  const siblingLinks = navLinks.filter((l) => !l.isChild);

  const {
    title,
    description,
    html,
    workspaceName,
    publishedAt,
    updatedAt,
    authors,
  } = result;
  const siteUrl = getSiteUrl();
  const url = `${siteUrl}/pub/${slug}`;

  const ldJson: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: title,
    url,
    dateModified: updatedAt,
    publisher: { '@type': 'Organization', name: workspaceName },
  };
  if (description) ldJson.description = description;
  if (publishedAt) ldJson.datePublished = publishedAt;
  if (authors.length > 0) {
    ldJson.author = authors.map((name) => ({ '@type': 'Person', name }));
  }

  // html comes from renderMarkdown() -> rehype-sanitize (server-side, safe).
  // Escape HTML-significant characters in JSON-LD so user strings cannot
  // break out of the <script type="application/ld+json"> tag.
  const htmlMarkup = { __html: html };
  const serializedLdJson = JSON.stringify(ldJson)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const ldMarkup = { __html: serializedLdJson };

  return (
    <div
      className="flex min-h-screen flex-col"
      style={{ background: 'var(--bg-primary)' }}
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={ldMarkup} />
      <main className="mx-auto w-full max-w-prose flex-1 px-6 py-12 sm:px-8 sm:py-16">
        <h1
          className="text-3xl font-bold tracking-tight"
          style={{ color: 'var(--text-primary)' }}
        >
          {title}
        </h1>
        <article
          className="nogaps-content mt-8"
          dangerouslySetInnerHTML={htmlMarkup}
        />

        {navLinks.length > 0 && (
          <nav
            aria-label="Related published pages"
            className="mt-12 space-y-6 pt-8"
            style={{ borderTop: '0.5px solid var(--border-weak)' }}
          >
            {childLinks.length > 0 && (
              <div>
                <h2
                  className="text-xs font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Subpages
                </h2>
                <ul className="mt-2.5 grid gap-2 sm:grid-cols-2">
                  {childLinks.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors hover:bg-[var(--bg-secondary)]"
                        style={{
                          border: '0.5px solid var(--border-weak)',
                          color: 'var(--text-primary)',
                          textDecoration: 'none',
                        }}
                      >
                        <FileText
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: 'var(--text-tertiary)' }}
                        />
                        <span className="truncate">{item.title}</span>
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
                <ul className="mt-2.5 flex flex-wrap gap-2">
                  {siblingLinks.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)]"
                        style={{
                          border: '0.5px solid var(--border-weak)',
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
        )}
      </main>
      <footer
        className="py-6 text-center"
        style={{ borderTop: '0.5px solid var(--border-weak)' }}
      >
        <p className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          Published on{' '}
          <span
            className="font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            {workspaceName}
          </span>
          {' \u00b7 '}
          <Link
            href="/login"
            className="underline-offset-2 hover:underline"
            style={{ color: 'var(--text-secondary)' }}
          >
            Sign in
          </Link>
        </p>
      </footer>
    </div>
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
