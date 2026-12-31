import path from 'node:path';
import type { StorageBackend, TreeNode } from '@nogaps/storage';

import { createWorkspaceStorageBackend } from './storage-backend';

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
