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

export interface RenderMarkdownOptions {
  /**
   * Rewrite `<img src>` and `<a href>` URLs at render time. Receives the raw
   * URL as it appears in markdown and returns the URL to use in HTML output.
   * Called for every image and anchor in the document.
   */
  rewriteUrl?: (rawUrl: string, kind: 'image' | 'link') => string;
}

function applyMarkdownImagePresentation(
  node: HastNode,
  rewriteUrl?: RenderMarkdownOptions['rewriteUrl']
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

    if (rewriteUrl && typeof node.properties.src === 'string') {
      node.properties.src = rewriteUrl(node.properties.src, 'image');
    }
  }

  if (
    rewriteUrl &&
    node.tagName === 'a' &&
    node.properties &&
    typeof node.properties.href === 'string'
  ) {
    node.properties.href = rewriteUrl(node.properties.href, 'link');
  }

  if (!node.children) {
    return;
  }

  for (const child of node.children) {
    applyMarkdownImagePresentation(child, rewriteUrl);
  }
}

function rehypeMarkdownImagePresentation(
  rewriteUrl?: RenderMarkdownOptions['rewriteUrl']
) {
  return (tree: HastNode) => {
    applyMarkdownImagePresentation(tree, rewriteUrl);
  };
}

export async function renderMarkdown(
  markdown: string,
  options: RenderMarkdownOptions = {}
): Promise<string> {
  const result = await unified()
    .use(remarkParse)
    .use(remarkFrontmatter)
    .use(remarkGfm)
    .use(remarkRehype)
    .use(rehypeHighlight)
    .use(rehypeMarkdownImagePresentation, options.rewriteUrl)
    .use(rehypeSanitize, MARKDOWN_IMAGE_SANITIZE_SCHEMA)
    .use(rehypeStringify)
    .process(markdown);
  return String(result);
}
