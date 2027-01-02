/**
 * Zero-allocation text metric helpers for the editor status bar.
 *
 * `isWhitespaceCode` matches ECMAScript `\s` (ASCII WhiteSpace/LineTerminator
 * plus Unicode WhiteSpace/LineTerminator code points) so `wordCount` returns
 * the exact same count as `text.trim() ? text.trim().split(/\s+/).length : 0`
 * without allocating intermediate strings or arrays.
 */
function isWhitespaceCode(code: number): boolean {
  if (code <= 0x20) {
    return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  }
  if (code < 0xa0) {
    return false;
  }
  return (
    code === 0x00a0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

export function wordCount(text: string): number {
  let count = 0;
  let inWord = false;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    if (isWhitespaceCode(text.charCodeAt(i))) {
      inWord = false;
    } else if (!inWord) {
      inWord = true;
      count++;
    }
  }
  return count;
}

export function charCount(text: string): number {
  return text.length;
}

export interface TaggedDocumentCounts {
  sourceInitialText: string;
  words: number;
  chars: number;
}

export function resolveDocumentStatsCounts(
  initialText: string,
  liveCounts: TaggedDocumentCounts | null
): { words: number; chars: number } {
  if (liveCounts && liveCounts.sourceInitialText === initialText) {
    return { words: liveCounts.words, chars: liveCounts.chars };
  }
  return {
    words: wordCount(initialText),
    chars: charCount(initialText),
  };
}
