'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { buildPageLinkHref } from '@/lib/portable-paths';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { Loader2, FileText } from 'lucide-react';
import { clampPointOverlayPosition } from './overlay-positioning';
import { useOverlayDismiss } from './use-overlay-dismiss';

const DEFAULT_PICKER_WIDTH = 320;
const DEFAULT_PICKER_HEIGHT = 280;

export interface KeyedHighlightState {
  key: string;
  index: number;
}

export function buildPageLinkHighlightKey(
  query: string,
  itemCount: number
): string {
  return `${query}\u0000${itemCount}`;
}

export function derivePageLinkHighlight(
  state: KeyedHighlightState,
  key: string
): number {
  return state.key === key ? state.index : 0;
}

export function stepPageLinkHighlight(
  state: KeyedHighlightState,
  key: string,
  itemCount: number,
  direction: 'next' | 'prev'
): KeyedHighlightState {
  const current = derivePageLinkHighlight(state, key);
  if (itemCount <= 0) {
    return { key, index: 0 };
  }
  return {
    key,
    index:
      direction === 'next'
        ? (current + 1) % itemCount
        : (current - 1 + itemCount) % itemCount,
  };
}

export interface PageLinkPickerProps {
  workspaceId: string;
  fromFilePath: string;
  excludePageId?: string;
  /** Pixel coordinates (viewport) where the picker should anchor. */
  position: { left: number; top: number };
  onSelect: (link: { href: string; title: string }) => void;
  onClose: () => void;
}

export function PageLinkPicker({
  workspaceId,
  fromFilePath,
  excludePageId,
  position,
  onSelect,
  onClose,
}: PageLinkPickerProps) {
  const [query, setQuery] = useState('');
  const [highlightState, setHighlightState] = useState<{
    key: string;
    index: number;
  }>({ key: '', index: 0 });
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [clampedPos, setClampedPos] = useState<{ left: number; top: number }>(
    () =>
      clampPointOverlayPosition(position, {
        width: DEFAULT_PICKER_WIDTH,
        height: DEFAULT_PICKER_HEIGHT,
      })
  );

  const trpc = useTRPC();
  const {
    data: results,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery(
    trpc.page.searchByTitle.queryOptions(
      { workspaceId, query, excludePageId, limit: 10 },
      { staleTime: 5_000 }
    )
  );

  useOverlayDismiss({
    enabled: true,
    containerRefs: [containerRef],
    onDismiss: onClose,
  });

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = results ?? [];
  const highlightKey = buildPageLinkHighlightKey(query, items.length);
  const highlight = derivePageLinkHighlight(highlightState, highlightKey);

  useEffect(() => {
    if (items.length === 0) return;
    const activeOption = optionRefs.current[highlight];
    activeOption?.scrollIntoView?.({ block: 'nearest' });
  }, [highlight, items.length]);

  useLayoutEffect(() => {
    const updatePosition = () => {
      const rect = containerRef.current?.getBoundingClientRect();
      const width = rect?.width || DEFAULT_PICKER_WIDTH;
      const height = rect?.height || DEFAULT_PICKER_HEIGHT;
      setClampedPos(clampPointOverlayPosition(position, { width, height }));
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
    };
  }, [position, items.length, isLoading, isError]);

  function commit(index: number) {
    const target = items[index];
    if (!target) return;
    onSelect({
      href: buildPageLinkHref(fromFilePath, target.filePath, target.id),
      title: target.title,
    });
  }

  function handleKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightState((prev) =>
        stepPageLinkHighlight(prev, highlightKey, items.length, 'next')
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightState((prev) =>
        stepPageLinkHighlight(prev, highlightKey, items.length, 'prev')
      );
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(highlight);
      return;
    }
  }

  return (
    <div
      ref={containerRef}
      className="page-link-picker"
      style={{
        position: 'fixed',
        left: clampedPos.left,
        top: clampedPos.top,
        zIndex: 1000,
        minWidth: 'min(320px, calc(100vw - 24px))',
        maxWidth: 'min(420px, calc(100vw - 24px))',
      }}
      role="dialog"
      aria-label="Insert page link"
    >
      <div
        style={{
          background: 'var(--bg-primary)',
          color: 'var(--text-primary)',
          border: '1px solid var(--border-mid)',
          borderRadius: 'var(--radius-md)',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.24)',
          overflow: 'hidden',
        }}
      >
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKey}
          placeholder="Search pages by title…"
          className="placeholder:text-[var(--text-tertiary)]"
          style={{
            width: '100%',
            padding: '10px 12px',
            border: 'none',
            borderBottom: '1px solid var(--border-weak)',
            background: 'transparent',
            color: 'var(--text-primary)',
            fontSize: 14,
            outline: 'none',
          }}
        />
        <div
          role={items.length > 0 ? 'listbox' : undefined}
          aria-label={items.length > 0 ? 'Matching pages' : undefined}
          style={{ maxHeight: 280, overflowY: 'auto' }}
        >
          {isLoading ? (
            <div
              style={{
                padding: 12,
                display: 'flex',
                justifyContent: 'center',
              }}
            >
              <Loader2
                className="h-4 w-4 animate-spin"
                style={{ color: 'var(--text-tertiary)' }}
              />
            </div>
          ) : isError ? (
            <div style={{ padding: '10px 12px' }}>
              <QueryErrorState
                error={error}
                resource="page"
                variant="inline"
                title="Could not load pages"
                onRetry={() => refetch()}
                isRetrying={isFetching}
              />
            </div>
          ) : items.length === 0 ? (
            <div
              style={{
                padding: '12px 14px',
                fontSize: 13,
                color: 'var(--text-secondary)',
              }}
            >
              No pages match.
            </div>
          ) : (
            items.map((page, idx) => (
              <button
                key={page.id}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                type="button"
                role="option"
                aria-selected={highlight === idx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  commit(idx);
                }}
                onMouseEnter={() =>
                  setHighlightState({ key: highlightKey, index: idx })
                }
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  textAlign: 'left',
                  background:
                    highlight === idx ? 'var(--bg-secondary)' : 'transparent',
                  color: 'var(--text-primary)',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <FileText
                  className="h-3.5 w-3.5"
                  style={{
                    color:
                      highlight === idx
                        ? 'var(--accent-text)'
                        : 'var(--text-tertiary)',
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    flex: 1,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {page.title || (
                    <span style={{ color: 'var(--text-tertiary)' }}>
                      Untitled
                    </span>
                  )}
                </span>
                {page.spaceName && (
                  <span
                    style={{
                      fontSize: 12,
                      color: 'var(--text-tertiary)',
                      flexShrink: 0,
                      maxWidth: '40%',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {page.spaceName}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
        <div
          style={{
            padding: '6px 12px',
            borderTop: '1px solid var(--border-weak)',
            fontSize: 11,
            color: 'var(--text-tertiary)',
            textAlign: 'center',
          }}
        >
          Press Esc or click outside to close
        </div>
      </div>
    </div>
  );
}
