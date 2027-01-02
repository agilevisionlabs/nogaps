import { classifyQueryError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';

export interface QueryCacheErrorContext {
  meta?: { suppressGlobalErrorToast?: boolean };
  state: { data: unknown };
}

/**
 * Surfaces a sanitized error toast for React Query background refetch failures
 * when cached data is already displayed, avoiding duplicate alerts on initial
 * load failures that render inline QueryErrorState views.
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
  const classified = classifyQueryError(error);
  toast.error({
    title: classified.title,
    description: classified.message,
  });
  return true;
}
