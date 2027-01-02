'use client';

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useParams, usePathname, useRouter } from 'next/navigation';
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { highlightSearchTerms } from '@/lib/highlight-search-terms';
import {
  Search,
  FileText,
  Loader2,
  CornerDownLeft,
  X,
  Hash,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';

// ─── Types ──────────────────────────────────────────────────────────────────

type PaletteMode = 'search' | 'move';

interface SearchDialogProps {
  workspaceId: string;
  workspaceSlug: string;
}

interface CommandPaletteEventDetail {
  mode?: PaletteMode;
  context?: Record<string, unknown>;
}

const MAX_SEARCH_QUERY_LENGTH = 200;
const PALETTE_RESULT_LIMIT = 20;

// ─── Flat result item for unified keyboard navigation ───────────────────────

type ResultItem =
  | {
      kind: 'space';
      id: string;
      name: string;
      slug: string;
      icon: string | null;
    }
  | {
      kind: 'page';
      id: string;
      title: string;
      filePath: string;
      spaceId: string;
      spaceName: string;
      excerpt: string | null;
    }
  | {
      kind: 'view-all';
      query: string;
    };

export interface MoveSpaceOption {
  id: string;
  name: string;
}

export interface MovePageInput {
  id: string;
  title: string;
  filePath: string;
  parentPageId: string | null;
}

export interface EligibleMovePage {
  id: string;
  title: string;
  filePath: string;
  parentPageId: string | null;
  spaceId: string;
  spaceName: string;
}

export function filterEligibleMovePages({
  editableSpaces,
  pagesBySpaceId,
  movingPageId,
  query,
}: {
  editableSpaces: ReadonlyArray<MoveSpaceOption>;
  pagesBySpaceId:
    Readonly<Record<string, ReadonlyArray<MovePageInput>>> | undefined;
  movingPageId: string | null;
  query: string;
}): EligibleMovePage[] {
  const allPages: EligibleMovePage[] = [];
  const childrenByParentId = new Map<string, string[]>();

  for (const space of editableSpaces) {
    const spacePages = pagesBySpaceId?.[space.id];
    if (!spacePages) continue;
    for (const p of spacePages) {
      allPages.push({
        id: p.id,
        title: p.title,
        filePath: p.filePath,
        parentPageId: p.parentPageId,
        spaceId: space.id,
        spaceName: space.name,
      });
      if (p.parentPageId) {
        const list = childrenByParentId.get(p.parentPageId);
        if (list) {
          list.push(p.id);
        } else {
          childrenByParentId.set(p.parentPageId, [p.id]);
        }
      }
    }
  }

  // Exclude the moving page and all of its descendants to prevent nesting cycles
  const excludedPageIds = new Set<string>();
  if (movingPageId) {
    const queue = [movingPageId];
    excludedPageIds.add(movingPageId);
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head]!;
      const children = childrenByParentId.get(current);
      if (children) {
        for (const childId of children) {
          if (!excludedPageIds.has(childId)) {
            excludedPageIds.add(childId);
            queue.push(childId);
          }
        }
      }
    }
  }

  const q = query.trim().toLowerCase();
  return allPages.filter((p) => {
    if (excludedPageIds.has(p.id)) return false;
    if (!q) return true;
    return (
      p.title.toLowerCase().includes(q) || p.spaceName.toLowerCase().includes(q)
    );
  });
}

export interface KeyedActiveIndexState {
  key: string;
  index: number;
}

export function deriveSearchDebouncedQuery(
  trimmedInput: string,
  debouncedQueryState: string
): string {
  return trimmedInput ? debouncedQueryState : '';
}

export function buildSearchActiveIndexKey(
  itemCount: number,
  trimmedInput: string,
  debouncedQuery: string
): string {
  return `${itemCount}\u0000${trimmedInput}\u0000${debouncedQuery}`;
}

