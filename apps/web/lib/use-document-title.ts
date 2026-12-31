'use client';

import { useEffect } from 'react';

const APP_NAME = 'NoGaps';

/**
 * Sets document.title to "<parts joined by '·'> · NoGaps" while mounted,
 * and restores the previous title on unmount. Falsy parts are skipped.
 */
export function useDocumentTitle(parts: Array<string | null | undefined>) {
  const segments = parts.filter((p): p is string => Boolean(p && p.trim()));
  const key = segments.join(' · ');
  useEffect(() => {
    const previous = document.title;
    document.title = key ? `${key} · ${APP_NAME}` : APP_NAME;
    return () => {
      document.title = previous;
    };
  }, [key]);
}
