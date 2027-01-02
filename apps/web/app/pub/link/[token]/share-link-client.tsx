'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import type { MarkdownHeading } from '@nogaps/markdown';
import { formatTrpcError } from '@/lib/format-error';
import { PasswordUnlockCard } from '@/components/public/password-unlock-card';
import { PublicPageShell } from '@/components/public/public-page-shell';
import { PublicStatusScreen } from '@/components/public/public-status-screen';

export interface ShareLinkPageData {
  title: string;
  html: string;
  headings: MarkdownHeading[];
  readingTimeMinutes: number;
  workspaceName: string;
  allowIndexing: boolean;
  updatedAt: string;
  authors: string[];
}

export function ShareLinkClient({
  token,
  initialPage,
}: {
  token: string;
  initialPage: ShareLinkPageData | null;
}) {
  const [password, setPassword] = useState('');

  const trpc = useTRPC();
  const unlockMutation = useMutation(
    trpc.sharing.unlockPublicPage.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
    })
  );
  const unlockedPage = unlockMutation.data ?? initialPage;

  useEffect(() => {
    if (unlockedPage) {
      document.title = `${unlockedPage.title} \u2014 ${unlockedPage.workspaceName}`;
    }
  }, [unlockedPage]);

  const unlockError = unlockMutation.error;
  const wrongPassword =
    unlockError?.data?.code === 'UNAUTHORIZED' &&
    unlockError.message === 'Invalid password';
  const rateLimited = unlockError?.data?.code === 'TOO_MANY_REQUESTS';
  const isExpired =
    unlockError?.data?.code === 'FORBIDDEN' &&
    unlockError.message?.includes('expired');

  const errorMessage = wrongPassword
    ? 'Incorrect password. Please try again.'
    : rateLimited
      ? formatTrpcError(unlockError)
      : unlockError && !isExpired
        ? formatTrpcError(
            unlockError,
            'Unable to unlock this page. Please try again.'
          )
        : null;

  if (isExpired) {
    return (
      <PublicStatusScreen
        title="Link expired"
        body="This share link is no longer valid."
      />
    );
  }

  if (!unlockedPage) {
    return (
      <PasswordUnlockCard
        password={password}
        onPasswordChange={setPassword}
        onSubmit={() => unlockMutation.mutate({ token, password })}
        isPending={unlockMutation.isPending}
        error={errorMessage}
      />
    );
  }

  return (
    <PublicPageShell
      title={unlockedPage.title}
      html={unlockedPage.html}
      headings={unlockedPage.headings}
      readingTimeMinutes={unlockedPage.readingTimeMinutes}
      workspaceName={unlockedPage.workspaceName}
      updatedAt={unlockedPage.updatedAt}
      authors={unlockedPage.authors}
    />
  );
}
