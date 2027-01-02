import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';
import remarkRehype from 'remark-rehype';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';
import rehypeStringify from 'rehype-stringify';

import {
  getMarkdownImageClassNames,
  parseMarkdownImageTitle,
} from './image-presentation';
import { stripMarkdownForExcerpt } from './extract';

type HastNode = {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

type MarkdownUrlTarget = {
  properties: Record<string, unknown>;
  attr: 'src' | 'href';
  rawUrl: string;
  kind: MarkdownUrlKind;
};

type VFileLike = {
  data?: Record<string, unknown>;
};

const RENDER_OPTIONS_DATA_KEY = 'nogapsRenderMarkdownOptions';
const RENDER_HEADINGS_DATA_KEY = 'nogapsRenderMarkdownHeadings';

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/**
 * Guard against DOM clobbering globals when generating clean heading `id`
 * attributes without the `user-content-` prefix.
 */
const RESERVED_HEADING_SLUGS = new Set([
  'window',
  'document',
  'location',
  'top',
  'self',
  'parent',
  'frames',
  'length',
  'history',
  'navigator',
  'constructor',
  '__proto__',
  'prototype',
  'tostring',
  'valueof',
]);

const MARKDOWN_SANITIZE_SCHEMA: typeof defaultSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  attributes: {
    ...defaultSchema.attributes,
    img: [
      ...(defaultSchema.attributes?.img ?? []),
      [
        'className',
        'nogaps-image',
        'nogaps-image--size-small',
        'nogaps-image--size-medium',
        'nogaps-image--size-large',
        'nogaps-image--align-left',
        'nogaps-image--align-center',
        'nogaps-image--align-right',
      ],
    ],
    code: [
      ['className', 'hljs', /^hljs-[a-z0-9_-]+$/i, /^language-[a-z0-9_+-]+$/i],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ['className', 'hljs', /^hljs-[a-z0-9_-]+$/i],
    ],
  },
};

export interface MarkdownHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface RenderMarkdownResult {
  html: string;
  headings: MarkdownHeading[];
  readingTimeMinutes: number;
}

/**
 * Convert heading text into a deterministic, URL-safe ASCII slug.
 */
export function slugifyHeading(text: string): string {
  const normalized = text
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (!normalized) {
    return 'section';
  }
  if (RESERVED_HEADING_SLUGS.has(normalized)) {
    return `section-${normalized}`;
  }
  return normalized;
}

/**
 * Estimate reading time in minutes (200 WPM, minimum 1 minute).
 */
export function estimateReadingTimeMinutes(markdown: string): number {
  const plain = stripMarkdownForExcerpt(markdown, 0);
  if (!plain) return 1;
  const wordCount = plain.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(wordCount / 200));
}

function extractHastText(node: HastNode): string {
  if (node.type === 'text' && typeof node.value === 'string') {
    return node.value;
  }
  if (!node.children || node.children.length === 0) {
    return '';
  }
  return node.children.map(extractHastText).join('');
}

function assignHeadingAnchors(
  node: HastNode,
  slugCounts: Map<string, number>,
  headings: MarkdownHeading[]
): void {
  if (node.tagName && HEADING_TAGS.has(node.tagName)) {
    const text = extractHastText(node).replace(/\s+/g, ' ').trim();
    if (text) {
      const baseSlug = slugifyHeading(text);
      const count = slugCounts.get(baseSlug) ?? 0;
      slugCounts.set(baseSlug, count + 1);
      const id = count === 0 ? baseSlug : `${baseSlug}-${count}`;

      node.properties = node.properties ?? {};
      node.properties.id = id;

      if (node.tagName === 'h2' || node.tagName === 'h3') {
        headings.push({
          id,
          text,
          level: node.tagName === 'h2' ? 2 : 3,
        });
      }
    }
  }

  if (!node.children) {
    return;
  }

  for (const child of node.children) {
    assignHeadingAnchors(child, slugCounts, headings);
  }
}

function rehypeHeadingAnchors() {
  return (tree: HastNode, file: VFileLike) => {
    const slugCounts = new Map<string, number>();
    const headings: MarkdownHeading[] = [];
    assignHeadingAnchors(tree, slugCounts, headings);
    file.data = file.data ?? {};
    file.data[RENDER_HEADINGS_DATA_KEY] = headings;
  };
}

function toClassNameList(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.split(/\s+/).filter(Boolean);
  }

  if (Array.isArray(value)) {
    return value.filter((entry): entry is string => typeof entry === 'string');
  }

  return [];
}

export type MarkdownUrlKind = 'image' | 'link';