export function deriveSearchActiveIndex(
  state: KeyedActiveIndexState,
  key: string
): number {
  return state.key === key ? state.index : 0;
}

export function stepSearchActiveIndex(
  state: KeyedActiveIndexState,
  key: string,
  itemCount: number,
  direction: 'next' | 'prev'
): KeyedActiveIndexState {
  if (itemCount <= 0) {
    return { key, index: 0 };
  }
  const current = deriveSearchActiveIndex(state, key);
  return {
    key,
    index:
      direction === 'next'
        ? current < itemCount - 1
          ? current + 1
          : 0
        : current > 0
          ? current - 1
          : itemCount - 1,
  };
}

export interface SearchDialogTransition {
  open: boolean;
  inputValue?: string;
  debouncedQuery?: string;
  activeIndexState?: KeyedActiveIndexState;
  moveError: null;
  mode?: PaletteMode;
  context?: Record<string, unknown> | null;
}

export function getSearchDialogTransition(
  nextOpen: boolean,
  options?: {
    mode?: PaletteMode;
    context?: Record<string, unknown> | null;
  }
): SearchDialogTransition {
  if (nextOpen) {
    return {
      open: true,
      inputValue: '',
      debouncedQuery: '',
      activeIndexState: { key: '', index: 0 },
      moveError: null,
      ...(options?.mode !== undefined ? { mode: options.mode } : {}),
      ...(options?.context !== undefined ? { context: options.context } : {}),
    };
  }
  return {
    open: false,
    mode: 'search',
    context: null,
    moveError: null,
  };
}

// ─── Component ──────────────────────────────────────────────────────────────

