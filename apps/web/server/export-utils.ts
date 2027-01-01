import path from 'node:path';
import { Zip, ZipDeflate } from 'fflate';
import type { StorageBackend, TreeNode } from '@nogaps/storage';

import { createWorkspaceStorageBackend } from './storage-backend';

export const MAX_EXPORT_FILES = 2000;
export const MAX_EXPORT_BYTES = 100 * 1024 * 1024;
export const DEFAULT_EXPORT_CONCURRENCY = 12;
const STREAM_HIGH_WATER_MARK_BYTES = 256 * 1024;

export class ExportByteLimitError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`Export exceeds maximum byte size of ${maxBytes} bytes`);
    this.name = 'ExportByteLimitError';
    this.maxBytes = maxBytes;
  }
}

/** Recursively collect all file paths from a storage tree. */
export function flattenTree(nodes: TreeNode[]): string[] {
  const paths: string[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      paths.push(node.path);
    }
    if (node.children) {
      paths.push(...flattenTree(node.children));
    }
  }
  return paths;
}

/** Returns true for internal metadata paths that should not be exported. */
export function isExcludedPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return normalized === '.nogaps' || normalized.startsWith('.nogaps/');
}

/** Returns today's date as YYYY-MM-DD. */
export function formatExportDate(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Create a StorageBackend from a workspace record. */
export function createBackend(workspace: {
  storageBackend: string;
  gitRepoPath: string | null;
  s3Prefix: string | null;
}): StorageBackend {
  return createWorkspaceStorageBackend(workspace);
}

export interface ExportPageRecord {
  id: string;
  spaceId: string;
  parentPageId: string | null;
  filePath: string;
}

export interface ExportSpaceRecord {
  id: string;
  gitPath: string;
}

export interface ExportAttachmentRecord {
  pageId: string | null;
  filePath: string;
}

export interface ExportPlanEntry {
  storagePath: string;
  zipPath: string;
}

function stripControlChars(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += raw[i]!;
    }
  }
  return out;
}

function sanitizePathSegment(raw: string): string | null {
  const cleaned = stripControlChars(raw);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return null;
  }
  return cleaned;
}

function sanitizeRelativeSegments(rawPath: string): string[] {
  const normalized = rawPath.replace(/\\/g, '/');
  const segments: string[] = [];
  for (const part of normalized.split('/')) {
    const safe = sanitizePathSegment(part);
    if (safe) {
      segments.push(safe);
    }
  }
  return segments;
}

/**
 * Compute hierarchical ZIP entry paths using `parentPageId` ancestor chains.
 * Root pages retain their existing paths (`<space>/<slug>.md` in workspace
 * exports, `<slug>.md` in space exports), while nested child pages are placed
 * under their parent slug folders (`<parent>/<child>.md`).
 */
