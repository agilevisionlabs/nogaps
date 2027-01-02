import type { ReactNode } from 'react';

export interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function splitHighlightSegments(
  text: string,
  query: string
): HighlightSegment[] {
  if (!text) return [];
  const trimmed = query.trim();
  if (!trimmed) {
    return [{ text, highlighted: false }];
  }

  const terms = Array.from(
    new Set(
      trimmed
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    )
  ).sort((a, b) => b.length - a.length);

  if (terms.length === 0) {
    return [{ text, highlighted: false }];
  }

  const pattern = new RegExp(`(${terms.map(escapeRegex).join('|')})`, 'gi');
  const lowerTerms = new Set(terms.map((t) => t.toLowerCase()));
  const parts = text.split(pattern);

  const segments: HighlightSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    segments.push({
      text: part,
      highlighted: lowerTerms.has(part.toLowerCase()),
    });
  }
  return segments;
}

export function highlightSearchTerms(text: string, query: string): ReactNode {
  const segments = splitHighlightSegments(text, query);
  if (segments.length === 0) return text;

  return segments.map((segment, index) =>
    segment.highlighted ? (
      <mark
        key={index}
        className="rounded bg-[var(--accent-light)] px-1 py-0.5 font-medium text-[var(--accent-text)]"
      >
        {segment.text}
      </mark>
    ) : (
      segment.text
    )
  );
}
