// Browser-safe POSIX path math for workspace-internal references.
// All paths are forward-slash separated; never includes leading "/".

function splitParts(p: string): string[] {
  return p.split('/').filter((segment) => segment.length > 0);
}

function isRelativeHref(href: string): boolean {
  return (
    href.startsWith('./') ||
    href.startsWith('../') ||
    (!href.includes('://') && !href.startsWith('/'))
  );
}

/**
 * Compute the path from `fromFilePath` (a page's .md path) to `targetFilePath`
 * (an attachment or another page's .md path), workspace-relative both inputs.
 *
 * Example: pageRelative('acm/intro.md', 'acm/.attachments/abc/foo.png')
 *       → './.attachments/abc/foo.png'
 */
export function pageRelative(
  fromFilePath: string,
  targetFilePath: string
): string {
  const fromDir = splitParts(fromFilePath).slice(0, -1);
  const target = splitParts(targetFilePath);

  let common = 0;
  while (
    common < fromDir.length &&
    common < target.length &&
    fromDir[common] === target[common]
  ) {
    common += 1;
  }

  const upHops = fromDir.length - common;
  const downHops = target.slice(common);
  const segments: string[] = [];
  for (let i = 0; i < upHops; i += 1) segments.push('..');
  segments.push(...downHops);

  if (segments.length === 0) return './';
  if (!segments[0].startsWith('..')) segments.unshift('.');
  return segments.join('/');
}

/**
 * Resolve a relative href (from a markdown file at `fromFilePath`) to an
 * absolute workspace-relative file path. Returns null for non-relative hrefs.
 */
export function resolveFromPage(
  fromFilePath: string,
  href: string
): string | null {
  if (!isRelativeHref(href)) return null;

  const fromDir = splitParts(fromFilePath).slice(0, -1);
  const stack = [...fromDir];

  for (const segment of splitParts(href)) {
    if (segment === '.') continue;
    if (segment === '..') {
      if (stack.length > 0) stack.pop();
      continue;
    }
    stack.push(segment);
  }

  return stack.join('/');
}

/** Strip ?id=… and #fragment so the path is just the .md location. */
export function stripPageLinkQuery(href: string): {
  path: string;
  id: string | null;
} {
  const hashIdx = href.indexOf('#');
  const trimmed = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const queryIdx = trimmed.indexOf('?');
  if (queryIdx < 0) return { path: trimmed, id: null };

  const path = trimmed.slice(0, queryIdx);
  const search = new URLSearchParams(trimmed.slice(queryIdx + 1));
  const id = search.get('id');
  return { path, id };
}

/**
 * Build the page-link href that the editor inserts into markdown.
 * Form: <relative-path-to-target.md>?id=<uuid>
 */
export function buildPageLinkHref(
  fromFilePath: string,
  targetFilePath: string,
  targetPageId: string
): string {
  const path = pageRelative(fromFilePath, targetFilePath);
  return `${path}?id=${targetPageId}`;
}

// ─── Markdown transforms (editor in/out) ────────────────────────────────────
//
// Storage form: `![alt](./.attachments/<pageId>/foo.png)` — portable, renders
// on GitHub. Editor form: `![alt](/api/attachments/by-path?workspaceId=…&path=…)`
// — fetchable in the browser. We swap between the two at the markdown level
// so the editor's image node always has a browser-fetchable src.

const ATTACHMENT_MD_INBOUND_RE =
  /(!\[[^\]]*\]\()(\.{1,2}\/[^)\s]+)(\s+"[^"]*")?(\))/g;
const ATTACHMENT_MD_OUTBOUND_RE =
  /(!\[[^\]]*\]\()\/api\/attachments\/by-path\?([^)\s"]+)(\s+"[^"]*")?(\))/g;

export function rewriteAttachmentMarkdownInbound(
  markdown: string,
  ctx: { workspaceId: string; pageFilePath: string }
): string {
  return markdown.replace(
    ATTACHMENT_MD_INBOUND_RE,
    (
      full,
      prefix: string,
      href: string,
      title: string | undefined,
      suffix: string
    ) => {
      const resolved = resolveFromPage(ctx.pageFilePath, href);
      if (!resolved) return full;
      const params = new URLSearchParams({
        workspaceId: ctx.workspaceId,
        path: resolved,
      });
      return `${prefix}/api/attachments/by-path?${params.toString()}${title ?? ''}${suffix}`;
    }
  );
}

export function rewriteAttachmentMarkdownOutbound(
  markdown: string,
  ctx: { workspaceId: string; pageFilePath: string }
): string {
  return markdown.replace(
    ATTACHMENT_MD_OUTBOUND_RE,
    (
      full,
      prefix: string,
      query: string,
      title: string | undefined,
      suffix: string
    ) => {
      // Markdown serializers (incl. milkdown) escape '&' as '\&' in URLs.
      // Unescape before parsing the query string.
      const unescaped = query.replace(/\\([^a-zA-Z0-9])/g, '$1');
      const params = new URLSearchParams(unescaped);
      const ws = params.get('workspaceId');
      const p = params.get('path');
      if (!ws || !p || ws !== ctx.workspaceId) return full;
      const relative = pageRelative(ctx.pageFilePath, p);
      return `${prefix}${relative}${title ?? ''}${suffix}`;
    }
  );
}
