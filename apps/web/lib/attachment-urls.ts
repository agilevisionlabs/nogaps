import { resolveFromPage } from '@/lib/portable-paths';

const ATTACHMENT_URL_RE =
  /\/api\/attachments\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\?[^)\s"'<>]*)?/gi;

function withQueryParam(
  query: string | undefined,
  key: string,
  value: string
): string {
  const params = new URLSearchParams(
    query?.startsWith('?') ? query.slice(1) : (query ?? '')
  );
  params.set(key, value);
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

export function appendShareTokenToAttachmentUrls(
  content: string,
  shareToken: string
): string {
  if (!content || !shareToken) return content;

  return content.replace(
    ATTACHMENT_URL_RE,
    (_match, attachmentId: string, query: string | undefined) => {
      const nextQuery = withQueryParam(query, 'shareToken', shareToken);
      return `/api/attachments/${attachmentId}${nextQuery}`;
    }
  );
}

/**
 * URL rewriter for renderMarkdown: rewrites both legacy uuid-form attachment
 * URLs and new workspace-relative attachment refs (e.g.
 * `./.attachments/<pageId>/foo.png`) into URLs the browser can fetch.
 * Carries a share token where present.
 */
export function buildPublishedUrlRewriter(opts: {
  workspaceId: string;
  pageFilePath: string;
  shareToken?: string;
}): (rawUrl: string, kind: 'image' | 'link') => string {
  const { workspaceId, pageFilePath, shareToken } = opts;

  return (rawUrl) => {
    const uuidMatch = ATTACHMENT_URL_RE.exec(rawUrl);
    ATTACHMENT_URL_RE.lastIndex = 0;
    if (uuidMatch) {
      if (!shareToken) return rawUrl;
      return rawUrl.replace(
        ATTACHMENT_URL_RE,
        (_m, id: string, q: string | undefined) =>
          `/api/attachments/${id}${withQueryParam(q, 'shareToken', shareToken)}`
      );
    }

    if (rawUrl.startsWith('./') || rawUrl.startsWith('../')) {
      const resolved = resolveFromPage(pageFilePath, rawUrl);
      if (!resolved) return rawUrl;
      const params = new URLSearchParams({ workspaceId, path: resolved });
      if (shareToken) params.set('shareToken', shareToken);
      return `/api/attachments/by-path?${params.toString()}`;
    }

    return rawUrl;
  };
}

export const SAFE_INLINE_RASTER_MIMES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
] as const;

export type SafeInlineRasterMime = (typeof SAFE_INLINE_RASTER_MIMES)[number];

const BLOCKED_ACTIVE_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'application/javascript',
  'text/javascript',
  'application/x-javascript',
  'text/ecmascript',
  'application/ecmascript',
  'text/xml',
  'application/xml',
]);

const BLOCKED_ACTIVE_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.svgz',
  '.js',
  '.mjs',
  '.cjs',
  '.xml',
  '.xsl',
  '.xslt',
]);

