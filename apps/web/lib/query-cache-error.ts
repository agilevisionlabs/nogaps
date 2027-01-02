import {
  classifyQueryError,
  type QueryErrorResource,
} from '@/lib/format-error';
import { toast } from '@/lib/toast-store';

export interface QueryCacheErrorContext {
  queryHash?: string;
  meta?: {
    suppressGlobalErrorToast?: boolean;
    resource?: QueryErrorResource;
  };
  state: { data: unknown };
}

/**
 * Surfaces a sanitized error toast for React Query background refetch failures
 * when cached data is already displayed, avoiding duplicate alerts on initial
 * load failures that render inline QueryErrorState views.
 *
 * TanStack Query v5 fires `QueryCache.onError` once per failed fetch after
 * retries are exhausted. Keying the toast by `queryHash` also deduplicates
 * repeated background failures (e.g. from polling queries).
 */
export function handleQueryCacheError(
  error: unknown,
  query: QueryCacheErrorContext
): boolean {
  if (query.meta?.suppressGlobalErrorToast) {
    return false;
  }
  if (query.state.data === undefined) {
    return false;
  }
  const classified = classifyQueryError(error, {
    resource: query.meta?.resource,
  });
  toast.error({
    id: query.queryHash ? `query-error:${query.queryHash}` : undefined,
    title: classified.title,
    description: classified.message,
  });
  return true;
}

/**
 * Computes a bounded exponential backoff polling interval so transient poll
 * errors slow down background requests without permanently disabling polling.
 */
export function getPollingBackoffInterval(
  state: { error: unknown; errorUpdateCount: number },
  baseMs: number,
  maxMs = 30_000
): number {
  if (!state.error) {
    return baseMs;
  }
  const attempt = Math.max(1, state.errorUpdateCount);
  const exponent = Math.min(attempt, 6);
  return Math.min(maxMs, baseMs * 2 ** exponent);
}
