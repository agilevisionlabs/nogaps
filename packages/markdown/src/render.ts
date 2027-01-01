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

type HastNode = {
  type?: string;
  tagName?: string;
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

const MARKDOWN_IMAGE_SANITIZE_SCHEMA = {
  ...defaultSchema,
  attributes: {
    ...defaultSchema.attributes,
    img: [
      ...((defaultSchema.attributes?.img as any[]) ?? []),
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
  },
};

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
      | RenderMarkdownOptions
      | undefined;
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
  .use(rehypeMarkdownImagePresentation)
  .use(rehypeSanitize, MARKDOWN_IMAGE_SANITIZE_SCHEMA)
  .use(rehypeStringify)
  .freeze();

export async function renderMarkdown(
  markdown: string,
  options: RenderMarkdownOptions = {}
): Promise<string> {
  const result = await markdownProcessor.process({
    value: markdown,
    data: {
      [RENDER_OPTIONS_DATA_KEY]: options,
    },
  });
  return String(result);
}