const OOXML_MIME_BY_EXT: Record<string, string> = {
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx':
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function hasBytesAt(
  buf: Uint8Array,
  offset: number,
  expected: number[]
): boolean {
  if (buf.length < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (buf[offset + i] !== expected[i]) return false;
  }
  return true;
}

export function detectRasterMime(buf: Uint8Array): SafeInlineRasterMime | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (hasBytesAt(buf, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (hasBytesAt(buf, 0, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  // GIF: GIF87a or GIF89a
  if (
    hasBytesAt(buf, 0, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    hasBytesAt(buf, 0, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    hasBytesAt(buf, 0, [0x52, 0x49, 0x46, 0x46]) &&
    hasBytesAt(buf, 8, [0x57, 0x45, 0x42, 0x50])
  ) {
    return 'image/webp';
  }
  return null;
}

export function sniffInlineRasterImage(
  buf: Uint8Array,
  storedMimeType: string
): SafeInlineRasterMime | null {
  const normalized = storedMimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!(SAFE_INLINE_RASTER_MIMES as readonly string[]).includes(normalized)) {
    return null;
  }
  const detected = detectRasterMime(buf);
  return detected === normalized ? detected : null;
}

function isValidUtf8WithoutNulls(buf: Uint8Array): boolean {
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x00) return false;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

export type AttachmentValidationResult =
  | { ok: true; mimeType: string; isInlineRaster: boolean }
  | { ok: false; error: string };

export function validateAttachmentUpload(input: {
  buffer: Uint8Array;
  filename: string;
  declaredMimeType?: string | null;
}): AttachmentValidationResult {
  const { buffer, filename } = input;
  const base = filename.split(/[/\\]/).pop() ?? '';
  const dotIdx = base.lastIndexOf('.');
  const ext = dotIdx >= 0 ? base.slice(dotIdx).toLowerCase() : '';
  const declaredMime = (input.declaredMimeType ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (
    BLOCKED_ACTIVE_EXTENSIONS.has(ext) ||
    BLOCKED_ACTIVE_MIMES.has(declaredMime)
  ) {
    return {
      ok: false,
      error: 'Unsupported or potentially unsafe file type',
    };
  }

  const isGenericOrEmptyMime =
    declaredMime === '' || declaredMime === 'application/octet-stream';

  const rasterMime = detectRasterMime(buffer);
  if (rasterMime) {
    const extAllowed =
      (rasterMime === 'image/png' && (ext === '.png' || ext === '')) ||
      (rasterMime === 'image/jpeg' &&
        (ext === '.jpg' || ext === '.jpeg' || ext === '')) ||
      (rasterMime === 'image/gif' && (ext === '.gif' || ext === '')) ||
      (rasterMime === 'image/webp' && (ext === '.webp' || ext === ''));

    const mimeAllowed =
      isGenericOrEmptyMime ||
      declaredMime === rasterMime ||
      (rasterMime === 'image/jpeg' && declaredMime === 'image/jpg');

    if (extAllowed && mimeAllowed) {
      return { ok: true, mimeType: rasterMime, isInlineRaster: true };
    }
    return {
      ok: false,
      error: 'File extension or MIME type does not match image content',
    };
  }

  // PDF: %PDF-
  if (hasBytesAt(buffer, 0, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    if (
      (ext === '.pdf' || ext === '') &&
      (isGenericOrEmptyMime || declaredMime === 'application/pdf')
    ) {
      return { ok: true, mimeType: 'application/pdf', isInlineRaster: false };
    }
    return {
      ok: false,
      error: 'File extension or MIME type does not match PDF content',
    };
  }

  // ZIP / OOXML: PK\x03\x04
  if (hasBytesAt(buffer, 0, [0x50, 0x4b, 0x03, 0x04])) {
    const expectedOoxmlMime = OOXML_MIME_BY_EXT[ext];
    if (expectedOoxmlMime) {
      if (declaredMime === expectedOoxmlMime) {
        return {
          ok: true,
          mimeType: expectedOoxmlMime,
          isInlineRaster: false,
        };
      }
      return {
        ok: false,
        error: 'Office document MIME type does not match file extension',
      };
    }

    if (
      ext === '.zip' &&
      (isGenericOrEmptyMime ||
        declaredMime === 'application/zip' ||
        declaredMime === 'application/x-zip-compressed')
    ) {
      return { ok: true, mimeType: 'application/zip', isInlineRaster: false };
    }

    return {
      ok: false,
      error: 'Unsupported ZIP-based file type',
    };
  }

  // Plain text / CSV: only .txt or .csv, valid UTF-8 with no null bytes
  if (ext === '.txt' || ext === '.csv') {
    const allowedTextMime =
      isGenericOrEmptyMime ||
      declaredMime === 'text/plain' ||
      (ext === '.csv' &&
        (declaredMime === 'text/csv' || declaredMime === 'application/csv'));

    if (allowedTextMime && isValidUtf8WithoutNulls(buffer)) {
      return {
        ok: true,
        mimeType: ext === '.csv' ? 'text/csv' : 'text/plain',
        isInlineRaster: false,
      };
    }
  }

  return {
    ok: false,
    error: 'Unsupported file type',
  };
}
