'use client';

import { useState } from 'react';
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { TRPCProvider, createTRPCClient } from '@/lib/trpc';
import { formatTrpcError, type QueryErrorResource } from '@/lib/format-error';
import { handleQueryCacheError } from '@/lib/query-cache-error';
import { toast } from '@/lib/toast-store';
import { ToastProvider } from '@/components/ui/toast';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      suppressGlobalErrorToast?: boolean;
    };
    queryMeta: {
      suppressGlobalErrorToast?: boolean;
      resource?: QueryErrorResource;
    };
  }
}

const NON_RETRYABLE_TRPC_CODES = new Set([
  'NOT_FOUND',
  'FORBIDDEN',
  'UNAUTHORIZED',
  'BAD_REQUEST',
]);

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error, query) => {
            handleQueryCacheError(error, query);
          },
        }),
        mutationCache: new MutationCache({
          onError: (error, _variables, _context, mutation) => {
            if (mutation.meta?.suppressGlobalErrorToast) {
              return;
            }
            toast.error({
              title: 'Action failed',
              description: formatTrpcError(
                error instanceof Error ? error : undefined,
                'Something went wrong. Please try again.'
              ),
            });
          },
        }),
        defaultOptions: {
          queries: {
            staleTime: 30 * 1000,
            refetchOnWindowFocus: false,
            retry: (failureCount, error) => {
              const code = (error as { data?: { code?: string } } | null)?.data
                ?.code;
              if (code && NON_RETRYABLE_TRPC_CODES.has(code)) {
                return false;
              }
              return failureCount < 3;
            },
          },
        },
      })
  );

  const [trpcClient] = useState(() => createTRPCClient());

  return (
    <QueryClientProvider client={queryClient}>
      <TRPCProvider trpcClient={trpcClient} queryClient={queryClient}>
        <ToastProvider>{children}</ToastProvider>
      </TRPCProvider>
    </QueryClientProvider>
  );
}
