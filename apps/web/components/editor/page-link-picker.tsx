'use client';

import { useEffect, useRef, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { buildPageLinkHref } from '@/lib/portable-paths';
import { Loader2, FileText } from 'lucide-react';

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
  const [highlight, setHighlight] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const { data: results, isLoading } = trpc.page.searchByTitle.useQuery(
    { workspaceId, query, excludePageId, limit: 10 },
    { staleTime: 5_000 }
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    setHighlight(0);
  }, [query, results?.length]);

  const items = results ?? [];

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
      setHighlight((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((i) =>
        items.length === 0 ? 0 : (i - 1 + items.length) % items.length
      );
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(highlight);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  }

  return (
    <div
      className="page-link-picker"
      style={{
        position: 'fixed',
        left: position.left,
        top: position.top,
        zIndex: 1000,
        minWidth: 320,
        maxWidth: 420,
      }}
      role="dialog"
      aria-label="Insert page link"
    >
      <div
        style={{
          background: 'white',
          border: '1px solid var(--color-gray-200, #e5e7eb)',
          borderRadius: 8,
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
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
          style={{
            width: '100%',
            padding: '10px 12px',
            border: 'none',
            borderBottom: '1px solid var(--color-gray-100, #f3f4f6)',
            fontSize: 14,
            outline: 'none',
          }}
        />
        <div style={{ maxHeight: 280, overflowY: 'auto' }}>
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
                style={{ color: '#9ca3af' }}
              />
            </div>
          ) : items.length === 0 ? (
            <div
              style={{
                padding: '12px 14px',
                fontSize: 13,
                color: '#6b7280',
              }}
            >
              No pages match.
            </div>
          ) : (
            items.map((page, idx) => (
              <button
                key={page.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  commit(idx);
                }}
                onMouseEnter={() => setHighlight(idx)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  textAlign: 'left',
                  background: highlight === idx ? '#f3f4f6' : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: 13,
                }}
              >
                <FileText
                  className="h-3.5 w-3.5"
                  style={{ color: '#9ca3af', flexShrink: 0 }}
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
                    <span style={{ color: '#9ca3af' }}>Untitled</span>
                  )}
                </span>
                <span
                  style={{
                    fontSize: 11,
                    color: '#9ca3af',
                    fontFamily: 'monospace',
                  }}
                >
                  {page.filePath.replace(/\.md$/, '')}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
