export const MARKDOWN_IMAGE_CLASS = 'nogaps-image';
export const MARKDOWN_IMAGE_PRESENTATION_PREFIX = 'nogaps:';

export const MARKDOWN_IMAGE_SIZES = ['small', 'medium', 'large'] as const;
export const MARKDOWN_IMAGE_ALIGNMENTS = ['left', 'center', 'right'] as const;

export type MarkdownImageSize = (typeof MARKDOWN_IMAGE_SIZES)[number];
export type MarkdownImageAlignment = (typeof MARKDOWN_IMAGE_ALIGNMENTS)[number];

export interface MarkdownImagePresentation {
  align: MarkdownImageAlignment;
  size: MarkdownImageSize;
}

export interface ParsedMarkdownImageTitle {
  presentation: MarkdownImagePresentation | null;
  title: string;
}

export const DEFAULT_MARKDOWN_IMAGE_PRESENTATION: MarkdownImagePresentation = {
  size: 'medium',
  align: 'center',
};

function isMarkdownImageSize(value: string): value is MarkdownImageSize {
  return (MARKDOWN_IMAGE_SIZES as readonly string[]).includes(value);
}

function isMarkdownImageAlignment(
  value: string
): value is MarkdownImageAlignment {
  return (MARKDOWN_IMAGE_ALIGNMENTS as readonly string[]).includes(value);
}

export function parseMarkdownImageTitle(
  rawTitle: string | null | undefined
): ParsedMarkdownImageTitle {
  const title = rawTitle?.trim() ?? '';
  if (!title.startsWith(MARKDOWN_IMAGE_PRESENTATION_PREFIX)) {
    return {
      presentation: null,
      title,
    };
  }

  const encoded = title.slice(MARKDOWN_IMAGE_PRESENTATION_PREFIX.length);
  const [metadataPart, ...titleParts] = encoded.split('|');
  const titleText = titleParts.join('|').trim();

  let align: MarkdownImageAlignment | null = null;
  let size: MarkdownImageSize | null = null;

  for (const entry of metadataPart.split(';')) {
    const [rawKey, rawValue] = entry.split('=');
    const key = rawKey?.trim();
    const value = rawValue?.trim();

    if (!key || !value) {
      continue;
    }

    if (key === 'size' && isMarkdownImageSize(value)) {
      size = value;
      continue;
    }

    if (key === 'align' && isMarkdownImageAlignment(value)) {
      align = value;
    }
  }

  if (!size || !align) {
    return {
      presentation: null,
      title: titleText,
    };
  }

  return {
    presentation: {
      size,
      align,
    },
    title: titleText,
  };
}

export function buildMarkdownImageTitle(
  title: string | null | undefined,
  presentation: MarkdownImagePresentation
): string {
  const cleanTitle = title?.trim() ?? '';
  const metadata = `size=${presentation.size};align=${presentation.align}`;
  return cleanTitle
    ? `${MARKDOWN_IMAGE_PRESENTATION_PREFIX}${metadata}|${cleanTitle}`
    : `${MARKDOWN_IMAGE_PRESENTATION_PREFIX}${metadata}`;
}

export function getMarkdownImageClassNames(
  presentation: MarkdownImagePresentation | null | undefined
): string[] {
  if (!presentation) {
    return [];
  }

  return [
    MARKDOWN_IMAGE_CLASS,
    `${MARKDOWN_IMAGE_CLASS}--size-${presentation.size}`,
    `${MARKDOWN_IMAGE_CLASS}--align-${presentation.align}`,
  ];
}