export type MarkdownUrlRewriter = (
  rawUrl: string,
  kind: MarkdownUrlKind
) => string;

export interface MarkdownUrlRef {
  rawUrl: string;
  kind: MarkdownUrlKind;
}

export interface RenderMarkdownOptions {
  /**
   * Rewrite `<img src>` and `<a href>` URLs at render time. Receives the raw
   * URL as it appears in markdown and returns the URL to use in HTML output.
   * Called for every image and anchor in the document.
   */
  rewriteUrl?: MarkdownUrlRewriter;
  /**
   * Optional async hook called once per render with every raw `<img src>` and
   * `<a href>` URL found in the HAST tree before `rehypeSanitize` runs.
   * If it returns a URL rewriter function, that rewriter is applied in place
   * to the collected image and anchor nodes. Returning `null` or `undefined`
   * falls back to `rewriteUrl` (or leaves URLs unchanged if not provided).
   */
  prepareUrlRewriter?: (
    urls: readonly MarkdownUrlRef[]
  ) =>
    | Promise<MarkdownUrlRewriter | null | undefined>
    | MarkdownUrlRewriter
    | null
    | undefined;
}

function applyMarkdownImagePresentation(
  node: HastNode,
  urlTargets: MarkdownUrlTarget[]
): void {
  if (node.tagName === 'img' && node.properties) {
    const rawTitle =
      typeof node.properties.title === 'string' ? node.properties.title : '';
    const parsed = parseMarkdownImageTitle(rawTitle);
    const classNames = getMarkdownImageClassNames(parsed.presentation);

    if (classNames.length > 0) {
      const existingClassNames = toClassNameList(node.properties.className);
      node.properties.className = Array.from(
        new Set([...existingClassNames, ...classNames])
      );
    }

    if (parsed.title) {
      node.properties.title = parsed.title;
    } else {
      delete node.properties.title;
    }

    if (typeof node.properties.src === 'string') {
      urlTargets.push({
        properties: node.properties,
        attr: 'src',
        rawUrl: node.properties.src,
        kind: 'image',
      });
    }
  }

  if (
    node.tagName === 'a' &&
    node.properties &&
    typeof node.properties.href === 'string'
  ) {
    urlTargets.push({
      properties: node.properties,
      attr: 'href',
      rawUrl: node.properties.href,
      kind: 'link',
    });
  }

  if (!node.children) {
    return;
  }

  for (const child of node.children) {
    applyMarkdownImagePresentation(child, urlTargets);
  }
}

function rehypeMarkdownImagePresentation() {
  return async (tree: HastNode, file: VFileLike) => {
    const options = file.data?.[RENDER_OPTIONS_DATA_KEY] as
      RenderMarkdownOptions | undefined;
    const urlTargets: MarkdownUrlTarget[] = [];
    applyMarkdownImagePresentation(tree, urlTargets);

    let effectiveRewriter = options?.rewriteUrl;
    if (options?.prepareUrlRewriter) {
      const prepared = await options.prepareUrlRewriter(
        urlTargets.map(({ rawUrl, kind }) => ({ rawUrl, kind }))
      );
      effectiveRewriter = prepared ?? effectiveRewriter;
    }

    if (!effectiveRewriter) {
      return;
    }

    for (const target of urlTargets) {
      target.properties[target.attr] = effectiveRewriter(
        target.rawUrl,
        target.kind
      );
    }
  };
}

const markdownProcessor = unified()
  .use(remarkParse)
  .use(remarkFrontmatter)
  .use(remarkGfm)
  .use(remarkRehype)
  .use(rehypeHighlight)
  .use(rehypeHeadingAnchors)
  .use(rehypeMarkdownImagePresentation)
  .use(rehypeSanitize, MARKDOWN_SANITIZE_SCHEMA)
  .use(rehypeStringify)
  .freeze();

export async function renderMarkdownDocument(
  markdown: string,
  options: RenderMarkdownOptions = {}
): Promise<RenderMarkdownResult> {
  const result = await markdownProcessor.process({
    value: markdown,
    data: {
      [RENDER_OPTIONS_DATA_KEY]: options,
    },
  });
  const headings =
    (result.data?.[RENDER_HEADINGS_DATA_KEY] as
      MarkdownHeading[] | undefined) ?? [];
  return {
    html: String(result),
    headings,
    readingTimeMinutes: estimateReadingTimeMinutes(markdown),
  };
}

export async function renderMarkdown(
  markdown: string,
  options: RenderMarkdownOptions = {}
): Promise<string> {
  const { html } = await renderMarkdownDocument(markdown, options);
  return html;
}
