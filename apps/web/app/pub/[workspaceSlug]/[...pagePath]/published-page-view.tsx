import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import type {
  PublishedPageOk,
  PublishedPageResult,
} from '@/server/published-page';
import { getSiteUrl } from '@/lib/site-url';
import { PublicPageShell } from '@/components/public/public-page-shell';
import { PublicStatusScreen } from '@/components/public/public-status-screen';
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
      <PublicStatusScreen
        title="Page expired"
        body="This published page is no longer available."
      />
    );
  }
  if (result.status === 'unsupported') {
    return (
      <PublicStatusScreen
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
  const ldJsonString =
    serializedLdJson ??
    serializePublishedPageLdJson(buildPublishedPageLdJson(result, slug));

  return (
    <PublicPageShell
      title={title}
      html={html}
      headings={headings}
      readingTimeMinutes={readingTimeMinutes}
      workspaceName={workspaceName}
      updatedAt={updatedAt}
      authors={authors}
      breadcrumbs={breadcrumbs}
      navLinks={navLinks}
      serializedLdJson={ldJsonString}
    />
  );
}