export function buildHierarchicalExportPlan(opts: {
  pages: ExportPageRecord[];
  spaces: ExportSpaceRecord[];
  attachments: ExportAttachmentRecord[];
  includeSpacePrefix: boolean;
}): ExportPlanEntry[] {
  const pageById = new Map(opts.pages.map((p) => [p.id, p]));
  const spaceById = new Map(opts.spaces.map((s) => [s.id, s]));
  const entries: ExportPlanEntry[] = [];
  const seenStoragePaths = new Set<string>();
  const pageExportDirById = new Map<string, string>();

  for (const page of opts.pages) {
    if (isExcludedPath(page.filePath)) continue;

    const ancestorSlugs: string[] = [];
    const visited = new Set<string>([page.id]);
    let currentParentId = page.parentPageId;
    let depth = 0;

    while (currentParentId && !visited.has(currentParentId) && depth < 100) {
      visited.add(currentParentId);
      const parent = pageById.get(currentParentId);
      if (!parent) break;
      const parentNormalized = parent.filePath.replace(/\\/g, '/');
      const rawParentSlug = path.posix.basename(parentNormalized, '.md');
      const safeParentSlug =
        sanitizePathSegment(rawParentSlug) ?? sanitizePathSegment(parent.id);
      if (safeParentSlug) {
        ancestorSlugs.push(safeParentSlug);
      }
      currentParentId = parent.parentPageId;
      depth += 1;
    }

    ancestorSlugs.reverse();

    const normalizedPagePath = page.filePath.replace(/\\/g, '/');
    const rawSpacePrefix = opts.includeSpacePrefix
      ? (spaceById.get(page.spaceId)?.gitPath ??
        path.posix.dirname(normalizedPagePath))
      : '';
    const spaceSegments = rawSpacePrefix
      ? sanitizeRelativeSegments(rawSpacePrefix)
      : [];

    const rawLeafFilename = path.posix.basename(normalizedPagePath);
    const safePageId = sanitizePathSegment(page.id) ?? 'page';
    const leafFilename =
      sanitizePathSegment(rawLeafFilename) ?? `${safePageId}.md`;

    const pageDirSegments = [...spaceSegments, ...ancestorSlugs];
    const pageDir = pageDirSegments.join('/');
    const zipPath = [...pageDirSegments, leafFilename].join('/');

    pageExportDirById.set(page.id, pageDir);
    if (!seenStoragePaths.has(page.filePath)) {
      seenStoragePaths.add(page.filePath);
      entries.push({ storagePath: page.filePath, zipPath });
    }
  }

  for (const att of opts.attachments) {
    if (isExcludedPath(att.filePath)) continue;
    if (seenStoragePaths.has(att.filePath)) continue;
    seenStoragePaths.add(att.filePath);

    const normalizedAttPath = att.filePath.replace(/\\/g, '/');
    let zipSegments: string[];

    if (att.pageId && pageExportDirById.has(att.pageId)) {
      const pageDir = pageExportDirById.get(att.pageId)!;
      const pageDirSegments = pageDir ? pageDir.split('/').filter(Boolean) : [];
      const marker = '/.attachments/';
      const markerIdx = normalizedAttPath.indexOf(marker);
      let attSegments: string[];
      if (markerIdx !== -1) {
        attSegments = sanitizeRelativeSegments(
          normalizedAttPath.slice(markerIdx + 1)
        );
      } else {
        const safeAttId = sanitizePathSegment(att.pageId) ?? 'page';
        const base =
          sanitizePathSegment(path.posix.basename(normalizedAttPath)) ??
          'attachment';
        attSegments = ['.attachments', safeAttId, base];
      }
      zipSegments = [...pageDirSegments, ...attSegments];
    } else if (!opts.includeSpacePrefix) {
      const page = att.pageId ? pageById.get(att.pageId) : undefined;
      const spaceGitPath = page ? spaceById.get(page.spaceId)?.gitPath : null;
      const normalizedSpace = spaceGitPath?.replace(/\\/g, '/') ?? null;
      const trimmed =
        normalizedSpace && normalizedAttPath.startsWith(normalizedSpace + '/')
          ? normalizedAttPath.slice(normalizedSpace.length + 1)
          : normalizedAttPath;
      zipSegments = sanitizeRelativeSegments(trimmed);
    } else {
      zipSegments = sanitizeRelativeSegments(normalizedAttPath);
    }

    if (zipSegments.length === 0) {
      zipSegments = ['attachment'];
    }

    entries.push({
      storagePath: att.filePath,
      zipPath: zipSegments.join('/'),
    });
  }

  return entries;
}

/**
 * Sum stored attachment byte sizes for non-excluded, unique attachments
 * included in the export plan so clearly oversized exports can be rejected
 * with HTTP 413 before streaming starts.
 */
export function sumAttachmentBytes(
  attachmentList: ReadonlyArray<{
    filePath: string;
    sizeBytes: bigint | number;
  }>,
  includedStoragePaths?: ReadonlySet<string>
): bigint {
  let total = 0n;
  const seen = new Set<string>();
  for (const att of attachmentList) {
    if (isExcludedPath(att.filePath)) continue;
    if (seen.has(att.filePath)) continue;
    if (includedStoragePaths && !includedStoragePaths.has(att.filePath)) {
      continue;
    }
    seen.add(att.filePath);
    const size =
      typeof att.sizeBytes === 'bigint'
        ? att.sizeBytes
        : BigInt(Math.max(0, Math.trunc(att.sizeBytes)));
    if (size > 0n) {
      total += size;
    }
  }
  return total;
}

export interface StreamingExportOptions {
  entries: readonly ExportPlanEntry[];
  backend: Pick<StorageBackend, 'readFile'>;
  maxBytes?: number;
  concurrency?: number;
  signal?: AbortSignal;
  onFileReadError?: (storagePath: string, error: unknown) => void;
}

/**
 * Stream a ZIP archive of the planned export entries while reading files from
 * storage using a bounded concurrency pool. Enforces `maxBytes` during
 * streaming and stops pending reads when aborted or cancelled.
 */