export function SearchDialog({
  workspaceId,
  workspaceSlug,
}: SearchDialogProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PaletteMode>('search');
  const [context, setContext] = useState<Record<string, unknown> | null>(null);
  const [inputValue, setInputValue] = useState('');
  const [debouncedQueryState, setDebouncedQueryState] = useState('');
  const [activeIndexState, setActiveIndexState] = useState<{
    key: string;
    index: number;
  }>({ key: '', index: 0 });
  const [moveError, setMoveError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams<{
    workspaceSlug?: string;
    spaceSlug?: string;
    pagePath?: string[];
  }>();
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  // ── Debounce search input ───────────────────────────────────────────────

  const trimmedInput = inputValue.trim();
  const debouncedQuery = trimmedInput ? debouncedQueryState : '';

  const handleInputChange = useCallback((nextValue: string) => {
    setInputValue(nextValue);
    if (!nextValue.trim()) {
      setDebouncedQueryState('');
    }
  }, []);

  useEffect(() => {
    if (!trimmedInput) {
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQueryState(trimmedInput);
    }, 300);
    return () => clearTimeout(timer);
  }, [trimmedInput]);

  // ── Reset state when dialog opens / closes ──────────────────────────────

  const handleOpenChange = useCallback(
    (
      nextOpen: boolean,
      options?: {
        mode?: PaletteMode;
        context?: Record<string, unknown> | null;
      }
    ) => {
      const next = getSearchDialogTransition(nextOpen, options);
      setOpen(next.open);
      if (next.inputValue !== undefined) {
        setInputValue(next.inputValue);
      }
      if (next.debouncedQuery !== undefined) {
        setDebouncedQueryState(next.debouncedQuery);
      }
      if (next.activeIndexState !== undefined) {
        setActiveIndexState(next.activeIndexState);
      }
      setMoveError(next.moveError);
      if (next.mode !== undefined) {
        setMode(next.mode);
      }
      if (next.context !== undefined) {
        setContext(next.context);
      }
    },
    []
  );

  // ── Global Cmd+K / Ctrl+K ──────────────────────────────────────────────

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        handleOpenChange(!open);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, handleOpenChange]);

  // ── Custom event listener for programmatic open ─────────────────────────

  useEffect(() => {
    function handleOpen(e: Event) {
      const detail = (e as CustomEvent<CommandPaletteEventDetail>).detail;
      handleOpenChange(true, {
        mode: detail?.mode ?? 'search',
        context: detail?.context ?? null,
      });
    }
    window.addEventListener('open-command-palette', handleOpen);
    return () => window.removeEventListener('open-command-palette', handleOpen);
  }, [handleOpenChange]);

  // ── Validation & queries ────────────────────────────────────────────────

  const isOverLimit = trimmedInput.length > MAX_SEARCH_QUERY_LENGTH;
  const queryValid =
    mode === 'search' &&
    debouncedQuery.length > 0 &&
    debouncedQuery.length <= MAX_SEARCH_QUERY_LENGTH;

  const {
    data: searchResults,
    isLoading: isSearchLoading,
    error: searchError,
  } = useQuery(
    trpc.search.query.queryOptions(
      { workspaceId, query: debouncedQuery, limit: PALETTE_RESULT_LIMIT },
      { enabled: queryValid }
    )
  );

  const { data: bootstrapData, isLoading: isBootstrapLoading } = useQuery(
    trpc.workspace.bootstrap.queryOptions(
      { workspaceId },
      { enabled: open && !!workspaceId }
    )
  );

  const spaces = bootstrapData?.spaces;
  const pagesBySpaceId = bootstrapData?.pagesBySpaceId;

  const editableSpaces = useMemo(
    () => (spaces ? spaces.filter((s) => s.canEdit) : []),
    [spaces]
  );

  const isMovePagesLoading =
    mode === 'move' && isBootstrapLoading && !bootstrapData;

  const movePage = useMutation(
    trpc.page.move.mutationOptions({
      onSuccess: (updated) => {
        queryClient.invalidateQueries(trpc.page.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        queryClient.invalidateQueries(trpc.page.getByPath.pathFilter());

        const movedPageId =
          typeof context?.pageId === 'string' ? context.pageId : null;
        const currentFilePath =
          params.spaceSlug && params.pagePath
            ? `${params.spaceSlug}/${params.pagePath.join('/')}.md`
            : null;
        const currentCachedPage = currentFilePath
          ? queryClient.getQueryData(
              trpc.page.getByPath.queryKey({
                workspaceId,
                filePath: currentFilePath,
              })
            )
          : undefined;

        const isViewingMovedPage =
          (movedPageId && currentCachedPage?.id === movedPageId) ||
          (typeof context?.sourceHref === 'string' &&
            pathname === context.sourceHref);

        if (isViewingMovedPage && updated?.filePath) {
          const withoutExt = updated.filePath.replace(/\.md$/, '');
          router.replace(`/${workspaceSlug}/${withoutExt}`);
        }
        handleOpenChange(false);
      },
      onError: (err) => {
        setMoveError(formatTrpcError(err, 'Failed to move page'));
      },
    })
  );

  // ── Filter spaces and eligible parent pages client-side ─────────────────

  const moveFilterQuery = inputValue.trim();
  const effectiveQuery = mode === 'move' ? moveFilterQuery : debouncedQuery;
  const movingPageId =
    typeof context?.pageId === 'string' ? context.pageId : null;
  const currentParentPageId =
    typeof context?.currentParentPageId === 'string'
      ? context.currentParentPageId
      : null;

  const filteredSpaces = useMemo(() => {
    const candidateSpaces = mode === 'move' ? editableSpaces : (spaces ?? []);
    if (!trimmedInput) {
      return candidateSpaces;
    }
    const q = trimmedInput.toLowerCase();
    return candidateSpaces.filter((s) => s.name.toLowerCase().includes(q));
  }, [spaces, editableSpaces, trimmedInput, mode]);

  const eligibleMovePages = useMemo(() => {
    if (mode !== 'move' || !open) return [];

    return filterEligibleMovePages({
      editableSpaces,
      pagesBySpaceId,
      movingPageId,
      query: moveFilterQuery,
    });
  }, [
    mode,
    open,
    editableSpaces,
    pagesBySpaceId,
    movingPageId,
    moveFilterQuery,
  ]);

  const visiblePageResults = useMemo(() => {
    if (mode !== 'search' || !trimmedInput || !queryValid || !searchResults) {
      return [];
    }
    return searchResults;
  }, [mode, trimmedInput, queryValid, searchResults]);

  const canViewAll =
    mode === 'search' && trimmedInput.length > 0 && !isOverLimit;

  // ── Build a flat list for keyboard navigation ───────────────────────────

  const flatItems: ResultItem[] = useMemo(() => {
    const items: ResultItem[] = [];

    for (const s of filteredSpaces) {
      items.push({
        kind: 'space',
        id: s.id,
        name: s.name,
        slug: s.slug,
        icon: s.icon,
      });
    }

    if (mode === 'move') {
      for (const p of eligibleMovePages) {
        items.push({
          kind: 'page',
          id: p.id,
          title: p.title,
          filePath: p.filePath,
          spaceId: p.spaceId,
          spaceName: p.spaceName,
          excerpt: null,
        });
      }
    } else {
      for (const r of visiblePageResults) {
        items.push({
          kind: 'page',
          id: r.id,
          title: r.title,
          filePath: r.filePath,
          spaceId: r.spaceId,
          spaceName: r.spaceName || r.filePath.split('/')[0] || workspaceSlug,
          excerpt: r.excerpt ?? null,
        });
      }

      if (canViewAll) {
        items.push({
          kind: 'view-all',
          query: trimmedInput,
        });
      }
    }

    return items;
  }, [
    filteredSpaces,
    eligibleMovePages,
    visiblePageResults,
    canViewAll,
    trimmedInput,
    mode,
    workspaceSlug,
  ]);

  // ── Reset active index when results change ──────────────────────────────

  const activeIndexKey = `${flatItems.length}\u0000${trimmedInput}\u0000${debouncedQuery}`;
  const activeIndex =
    activeIndexState.key === activeIndexKey ? activeIndexState.index : 0;

  // ── Navigation / move helpers ───────────────────────────────────────────

  const selectItem = useCallback(
    (item: ResultItem) => {
      if (mode === 'move') {
        const pageId =
          typeof context?.pageId === 'string' ? context.pageId : null;
        if (!pageId) {
          handleOpenChange(false);
          return;
        }
        setMoveError(null);
        if (item.kind === 'space') {
          movePage.mutate({
            workspaceId,
            pageId,
            spaceId: item.id,
            parentPageId: null,
          });
        } else if (item.kind === 'page') {
          movePage.mutate({
            workspaceId,
            pageId,
            spaceId: item.spaceId,
            parentPageId: item.id,
          });
        }
        return;
      }

      // Search mode: navigate
      if (item.kind === 'view-all') {
        router.push(
          `/${workspaceSlug}/search?q=${encodeURIComponent(item.query)}`
        );
      } else if (item.kind === 'space') {
        router.push(`/${workspaceSlug}/${item.slug}`);
      } else {
        const withoutExt = item.filePath.replace(/\.md$/, '');
        router.push(`/${workspaceSlug}/${withoutExt}`);
      }
      handleOpenChange(false);
    },
    [
      mode,
      context,
      movePage,
      workspaceId,
      router,
      workspaceSlug,
      handleOpenChange,
    ]
  );

  // ── Keyboard navigation ─────────────────────────────────────────────────

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (flatItems.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndexState((prev) =>
          stepSearchActiveIndex(prev, activeIndexKey, flatItems.length, 'next')
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndexState((prev) =>
          stepSearchActiveIndex(prev, activeIndexKey, flatItems.length, 'prev')
        );
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = flatItems[activeIndex] ?? flatItems[0];
        if (selected) {
          selectItem(selected);
        }
      }
    },
    [flatItems, activeIndex, activeIndexKey, selectItem]
  );

  // ── Scroll active item into view ────────────────────────────────────────

  useEffect(() => {
    if (!listRef.current) return;
    const activeEl = listRef.current.querySelector(
      `[data-index="${activeIndex}"]`
    );
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  // ── Derive rendering helpers ────────────────────────────────────────────

  const hasQuery = effectiveQuery.length > 0;
  const hasInput = trimmedInput.length > 0;
  const isDebouncing = mode === 'search' && trimmedInput !== debouncedQuery;
  const isLoading =
    (queryValid && isSearchLoading) || (mode === 'move' && isMovePagesLoading);
  const hasResults = flatItems.length > 0;
  const currentSpaceId =
    typeof context?.currentSpaceId === 'string' ? context.currentSpaceId : null;
  const movePageTitle =
    typeof context?.pageTitle === 'string' ? context.pageTitle : null;

  // Compute the index boundaries so we know when to render section headers
  const spaceCount = filteredSpaces.length;
  const pageItems = useMemo(
    () =>
      flatItems.filter(
        (item): item is Extract<ResultItem, { kind: 'page' }> =>
          item.kind === 'page'
      ),
    [flatItems]
  );
  const pageCount = pageItems.length;
  const hasEntityResults = spaceCount > 0 || pageCount > 0;
  const viewAllIndex = spaceCount + pageCount;

  // ── Render ──────────────────────────────────────────────────────────────

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          aria-modal="true"
          className="fixed left-1/2 top-[20%] z-50 w-[calc(100vw-2rem)] max-w-lg -translate-x-1/2 rounded-xl border shadow-2xl outline-none"
          style={{
            backgroundColor: 'var(--bg-primary)',
            borderColor: 'var(--border-weak)',
          }}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <Dialog.Title className="sr-only">
            {mode === 'move' ? 'Move page' : 'Search workspace'}
          </Dialog.Title>
          <Dialog.Description className="sr-only">
            {mode === 'move'
              ? 'Select a destination space or parent page.'
              : 'Search spaces and pages in this workspace.'}
          </Dialog.Description>

          {/* Mode header (move mode only) */}
          {mode === 'move' && (
            <div
              className="flex items-center gap-2 px-4 pt-3 pb-1"
              style={{ color: 'var(--text-tertiary)' }}
            >
              <ArrowRight className="h-3.5 w-3.5 shrink-0" />
              <span
                className="truncate"
                style={{
                  fontSize: 11,
                  fontWeight: 500,
                  textTransform: 'uppercase',
                  letterSpacing: '0.07em',
                }}
              >
                Choose destination
                {movePageTitle ? ` \u2014 ${movePageTitle}` : ''}
              </span>
            </div>
          )}

          {/* Search input */}
          <div
            className="flex items-center border-b px-4"
            style={{ borderColor: 'var(--border-weak)' }}
          >
            <Search
              className="h-4 w-4 flex-shrink-0"
              style={{ color: 'var(--text-tertiary)' }}
            />
            <input
              ref={inputRef}
              type="text"
              maxLength={MAX_SEARCH_QUERY_LENGTH}
              value={inputValue}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={
                mode === 'move'
                  ? 'Move to space or page\u2026'
                  : 'Search pages\u2026'
              }
              aria-label={
                mode === 'move'
                  ? 'Filter destination spaces and pages'
                  : 'Search pages'
              }
              className="flex-1 border-none bg-transparent px-3 py-3 text-sm placeholder:text-[var(--text-tertiary)] outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {(isLoading || movePage.isPending) && (
              <Loader2
                className="h-4 w-4 flex-shrink-0 animate-spin"
                style={{ color: 'var(--text-tertiary)' }}
              />
            )}
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close"
                className="ml-2 rounded p-1 transition-colors"
                style={{ color: 'var(--text-tertiary)' }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.color = 'var(--text-secondary)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.color = 'var(--text-tertiary)')
                }
              >
                <X className="h-4 w-4" />
              </button>
            </Dialog.Close>
          </div>

          {/* Inline validation / error banner */}
          {(isOverLimit || searchError || moveError) && (
            <div
              role="alert"
              className="flex items-center gap-2 border-b px-4 py-2 text-xs text-[var(--error-text)]"
              style={{
                borderColor: 'var(--border-weak)',
                backgroundColor: 'var(--bg-secondary)',
              }}
            >
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isOverLimit
                  ? `Search query must be ${MAX_SEARCH_QUERY_LENGTH} characters or fewer`
                  : moveError
                    ? moveError
                    : formatTrpcError(searchError, 'Search failed')}
              </span>
            </div>
          )}

          {/* Results */}
          <div
            ref={listRef}
            className="max-h-80 overflow-y-auto overscroll-contain"
          >
            {/* ── Empty query state: show accessible spaces in search mode ── */}
            {!hasInput && mode === 'search' && filteredSpaces.length > 0 && (
              <ul className="py-2">
                <SectionHeader label="Spaces" />
                {filteredSpaces.map((space, idx) => {
                  const flatIdx = idx;
                  return (
                    <SpaceResultItem
                      key={space.id}
                      space={space}
                      isActive={activeIndex === flatIdx}
                      isCurrentSpace={false}
                      dataIndex={flatIdx}
                      onSelect={() =>
                        selectItem({
                          kind: 'space',
                          id: space.id,
                          name: space.name,
                          slug: space.slug,
                          icon: space.icon,
                        })
                      }
                      onHover={() =>
                        setActiveIndexState({
                          key: activeIndexKey,
                          index: flatIdx,
                        })
                      }
                    />
                  );
                })}
              </ul>
            )}

            {/* ── Empty query fallback when workspace has no accessible spaces ── */}
            {!hasInput && filteredSpaces.length === 0 && mode === 'search' && (
              <div
                className="px-4 py-8 text-center text-sm"
                style={{ color: 'var(--text-tertiary)' }}
              >
                Type to search&hellip;
              </div>
            )}

            {/* ── Loading state ─────────────────────────────────────── */}
            {((hasInput &&
              mode === 'search' &&
              (isLoading || isDebouncing) &&
              !hasEntityResults &&
              !isOverLimit) ||
              (mode === 'move' && isLoading && !hasEntityResults)) && (
              <div className="flex items-center justify-center py-8">
                <Loader2
                  className="h-5 w-5 animate-spin"
                  style={{ color: 'var(--text-tertiary)' }}
                />
              </div>
            )}

            {/* ── Results ───────────────────────────────────────────── */}
            {(hasInput || mode === 'move') && hasEntityResults && (
              <ul className="py-2">
                {/* Spaces section */}
                {spaceCount > 0 && (
                  <>
                    <SectionHeader label="Spaces" />
                    {filteredSpaces.map((space, idx) => {
                      const flatIdx = idx;
                      return (
                        <SpaceResultItem
                          key={space.id}
                          space={space}
                          isActive={activeIndex === flatIdx}
                          isCurrentSpace={
                            mode === 'move' && space.id === currentSpaceId
                          }
                          dataIndex={flatIdx}
                          onSelect={() =>
                            selectItem({
                              kind: 'space',
                              id: space.id,
                              name: space.name,
                              slug: space.slug,
                              icon: space.icon,
                            })
                          }
                          onHover={() =>
                            setActiveIndexState({
                              key: activeIndexKey,
                              index: flatIdx,
                            })
                          }
                        />
                      );
                    })}
                  </>
                )}

                {/* Pages section */}
                {pageCount > 0 && (
                  <>
                    <SectionHeader label="Pages" />
                    {pageItems.map((pageItem, idx) => {
                      const flatIdx = spaceCount + idx;
                      const isCurrentParent =
                        mode === 'move' && pageItem.id === currentParentPageId;
                      return (
                        <li key={pageItem.id} data-index={flatIdx}>
                          <button
                            type="button"
                            onClick={() => selectItem(pageItem)}
                            onMouseEnter={() =>
                              setActiveIndexState({
                                key: activeIndexKey,
                                index: flatIdx,
                              })
                            }
                            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors"
                            style={
                              activeIndex === flatIdx
                                ? {
                                    backgroundColor: 'var(--accent-light)',
                                    color: 'var(--accent-text)',
                                  }
                                : { color: 'var(--text-primary)' }
                            }
                          >
                            <FileText
                              className="h-4 w-4 flex-shrink-0"
                              style={{
                                color:
                                  activeIndex === flatIdx
                                    ? 'var(--accent-text)'
                                    : 'var(--text-tertiary)',
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <p
                                  className="truncate text-sm font-medium"
                                  style={{ color: 'var(--text-primary)' }}
                                >
                                  {pageItem.title}
                                </p>
                                {isCurrentParent && (
                                  <span
                                    className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                    style={{
                                      backgroundColor: 'var(--bg-secondary)',
                                      color: 'var(--text-tertiary)',
                                    }}
                                  >
                                    Current parent
                                  </span>
                                )}
                              </div>
                              <p
                                className="truncate text-xs"
                                style={{ color: 'var(--text-secondary)' }}
                              >
                                {pageItem.spaceName}
                                {pageItem.excerpt ? (
                                  <>
                                    {' \u2013 '}
                                    {highlightSearchTerms(
                                      pageItem.excerpt,
                                      debouncedQuery
                                    )}
                                  </>
                                ) : null}
                              </p>
                            </div>
                            {activeIndex === flatIdx && (
                              <CornerDownLeft
                                className="h-3.5 w-3.5 flex-shrink-0"
                                style={{ color: 'var(--accent-text)' }}
                              />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </>
                )}
              </ul>
            )}

            {/* ── No results ────────────────────────────────────────── */}
            {hasInput &&
              !isLoading &&
              !isDebouncing &&
              !hasEntityResults &&
              !isOverLimit &&
              !searchError && (
                <div
                  className="px-4 py-8 text-center text-sm"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  No results found for &ldquo;{trimmedInput}&rdquo;
                </div>
              )}

            {/* ── Move mode empty destinations ──────────────────────── */}
            {!hasQuery && mode === 'move' && !isLoading && !hasResults && (
              <div
                className="px-4 py-8 text-center text-sm"
                style={{ color: 'var(--text-tertiary)' }}
              >
                No editable destinations available
              </div>
            )}
          </div>

          {/* View all results footer action (search mode with query) */}
          {canViewAll && (
            <div
              className="border-t"
              style={{ borderColor: 'var(--border-weak)' }}
            >
              <button
                type="button"
                data-index={viewAllIndex}
                onClick={() =>
                  selectItem({ kind: 'view-all', query: trimmedInput })
                }
                onMouseEnter={() =>
                  setActiveIndexState({
                    key: activeIndexKey,
                    index: viewAllIndex,
                  })
                }
                className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition-colors"
                style={
                  activeIndex === viewAllIndex
                    ? {
                        backgroundColor: 'var(--accent-light)',
                        color: 'var(--accent-text)',
                      }
                    : { color: 'var(--text-secondary)' }
                }
              >
                <Search
                  className="h-4 w-4 flex-shrink-0"
                  style={{
                    color:
                      activeIndex === viewAllIndex
                        ? 'var(--accent-text)'
                        : 'var(--text-tertiary)',
                  }}
                />
                <span className="min-w-0 flex-1 truncate">
                  View all results for{' '}
                  <span
                    className="font-medium"
                    style={{
                      color:
                        activeIndex === viewAllIndex
                          ? 'var(--accent-text)'
                          : 'var(--text-primary)',
                    }}
                  >
                    &ldquo;{trimmedInput}&rdquo;
                  </span>
                </span>
                <CornerDownLeft
                  className="h-3.5 w-3.5 flex-shrink-0"
                  style={{
                    color:
                      activeIndex === viewAllIndex
                        ? 'var(--accent-text)'
                        : 'var(--text-tertiary)',
                  }}
                />
              </button>
            </div>
          )}

          {/* Footer with keyboard hints */}
          <div
            className="flex items-center gap-4 border-t px-4 py-2"
            style={{ borderColor: 'var(--border-weak)' }}
          >
            <div
              className="flex items-center gap-1.5 text-xs"
              style={{ color: 'var(--text-tertiary)' }}
            >
              <kbd
                className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                style={{
                  borderColor: 'var(--border-weak)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-tertiary)',
                }}
              >
                &uarr;&darr;
              </kbd>
              <span>navigate</span>
            </div>
            <div
              className="flex items-center gap-1.5 text-xs"
              style={{ color: 'var(--text-tertiary)' }}
            >
              <kbd
                className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                style={{
                  borderColor: 'var(--border-weak)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-tertiary)',
                }}
              >
                &crarr;
              </kbd>
              <span>{mode === 'move' ? 'select' : 'open'}</span>
            </div>
            <div
              className="flex items-center gap-1.5 text-xs"
              style={{ color: 'var(--text-tertiary)' }}
            >
              <kbd
                className="rounded border px-1.5 py-0.5 font-mono text-[10px]"
                style={{
                  borderColor: 'var(--border-weak)',
                  backgroundColor: 'var(--bg-secondary)',
                  color: 'var(--text-tertiary)',
                }}
              >
                esc
              </kbd>
              <span>close</span>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function SectionHeader({ label }: { label: string }) {
  return (
    <li
      aria-hidden
      style={{
        padding: '6px 16px 2px',
        fontSize: 10,
        fontWeight: 500,
        color: 'var(--text-tertiary)',
        textTransform: 'uppercase',
        letterSpacing: '0.07em',
        listStyle: 'none',
      }}
    >
      {label}
    </li>
  );
}

function SpaceResultItem({
  space,
  isActive,
  isCurrentSpace = false,
  dataIndex,
  onSelect,
  onHover,
}: {
  space: { id: string; name: string; slug: string; icon: string | null };
  isActive: boolean;
  isCurrentSpace?: boolean;
  dataIndex: number;
  onSelect: () => void;
  onHover: () => void;
}) {
  return (
    <li data-index={dataIndex}>
      <button
        type="button"
        onClick={onSelect}
        onMouseEnter={onHover}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors"
        style={
          isActive
            ? {
                backgroundColor: 'var(--accent-light)',
                color: 'var(--accent-text)',
              }
            : { color: 'var(--text-primary)' }
        }
      >
        {space.icon ? (
          <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center text-sm">
            {space.icon}
          </span>
        ) : (
          <Hash
            className="h-4 w-4 flex-shrink-0"
            style={{
              color: isActive ? 'var(--accent-text)' : 'var(--text-tertiary)',
            }}
          />
        )}
        <div className="min-w-0 flex-1 flex items-center gap-2">
          <p
            className="truncate text-sm font-medium"
            style={{ color: 'var(--text-primary)' }}
          >
            {space.name}
          </p>
          {isCurrentSpace && (
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
              style={{
                backgroundColor: 'var(--bg-secondary)',
                color: 'var(--text-tertiary)',
              }}
            >
              Current
            </span>
          )}
        </div>
        {isActive && (
          <CornerDownLeft
            className="h-3.5 w-3.5 flex-shrink-0"
            style={{ color: 'var(--accent-text)' }}
          />
        )}
      </button>
    </li>
  );
}

// ─── Helper to open the palette programmatically ────────────────────────────

export function openCommandPalette(detail?: CommandPaletteEventDetail) {
  window.dispatchEvent(new CustomEvent('open-command-palette', { detail }));
}
