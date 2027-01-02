import { createTRPCContext } from '@trpc/tanstack-react-query';
import {
  createTRPCClient as createBaseTRPCClient,
  httpBatchLink,
  routerType,
} from '@trpc/client';
import superjson from 'superjson';
import type { AppRouter } from '@/server/routers/_app';

export const { TRPCProvider, useTRPC, useTRPCClient } =
  createTRPCContext<AppRouter>();

function getBaseUrl() {
  if (typeof window !== 'undefined') return '';
  // SSR — prefer AUTH_URL for correct routing in containerized environments
  if (process.env.AUTH_URL) return process.env.AUTH_URL;
  return `http://localhost:${process.env.PORT ?? 3000}`;
}

export function createTRPCClient() {
  return createBaseTRPCClient({
    router: routerType<AppRouter>(),
    links: [
      httpBatchLink({
        url: `${getBaseUrl()}/api/trpc`,
        transformer: superjson,
      }),
    ],
  });
}