export function createStreamingExportZip(
  opts: StreamingExportOptions
): ReadableStream<Uint8Array> {
  const maxBytes = opts.maxBytes ?? MAX_EXPORT_BYTES;
  const concurrency = Math.max(
    1,
    Math.trunc(opts.concurrency ?? DEFAULT_EXPORT_CONCURRENCY)
  );
  const onFileReadError =
    opts.onFileReadError ??
    ((storagePath: string, err: unknown) => {
      console.warn(`[export] Failed to read file ${storagePath}:`, err);
    });

  let aborted = false;
  let streamClosed = false;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  const drainWaiters: Array<() => void> = [];
  let removeAbortListener: (() => void) | null = null;

  const wakeDrainWaiters = () => {
    while (drainWaiters.length > 0) {
      const resolve = drainWaiters.shift();
      resolve?.();
    }
  };

  const cleanup = () => {
    if (removeAbortListener) {
      removeAbortListener();
      removeAbortListener = null;
    }
    wakeDrainWaiters();
  };

  const safeError = (err: unknown) => {
    aborted = true;
    if (!streamClosed && controllerRef) {
      streamClosed = true;
      try {
        controllerRef.error(err);
      } catch {
        // Controller may already be closed or errored.
      }
    }
    cleanup();
  };

  const safeClose = () => {
    if (!streamClosed && controllerRef) {
      streamClosed = true;
      try {
        controllerRef.close();
      } catch {
        // Controller may already be closed or errored.
      }
    }
    cleanup();
  };

  const waitForDrain = (): Promise<void> => {
    if (
      aborted ||
      streamClosed ||
      !controllerRef ||
      controllerRef.desiredSize === null ||
      controllerRef.desiredSize > 0
    ) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      drainWaiters.push(resolve);
    });
  };

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controllerRef = controller;

        if (opts.signal?.aborted) {
          safeError(
            opts.signal.reason ??
              new DOMException('Export aborted', 'AbortError')
          );
          return;
        }

        if (opts.signal) {
          const onAbort = () => {
            safeError(
              opts.signal?.reason ??
                new DOMException('Export aborted', 'AbortError')
            );
          };
          opts.signal.addEventListener('abort', onAbort, { once: true });
          removeAbortListener = () => {
            opts.signal?.removeEventListener('abort', onAbort);
          };
        }

        const zip = new Zip((err, data, final) => {
          if (aborted || streamClosed) return;
          if (err) {
            safeError(err);
            return;
          }
          if (data.byteLength > 0) {
            try {
              controller.enqueue(data);
            } catch {
              aborted = true;
              streamClosed = true;
              cleanup();
              return;
            }
          }
          if (final) {
            safeClose();
          }
        });

        const totalEntries = opts.entries.length;
        if (totalEntries === 0) {
          zip.end();
          return;
        }

        let nextIndex = 0;
        let totalBytes = 0;

        const worker = async () => {
          while (!aborted && !streamClosed) {
            await waitForDrain();
            if (aborted || streamClosed) break;

            const idx = nextIndex++;
            if (idx >= totalEntries) break;

            const entry = opts.entries[idx]!;
            let content: Buffer;
            try {
              content = await opts.backend.readFile(entry.storagePath);
            } catch (err) {
              if (!aborted && !streamClosed) {
                onFileReadError(entry.storagePath, err);
              }
              continue;
            }

            if (aborted || streamClosed) break;

            if (totalBytes + content.length > maxBytes) {
              safeError(new ExportByteLimitError(maxBytes));
              break;
            }

            totalBytes += content.length;

            const zipFile = new ZipDeflate(entry.zipPath, { level: 6 });
            zip.add(zipFile);
            zipFile.push(content, true);
          }
        };

        const workerCount = Math.min(concurrency, totalEntries);
        const workers = Array.from({ length: workerCount }, () => worker());

        void Promise.all(workers).then(
          () => {
            if (!aborted && !streamClosed) {
              zip.end();
            }
          },
          (err) => {
            safeError(err);
          }
        );
      },

      pull() {
        wakeDrainWaiters();
      },

      cancel() {
        aborted = true;
        streamClosed = true;
        cleanup();
      },
    },
    new ByteLengthQueuingStrategy({
      highWaterMark: STREAM_HIGH_WATER_MARK_BYTES,
    })
  );
}

export interface ExportZipResponseOptions extends StreamingExportOptions {
  filename: string;
}

/** Build a streaming HTTP ZIP attachment response for an export plan. */
export function createExportZipResponse(
  opts: ExportZipResponseOptions
): Response {
  const stream = createStreamingExportZip(opts);
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${opts.filename}"`,
    },
  });
}
