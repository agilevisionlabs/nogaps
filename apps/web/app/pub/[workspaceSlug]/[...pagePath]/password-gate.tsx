'use client';

import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { PasswordUnlockCard } from '@/components/public/password-unlock-card';
import { PublicPageShell } from '@/components/public/public-page-shell';
import { PublicStatusScreen } from '@/components/public/public-status-screen';

export function PasswordGate({ slug }: { slug: string }) {
  const [password, setPassword] = useState('');

  const trpc = useTRPC();
  const unlockMutation = useMutation(
    trpc.sharing.getPublishedPage.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
    })
  );
  const { data, isPending, error } = unlockMutation;

  useEffect(() => {
    if (data) {
      document.title = `${data.title} \u2014 ${data.workspaceName}`;
    }
  }, [data]);

  const wrongPassword =
    error?.data?.code === 'UNAUTHORIZED' &&
    error.message === 'Invalid password';

  const rateLimited = error?.data?.code === 'TOO_MANY_REQUESTS';

  const isExpired =
    error?.data?.code === 'FORBIDDEN' && error.message?.includes('expired');

  const errorMessage = wrongPassword
    ? 'Incorrect password. Please try again.'
    : rateLimited
      ? formatTrpcError(error)
      : error && !isExpired
        ? formatTrpcError(
            error,
            'Unable to unlock this page. Please try again.'
          )
        : null;

  if (data) {
    return (
      <PublicPageShell
        title={data.title}
        html={data.html}
        headings={data.headings}
        readingTimeMinutes={data.readingTimeMinutes}
        workspaceName={data.workspaceName}
        updatedAt={data.updatedAt}
        authors={data.authors}
        breadcrumbs={data.breadcrumbs}
        navLinks={data.navLinks}
      />
    );
  }

  if (isExpired) {
    return (
      <PublicStatusScreen
        title="Page expired"
        body="This published page is no longer available."
      />
    );
  }

  return (
    <PasswordUnlockCard
      password={password}
      onPasswordChange={setPassword}
      onSubmit={() => unlockMutation.mutate({ slug, password })}
      isPending={isPending}
      error={errorMessage}
    />
  );
}
