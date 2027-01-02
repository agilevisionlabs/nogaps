import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { FileX } from 'lucide-react';

import { loadShareLinkPageByToken } from '@/server/published-page';
import { SHARE_UNLOCK_COOKIE_NAME } from '@/server/share-unlock-cookie';
import { ShareLinkClient } from './share-link-client';

import '@/components/editor/editor-styles.css';
import '@/components/published/published-styles.css';

type Params = Promise<{ token: string }>;

const getShareLinkPage = cache(
  async (token: string, unlockCookieValue?: string) =>
    loadShareLinkPageByToken(token, { unlockCookieValue })
);

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { token } = await params;
  const cookieStore = await cookies();
  const unlockCookieValue = cookieStore.get(SHARE_UNLOCK_COOKIE_NAME)?.value;
  const result = await getShareLinkPage(token, unlockCookieValue);

  if (result.status === 'not-found') {
    return { title: 'Page not found', robots: { index: false, follow: false } };
  }
  if (result.status === 'expired' || result.status === 'unsupported') {
    return {
      title: 'Link unavailable',
      robots: { index: false, follow: false },
    };
  }
  if (result.status === 'needs-password') {
    return {
      title: 'Password required',
      robots: { index: false, follow: false },
    };
  }

  return {
    title: `${result.title} \u2014 ${result.workspaceName}`,
    description: result.description || undefined,
    robots: result.allowIndexing
      ? { index: true, follow: true }
      : { index: false, follow: false },
  };
}

export default async function ShareLinkPage({ params }: { params: Params }) {
  const { token } = await params;
  const cookieStore = await cookies();
  const unlockCookieValue = cookieStore.get(SHARE_UNLOCK_COOKIE_NAME)?.value;
  const result = await getShareLinkPage(token, unlockCookieValue);

  if (result.status === 'not-found') {
    notFound();
  }

  if (result.status === 'expired') {
    return (
      <SimpleMessage
        title="Link expired"
        body="This share link is no longer valid."
      />
    );
  }

  if (result.status === 'unsupported') {
    return (
      <SimpleMessage
        title="Unavailable"
        body="This share link cannot be displayed."
      />
    );
  }

  return (
    <ShareLinkClient
      token={token}
      initialPage={
        result.status === 'ok'
          ? {
              title: result.title,
              html: result.html,
              headings: result.headings,
              readingTimeMinutes: result.readingTimeMinutes,
              workspaceName: result.workspaceName,
              allowIndexing: result.allowIndexing,
              updatedAt: result.updatedAt,
              authors: result.authors,
            }
          : null
      }
    />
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
      <div className="mt-5 flex items-center gap-4 text-xs font-medium">
        <Link
          href="/"
          className="underline-offset-2 hover:underline"
          style={{ color: 'var(--accent-text)' }}
        >
          Go home
        </Link>
        <Link
          href="/login"
          className="underline-offset-2 hover:underline"
          style={{ color: 'var(--text-secondary)' }}
        >
          Sign in
        </Link>
      </div>
    </div>
  );
}
