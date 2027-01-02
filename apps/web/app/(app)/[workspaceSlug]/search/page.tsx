'use client';

import { Suspense, useState, useCallback, useRef, useEffect } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { highlightSearchTerms } from '@/lib/highlight-search-terms';
import { useDocumentTitle } from '@/lib/use-document-title';
import {
  Loader2,
  Search,
  FileText,
  ArrowLeft,
  AlertCircle,
  ChevronDown,
} from 'lucide-react';

const MAX_QUERY_LENGTH = 200;
const PAGE_SIZE = 20;

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
        </div>
      }
    >
      <SearchPageContent />
    </Suspense>
  );
}

function SearchPageContent() {
  const params = useParams<{ workspaceSlug: string }>();
  const { workspaceSlug } = params;
  const searchParams = useSearchParams();
  const router = useRouter();
  const utils = trpc.useUtils();

  const query = searchParams.get('q') ?? '';
  const spaceId = searchParams.get('spaceId') ?? '';
  const [prevQuery, setPrevQuery] = useState(query);
  const [inputValue, setInputValue] = useState(query);
  const [validationError, setValidationError] = useState<string | null>(() =>
    query.length > MAX_QUERY_LENGTH
      ? `Search query must be ${MAX_QUERY_LENGTH} characters or fewer`
      : null
  );

  if (prevQuery !== query) {
    setPrevQuery(query);
    setInputValue(query);
    setValidationError(
      query.length > MAX_QUERY_LENGTH
        ? `Search query must be ${MAX_QUERY_LENGTH} characters or fewer`
        : null
    );
  }

  // Resolve workspace
  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
  } = trpc.workspace.getBySlug.useQuery({
    slug: workspaceSlug,
  });

  // Load accessible spaces for filter dropdown
  const { data: spaces } = trpc.space.list.useQuery(
    { workspaceId: workspace?.id ?? '' },
    { enabled: !!workspace?.id }
  );

  useDocumentTitle(['Search', workspace?.name]);

  const isQueryTooLong = query.length > MAX_QUERY_LENGTH;

  // Initial search query (fetch PAGE_SIZE + 1 to detect whether more results exist)
  const {
    data: initialResults,
    isLoading: searchLoading,
    error: searchError,
  } = trpc.search.query.useQuery(
    {
      workspaceId: workspace?.id ?? '',
      query,
      spaceId: spaceId || undefined,
      limit: PAGE_SIZE + 1,
      offset: 0,
    },
    {
      enabled: !!workspace?.id && query.trim().length > 0 && !isQueryTooLong,
    }
  );

  type SearchResultItem = NonNullable<typeof initialResults>[number];

  const searchKey = `${query}\0${spaceId}`;
  const searchKeyRef = useRef(searchKey);

  useEffect(() => {
    searchKeyRef.current = searchKey;
  }, [searchKey]);

  const [extraState, setExtraState] = useState<{
    key: string;
    items: SearchResultItem[];
    hasMore: boolean | null;
    isLoadingMore: boolean;
    error: string | null;
  }>({
    key: searchKey,
    items: [],
    hasMore: null,
    isLoadingMore: false,
    error: null,
  });

  const activeExtra =
    extraState.key === searchKey
      ? extraState
      : {
          key: searchKey,
          items: [] as SearchResultItem[],
          hasMore: null,
          isLoadingMore: false,
          error: null,
        };

  const initialItems = initialResults ? initialResults.slice(0, PAGE_SIZE) : [];
  const initialHasMore = (initialResults?.length ?? 0) > PAGE_SIZE;
  const results = [...initialItems, ...activeExtra.items];
  const hasMore =
    activeExtra.hasMore !== null ? activeExtra.hasMore : initialHasMore;

  const buildSearchUrl = useCallback(
    (nextQuery: string, nextSpaceId: string) => {
      const nextParams = new URLSearchParams();
      if (nextQuery) nextParams.set('q', nextQuery);
      if (nextSpaceId) nextParams.set('spaceId', nextSpaceId);
      const qs = nextParams.toString();
      return qs ? `/${workspaceSlug}/search?${qs}` : `/${workspaceSlug}/search`;
    },
    [workspaceSlug]
  );

  const handleSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = inputValue.trim();
      if (trimmed.length > MAX_QUERY_LENGTH) {
        setValidationError(
          `Search query must be ${MAX_QUERY_LENGTH} characters or fewer`
        );
        return;
      }
      setValidationError(null);
      if (trimmed) {
        router.push(buildSearchUrl(trimmed, spaceId));
      }
    },
    [inputValue, spaceId, router, buildSearchUrl]
  );

  const handleSpaceChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const nextSpaceId = e.target.value;
      const trimmed = inputValue.trim();
      if (trimmed.length > MAX_QUERY_LENGTH) {
        setValidationError(
          `Search query must be ${MAX_QUERY_LENGTH} characters or fewer`
        );
        return;
      }
      setValidationError(null);
      router.push(buildSearchUrl(trimmed, nextSpaceId));
    },
    [inputValue, router, buildSearchUrl]
  );

  const handleLoadMore = useCallback(async () => {
    if (!workspace?.id || !query.trim() || isQueryTooLong) return;
    if (activeExtra.isLoadingMore || !hasMore) return;

    const requestKey = searchKey;
    const nextOffset = results.length;

    setExtraState({
      key: requestKey,
      items: activeExtra.items,
      hasMore: activeExtra.hasMore,
      isLoadingMore: true,
      error: null,
    });

    try {
      const batch = await utils.search.query.fetch({
        workspaceId: workspace.id,
        query,
        spaceId: spaceId || undefined,
        limit: PAGE_SIZE + 1,
        offset: nextOffset,
      });

      if (searchKeyRef.current !== requestKey) return;

      const pageItems = batch.slice(0, PAGE_SIZE);
      const nextHasMore = batch.length > PAGE_SIZE;

      setExtraState((prev) => {
        const baseItems = prev.key === requestKey ? prev.items : [];
        const existingIds = new Set([
          ...initialItems.map((item) => item.id),
          ...baseItems.map((item) => item.id),
        ]);
        const deduped = pageItems.filter((item) => !existingIds.has(item.id));
        return {
          key: requestKey,
          items: [...baseItems, ...deduped],
          hasMore: nextHasMore,
          isLoadingMore: false,
          error: null,
        };
      });
    } catch (err) {
      if (searchKeyRef.current !== requestKey) return;
      setExtraState((prev) => ({
        key: requestKey,
        items: prev.key === requestKey ? prev.items : [],
        hasMore: prev.key === requestKey ? prev.hasMore : initialHasMore,
        isLoadingMore: false,
        error: formatTrpcError(
          err instanceof Error ? err : null,
          'Failed to load more results. Please try again.'
        ),
      }));
    }
  }, [
    workspace?.id,
    query,
    spaceId,
    isQueryTooLong,
    activeExtra.isLoadingMore,
    activeExtra.items,
    activeExtra.hasMore,
    hasMore,
    searchKey,
    results.length,
    utils.search.query,
    initialItems,
    initialHasMore,
  ]);

  function filePathToHref(filePath: string): string {
    const withoutExt = filePath.replace(/\.md$/, '');
    return `/${workspaceSlug}/${withoutExt}`;
  }

  if (wsError) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-8">
        <div className="rounded-lg border border-[var(--border-weak)] bg-[var(--bg-secondary)] p-6">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Workspace not found
          </h1>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            {formatTrpcError(
              wsError,
              'You do not have access to this workspace or it does not exist.'
            )}
          </p>
          <Link
            href="/dashboard"
            className="mt-4 inline-block text-sm font-medium text-[var(--accent-text)] underline"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (wsLoading || !workspace) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
      </div>
    );
  }

  const selectedSpace = spaces?.find((s) => s.id === spaceId) ?? null;

  const effectiveError =
    validationError ??
    (isQueryTooLong
      ? `Search query must be ${MAX_QUERY_LENGTH} characters or fewer`
      : searchError
        ? formatTrpcError(
            searchError,
            'An error occurred while searching. Please try again.'
          )
        : null);

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl px-4 py-6 sm:px-8 sm:py-8">
      {/* Back link */}
      <Link
        href={`/${workspaceSlug}`}
        className="mb-6 inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to workspace
      </Link>

      {/* Search bar + space filter */}
      <form onSubmit={handleSubmit} className="mb-4">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
            <input
              type="text"
              value={inputValue}
              onChange={(e) => {
                const next = e.target.value;
                setInputValue(next);
                if (next.trim().length <= MAX_QUERY_LENGTH) {
                  setValidationError(null);
                } else {
                  setValidationError(
                    `Search query must be ${MAX_QUERY_LENGTH} characters or fewer`
                  );
                }
              }}
              maxLength={MAX_QUERY_LENGTH}
              placeholder="Search pages..."
              aria-label="Search workspace"
              className="w-full rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] py-2 pl-9 pr-3 text-sm text-[var(--text-primary)] placeholder-[var(--text-tertiary)] shadow-sm transition-colors focus:border-[var(--accent-text)] focus:outline-none"
            />
          </div>

          <div className="relative shrink-0">
            <select
              aria-label="Filter by space"
              value={spaceId}
              onChange={handleSpaceChange}
              className="w-full appearance-none rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] py-2 pl-3 pr-8 text-sm text-[var(--text-primary)] shadow-sm transition-colors focus:border-[var(--accent-text)] focus:outline-none sm:w-auto"
            >
              <option value="">All spaces</option>
              {spaces?.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
          </div>

          <button
            type="submit"
            disabled={!inputValue.trim()}
            title={
              !inputValue.trim() ? 'Enter a search term to search' : undefined
            }
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            Search
          </button>
        </div>
      </form>

      {/* Error banner */}
      {effectiveError && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{effectiveError}</span>
        </div>
      )}

      {/* Results */}
      {effectiveError ? null : query.trim().length === 0 ? (
        <div className="py-12 text-center">
          <Search className="mx-auto h-10 w-10 text-[var(--text-tertiary)]" />
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            Enter a search term to find pages
            {selectedSpace ? ` in ${selectedSpace.name}` : ''}
          </p>
        </div>
      ) : searchLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : results.length > 0 ? (
        <div className="min-w-0">
          <p className="mb-5 text-sm text-[var(--text-secondary)]">
            {hasMore ? (
              <>Showing {results.length}+ results for </>
            ) : (
              <>
                {results.length} result{results.length !== 1 ? 's' : ''}{' '}
                for{' '}
              </>
            )}
            <span className="font-medium text-[var(--text-primary)]">
              &ldquo;{query}&rdquo;
            </span>
            {selectedSpace && (
              <>
                {' '}
                in{' '}
                <span className="font-medium text-[var(--text-primary)]">
                  {selectedSpace.name}
                </span>
              </>
            )}
          </p>

          <ul className="divide-y divide-[var(--border-weak)] border-b border-t border-[var(--border-weak)]">
            {results.map((result) => {
              const excerptTrimmed = result.excerpt?.trim() ?? '';
              const showExcerpt =
                excerptTrimmed.length > 0 &&
                excerptTrimmed.toLowerCase() !==
                  result.title.trim().toLowerCase();

              return (
                <li key={result.id}>
                  <Link
                    href={filePathToHref(result.filePath)}
                    className="group -mx-3 block rounded-lg px-3 py-4 transition-colors hover:bg-[var(--bg-secondary)]"
                  >
                    <div className="flex items-start gap-3">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-tertiary)] transition-colors group-hover:text-[var(--text-primary)]" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="truncate text-base font-medium text-[var(--text-primary)]">
                            {result.title}
                          </h2>
                          <span className="shrink-0 text-xs text-[var(--text-tertiary)]">
                            {result.spaceName}
                          </span>
                        </div>
                        {showExcerpt && (
                          <p className="mt-1 line-clamp-2 break-words text-sm text-[var(--text-secondary)]">
                            {highlightSearchTerms(excerptTrimmed, query)}
                          </p>
                        )}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>

          {activeExtra.error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{activeExtra.error}</span>
            </div>
          )}

          {hasMore && (
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={activeExtra.isLoadingMore}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-secondary)] disabled:opacity-50"
              >
                {activeExtra.isLoadingMore && (
                  <Loader2 className="h-4 w-4 animate-spin text-[var(--text-tertiary)]" />
                )}
                Load more results
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="py-12 text-center">
          <Search className="mx-auto h-10 w-10 text-[var(--text-tertiary)]" />
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            No results found for{' '}
            <span className="font-medium text-[var(--text-primary)]">
              &ldquo;{query}&rdquo;
            </span>
            {selectedSpace && (
              <>
                {' '}
                in{' '}
                <span className="font-medium text-[var(--text-primary)]">
                  {selectedSpace.name}
                </span>
              </>
            )}
          </p>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">
            Try different keywords
            {selectedSpace ? ', switch to All spaces,' : ''} or check your
            spelling
          </p>
        </div>
      )}
    </div>
  );
}
