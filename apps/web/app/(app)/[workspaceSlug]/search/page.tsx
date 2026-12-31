'use client';

import { Suspense, useState, useCallback } from 'react';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { useDocumentTitle } from '@/lib/use-document-title';
import {
  Loader2,
  Search,
  FileText,
  ArrowLeft,
  AlertCircle,
} from 'lucide-react';

const MAX_QUERY_LENGTH = 200;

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

  const query = searchParams.get('q') ?? '';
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

  useDocumentTitle(['Search', workspace?.name]);

  const isQueryTooLong = query.length > MAX_QUERY_LENGTH;

  // Search query
  const {
    data: results,
    isLoading: searchLoading,
    error: searchError,
  } = trpc.search.query.useQuery(
    { workspaceId: workspace?.id ?? '', query },
    {
      enabled: !!workspace?.id && query.trim().length > 0 && !isQueryTooLong,
    }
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
        router.push(
          `/${workspaceSlug}/search?q=${encodeURIComponent(trimmed)}`
        );
      }
    },
    [inputValue, workspaceSlug, router]
  );

  function filePathToHref(filePath: string): string {
    const withoutExt = filePath.replace(/\.md$/, '');
    return `/${workspaceSlug}/${withoutExt}`;
  }

  function escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function highlightExcerpt(excerpt: string, q: string): React.ReactNode {
    if (!q.trim()) return excerpt;

    const terms = Array.from(
      new Set(
        q
          .trim()
          .split(/\s+/)
          .filter((t) => t.length > 0)
      )
    );
    if (terms.length === 0) return excerpt;

    const pattern = new RegExp(`(${terms.map(escapeRegex).join('|')})`, 'gi');
    const parts = excerpt.split(pattern);

    return parts.map((part, i) => {
      if (!part) return null;
      const isMatch = terms.some((t) => t.toLowerCase() === part.toLowerCase());
      if (isMatch) {
        return (
          <mark
            key={i}
            className="rounded bg-[var(--accent-light)] px-0.5 font-medium text-[var(--text-primary)]"
          >
            {part}
          </mark>
        );
      }
      return part;
    });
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
        className="mb-6 inline-flex items-center gap-1.5 text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to workspace
      </Link>

      {/* Search input */}
      <form onSubmit={handleSubmit} className="mb-6">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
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
              aria-label="Search pages"
              className="w-full rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] py-2.5 pl-10 pr-4 text-sm text-[var(--text-primary)] placeholder-[var(--text-tertiary)] shadow-sm transition-colors focus:border-[var(--accent-text)]"
              autoFocus
            />
          </div>
          <button
            type="submit"
            disabled={!inputValue.trim()}
            title={
              !inputValue.trim() ? 'Enter a search term to search' : undefined
            }
            className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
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
          </p>
        </div>
      ) : searchLoading ? (
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-[var(--text-tertiary)]" />
        </div>
      ) : results && results.length > 0 ? (
        <div className="min-w-0">
          <p className="mb-4 text-sm text-[var(--text-secondary)]">
            {results.length} result{results.length !== 1 ? 's' : ''} for{' '}
            <span className="font-medium text-[var(--text-primary)]">
              &ldquo;{query}&rdquo;
            </span>
          </p>
          <ul className="space-y-1">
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
                    className="block rounded-lg border border-transparent px-3 py-3 transition-colors hover:border-[var(--border-weak)] hover:bg-[var(--bg-secondary)] sm:px-4"
                  >
                    <div className="flex items-start gap-3">
                      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-medium text-[var(--text-primary)]">
                          {result.title}
                        </h3>
                        <p className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                          {result.spaceName}
                        </p>
                        {showExcerpt && (
                          <p className="mt-1 line-clamp-2 break-words text-sm text-[var(--text-secondary)]">
                            {highlightExcerpt(excerptTrimmed, query)}
                          </p>
                        )}
                      </div>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="py-12 text-center">
          <Search className="mx-auto h-10 w-10 text-[var(--text-tertiary)]" />
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            No results found for{' '}
            <span className="font-medium text-[var(--text-primary)]">
              &ldquo;{query}&rdquo;
            </span>
          </p>
          <p className="mt-1 text-xs text-[var(--text-tertiary)]">
            Try different keywords or check your spelling
          </p>
        </div>
      )}
    </div>
  );
}
