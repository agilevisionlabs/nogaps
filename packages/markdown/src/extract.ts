// Extract the first heading or first line as a title fallback
export function extractTitle(content: string): string {
  const headingMatch = content.match(/^#\s+(.+)$/m);
  if (headingMatch) return headingMatch[1].trim();
  const firstLine = content.split('\n').find((line) => line.trim().length > 0);
  return firstLine?.trim().slice(0, 200) || 'Untitled';
}

// Extract a plain text excerpt for search results / meta description
export function extractExcerpt(content: string, maxLength = 200): string {
  const withoutFrontmatter = content.replace(/^---[\s\S]*?---\n?/, '');
  const withoutHeadings = withoutFrontmatter.replace(/^#+\s+.+$/gm, '');
  const withoutMarkdown = withoutHeadings
    .replace(/!\[.*?\]\(.*?\)/g, '') // images
    .replace(/\[(.+?)\]\(.*?\)/g, '$1') // links
    .replace(/[*_`~]/g, '') // emphasis
    .replace(/\n+/g, ' ')
    .trim();
  return (
    withoutMarkdown.slice(0, maxLength) +
    (withoutMarkdown.length > maxLength ? '...' : '')
  );
}

/**
 * Upper bound on stored plain-text search content (in UTF-16 code units).
 * Caps per-row storage and query-time memory while PostgreSQL TOAST
 * automatically compresses longer values out-of-line.
 */
export const MAX_SEARCH_PLAIN_TEXT_LENGTH = 50_000;

/**
 * Strip markdown formatting into compact plain text suitable for storing in
 * PostgreSQL (`pages.content_plain`) and building search result excerpts.
 */
export function stripMarkdownForExcerpt(
  markdown: string,
  maxLength = MAX_SEARCH_PLAIN_TEXT_LENGTH
): string {
  const plain = markdown
    .replace(/^```[^\n]*\n?/gm, '')
    .replace(/^~~~[^\n]*\n?/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/^[-*+]\s+\[[ xX]\]\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/^\d+\.\s+/gm, '')
    .replace(/^([-*_]){3,}\s*$/gm, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (maxLength > 0 && plain.length > maxLength) {
    let end = maxLength;
    // Avoid splitting a UTF-16 surrogate pair
    const lastCode = plain.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end -= 1;
    }
    return plain.slice(0, end).trimEnd();
  }

  return plain;
}

/**
 * Build a 160-character context excerpt from pre-stripped plain text around
 * the earliest matching query term. Returns `null` when plain text is absent
 * (e.g. unbackfilled rows or empty bodies).
 */
export function buildSearchExcerpt(
  plainText: string | null | undefined,
  query: string,
  maxLength = 160
): string | null {
  if (!plainText) return null;

  const plain = plainText.trim();
  if (!plain) return null;

  if (plain.length <= maxLength) {
    return plain;
  }

  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  const lowerPlain = plain.toLowerCase();

  let matchIndex = -1;
  for (const term of terms) {
    const idx = lowerPlain.indexOf(term);
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }

  if (matchIndex === -1) {
    return plain.slice(0, maxLength - 1).trimEnd() + '\u2026';
  }

  let start = Math.max(0, matchIndex - Math.floor(maxLength / 3));
  if (start > 0) {
    const nextSpace = plain.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }

  let end = Math.min(plain.length, start + maxLength);
  if (end < plain.length) {
    const prevSpace = plain.lastIndexOf(' ', end);
    if (prevSpace > start + Math.floor(maxLength / 2)) {
      end = prevSpace;
    }
  }

  const slice = plain.slice(start, end).trim();
  if (!slice) return null;

  const prefix = start > 0 ? '\u2026' : '';
  const suffix = end < plain.length ? '\u2026' : '';
  return `${prefix}${slice}${suffix}`;
}
