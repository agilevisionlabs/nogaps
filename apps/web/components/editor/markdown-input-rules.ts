import { linkSchema, listItemSchema } from '@milkdown/preset-commonmark';
import { InputRule } from '@milkdown/prose/inputrules';
import { $inputRule } from '@milkdown/utils';

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

/**
 * Validate link hrefs for the Milkdown editor, input rules, toolbar, and click
 * handler. Allows only `http:`, `https:`, `mailto:`, `#`, `/`, `./`, `../`, or
 * safe relative `.md` paths, blocking `javascript:`, `data:`, `vbscript:`, etc.
 */
export function sanitizeLinkHref(href: string): string | null {
  if (typeof href !== 'string') return null;

  const trimmed = href.trim();
  if (!trimmed) return null;

  if (CONTROL_CHAR_RE.test(trimmed)) return null;
  if (trimmed.includes('\\') || trimmed.startsWith('//')) return null;

  if (trimmed.startsWith('#')) return trimmed;
  if (trimmed.startsWith('/')) return trimmed;
  if (trimmed.startsWith('./') || trimmed.startsWith('../')) return trimmed;

  const schemeMatch = SCHEME_RE.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme === 'http' || scheme === 'https') {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return trimmed;
        }
      } catch {
        return null;
      }
      return null;
    }
    if (scheme === 'mailto') {
      return trimmed.length > 'mailto:'.length ? trimmed : null;
    }
    return null;
  }

  const pathPart = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!pathPart || pathPart.includes(':') || !pathPart.endsWith('.md')) {
    return null;
  }

  return trimmed;
}

/**
 * Convert typed `[text](url)` into a link mark, mirroring how the commonmark
 * preset auto-formats `**bold**` and `*italic*`. The commonmark preset ships
 * no input rule for inline links, so users typing the raw markdown see
 * `\[text]\(url)` get escaped on save instead of becoming a link.
 *
 * The rule fires the moment the closing `)` is typed. The URL portion is
 * permissive: anything up to the first `)` (we deliberately avoid embedded
 * parens — keep the rule simple).
 */
export const inlineLinkInputRule = $inputRule((ctx) => {
  const linkType = linkSchema.type(ctx);

  return new InputRule(
    /\[(?<text>[^\]\n]+)\]\((?<href>[^)\s]+)(?:\s+"(?<title>[^"]*)")?\)$/,
    (state, match, start, end) => {
      const text = match.groups?.text ?? '';
      const rawHref = match.groups?.href ?? '';
      const title = match.groups?.title;
      const safeHref = sanitizeLinkHref(rawHref);
      if (!text || !safeHref) return null;

      const mark = linkType.create({ href: safeHref, title: title ?? null });
      const node = state.schema.text(text, [mark]);
      return state.tr.replaceWith(start, end, node);
    }
  );
});

/**
 * Swallow a redundant list marker when the user types `- ` (or `* `, `+ `,
 * `1. `, etc.) at the start of an already-empty list item. Without this
 * rule the markers stay as literal text inside the list item and the
 * serializer ends up escaping them as `\- foo`. With it, hitting Enter to
 * get a fresh bullet and then typing `- foo` Just Works — the marker is
 * dropped and the typed text becomes the new list item's content.
 *
 * Only fires when:
 *  - the cursor's parent textblock is empty (matched regex IS the entire
 *    block content),
 *  - that textblock sits directly inside a list_item.
 */
export const redundantListMarkerInputRule = $inputRule((ctx) => {
  const listItemType = listItemSchema.type(ctx);

  return new InputRule(/^(?:[-+*]|\d+\.)\s$/, (state, _match, start, end) => {
    const $start = state.doc.resolve(start);
    // depth-1 must be the textblock; its parent must be the list_item.
    const parent = $start.node($start.depth - 1);
    if (!parent || parent.type !== listItemType) return null;

    return state.tr.delete(start, end);
  });
});
