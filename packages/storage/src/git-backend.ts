import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import git from 'isomorphic-git';
import type { StorageBackend } from './interface';
import type {
  CommitMeta,
  DiffResult,
  PaginationOpts,
  Revision,
  TreeNode,
} from './types';

export interface GitBackendOptions {
  repoPath: string;
}

export class GitBackend implements StorageBackend {
  private readonly repoPath: string;

  constructor(opts: GitBackendOptions) {
    this.repoPath = path.resolve(opts.repoPath);
  }

  // ---------------------------------------------------------------------------
  // Initialization
  // ---------------------------------------------------------------------------

  async initialize(): Promise<void> {
    const gitDir = path.join(this.repoPath, '.git');
    const headPath = path.join(gitDir, 'HEAD');

    let needsInit = false;
    try {
      await fsp.access(headPath);
    } catch {
      needsInit = true;
    }

    if (needsInit) {
      await fsp.mkdir(this.repoPath, { recursive: true });
      await git.init({ fs, dir: this.repoPath, defaultBranch: 'main' });

      // Create the initial workspace marker so we have a first commit.
      const markerDir = path.join(this.repoPath, '.nogaps');
      await fsp.mkdir(markerDir, { recursive: true });
      const markerPath = path.join(markerDir, 'workspace.yaml');
      await fsp.writeFile(markerPath, '# NoGaps workspace\n', 'utf-8');

      await git.add({
        fs,
        dir: this.repoPath,
        filepath: '.nogaps/workspace.yaml',
      });
      await git.commit({
        fs,
        dir: this.repoPath,
        message: 'Initial commit',
        author: {
          name: 'NoGaps System',
          email: 'system@nogaps.local',
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Read / write
  // ---------------------------------------------------------------------------

  async readFile(filePath: string): Promise<Buffer> {
    const { absolute } = await this.resolveSafe(filePath);
    try {
      return await fsp.readFile(absolute);
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') {
        throw new FileNotFoundError(filePath);
      }
      throw err;
    }
  }

  async writeFile(
    filePath: string,
    content: Buffer,
    meta: CommitMeta
  ): Promise<Revision> {
    await this.initialize();

    const { normalized, absolute } = await this.resolveSafe(filePath);

    // Ensure parent directory exists.
    await fsp.mkdir(path.dirname(absolute), { recursive: true });
    await fsp.writeFile(absolute, content);

    await git.add({ fs, dir: this.repoPath, filepath: normalized });

    const sha = await git.commit({
      fs,
      dir: this.repoPath,
      message: meta.message,
      author: {
        name: meta.authorName,
        email: meta.authorEmail,
      },
    });

    return this.shaToRevision(sha, meta);
  }

  async deleteFile(filePath: string, meta: CommitMeta): Promise<Revision> {
    const { normalized, absolute } = await this.resolveSafe(filePath);

    try {
      await fsp.unlink(absolute);
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') {
        throw new FileNotFoundError(filePath);
      }
      throw err;
    }

    // Clean up empty parent directories up to repo root.
    await this.pruneEmptyDirs(path.dirname(absolute));

    await git.remove({ fs, dir: this.repoPath, filepath: normalized });

    const sha = await git.commit({
      fs,
      dir: this.repoPath,
      message: meta.message,
      author: {
        name: meta.authorName,
        email: meta.authorEmail,
      },
    });

    return this.shaToRevision(sha, meta);
  }

  async moveFile(
    from: string,
    to: string,
    meta: CommitMeta
  ): Promise<Revision> {
    const content = await this.readFile(from);

    const { normalized: normalizedTo, absolute: absoluteTo } =
      await this.resolveSafe(to);
    const { normalized: normalizedFrom, absolute: absoluteFrom } =
      await this.resolveSafe(from);

    if (normalizedFrom === normalizedTo) {
      await git.add({ fs, dir: this.repoPath, filepath: normalizedTo });
      const sha = await git.commit({
        fs,
        dir: this.repoPath,
        message: meta.message,
        author: {
          name: meta.authorName,
          email: meta.authorEmail,
        },
      });
      return this.shaToRevision(sha, meta);
    }

    const fromStat = await fsp.lstat(absoluteFrom);
    const toStat = await fsp.lstat(absoluteTo).catch(() => null);
    const sameInode =
      toStat !== null &&
      fromStat.dev === toStat.dev &&
      fromStat.ino === toStat.ino;

    if (sameInode) {
      await fsp.unlink(absoluteFrom);
      await this.pruneEmptyDirs(path.dirname(absoluteFrom));
      await fsp.mkdir(path.dirname(absoluteTo), { recursive: true });
      await fsp.writeFile(absoluteTo, content);
    } else {
      await fsp.mkdir(path.dirname(absoluteTo), { recursive: true });
      await fsp.writeFile(absoluteTo, content);
      await fsp.unlink(absoluteFrom);
      await this.pruneEmptyDirs(path.dirname(absoluteFrom));
    }

    await git.remove({ fs, dir: this.repoPath, filepath: normalizedFrom });
    await git.add({ fs, dir: this.repoPath, filepath: normalizedTo });

    const sha = await git.commit({
      fs,
      dir: this.repoPath,
      message: meta.message,
      author: {
        name: meta.authorName,
        email: meta.authorEmail,
      },
    });

    return this.shaToRevision(sha, meta);
  }

  // ---------------------------------------------------------------------------
  // Tree listing
  // ---------------------------------------------------------------------------

  async listTree(prefix?: string): Promise<TreeNode[]> {
    let root: string;
    let normalizedPrefix = '';
    if (prefix !== undefined && prefix !== '') {
      const resolved = await this.resolveSafe(prefix);
      root = resolved.absolute;
      normalizedPrefix = resolved.normalized;
    } else {
      root = this.repoPath;
    }

    try {
      await fsp.access(root);
    } catch {
      return [];
    }

    return this.walkDirectory(root, normalizedPrefix);
  }

  // ---------------------------------------------------------------------------
  // Revision history
  // ---------------------------------------------------------------------------

  async listRevisions(
    filePath: string,
    opts?: PaginationOpts
  ): Promise<Revision[]> {
    const normalized = this.validateAndNormalizePath(filePath);
    const log = await git.log({ fs, dir: this.repoPath });

    // Filter commits that touched the given path by comparing trees.
    const revisions: Revision[] = [];

    for (const entry of log) {
      const touched = await this.commitTouchesPath(entry.oid, normalized);
      if (touched) {
        revisions.push({
          id: entry.oid,
          message: entry.commit.message,
          authorId: '',
          authorName: entry.commit.author.name,
          timestamp: new Date(entry.commit.author.timestamp * 1000),
        });
      }
    }

    const offset = opts?.offset ?? 0;
    const limit = opts?.limit ?? revisions.length;
    return revisions.slice(offset, offset + limit);
  }

  // ---------------------------------------------------------------------------
  // Read at revision
  // ---------------------------------------------------------------------------

  async readFileAtRevision(
    filePath: string,
    revisionId: string
  ): Promise<Buffer> {
    const normalized = this.validateAndNormalizePath(filePath);
    try {
      const result = await git.readBlob({
        fs,
        dir: this.repoPath,
        oid: revisionId,
        filepath: normalized,
      });
      return Buffer.from(result.blob);
    } catch {
      throw new FileNotFoundError(`${filePath} at revision ${revisionId}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Diff
  // ---------------------------------------------------------------------------

  async diff(
    filePath: string,
    fromRev: string,
    toRev: string
  ): Promise<DiffResult> {
    const normalized = this.validateAndNormalizePath(filePath);
    const oldContent = await this.readFileAtRevision(normalized, fromRev)
      .then((b) => b.toString('utf-8'))
      .catch(() => '');

    const newContent = await this.readFileAtRevision(normalized, toRev)
      .then((b) => b.toString('utf-8'))
      .catch(() => '');

    // We provide the raw content — actual hunk-level diffing is done on the UI side.
    // Return a single hunk covering the whole file for completeness.
    const hunks =
      oldContent !== newContent
        ? [
            {
              oldStart: 1,
              oldLines: oldContent.split('\n').length,
              newStart: 1,
              newLines: newContent.split('\n').length,
              content: newContent,
            },
          ]
        : [];

    return { oldContent, newContent, hunks };
  }

  // ---------------------------------------------------------------------------
  // URL / existence
  // ---------------------------------------------------------------------------

  async getFileUrl(filePath: string): Promise<string> {
    const normalized = this.validateAndNormalizePath(filePath);
    // Convention: API endpoint for serving workspace files.
    return `/api/attachments/${encodeURIComponent(normalized)}`;
  }

  async fileExists(filePath: string): Promise<boolean> {
    const { absolute } = await this.resolveSafe(filePath);
    try {
      await fsp.access(absolute);
      return true;
    } catch {
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private validateAndNormalizePath(filePath: string): string {
    if (typeof filePath !== 'string' || filePath.includes('\0')) {
      throw new Error(`Invalid storage path: ${String(filePath)}`);
    }
    if (
      filePath.trim() === '' ||
      filePath.startsWith('/') ||
      filePath.startsWith('\\') ||
      path.isAbsolute(filePath)
    ) {
      throw new Error(`Path must be non-empty and relative: ${filePath}`);
    }

    const segments = filePath.split(/[/\\]+/);
    if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
      throw new Error(`Path traversal detected: ${filePath}`);
    }
    if (
      segments.some(
        (seg) => seg.toLowerCase() === '.git' || seg.toLowerCase() === '.nogaps'
      )
    ) {
      throw new Error(`Access to protected path is forbidden: ${filePath}`);
    }

    return segments.join('/');
  }

  /**
   * Resolve a workspace-relative path to an absolute filesystem path,
   * rejecting protected segments, traversal, and symlink escapes.
   */
  private async resolveSafe(
    filePath: string
  ): Promise<{ normalized: string; absolute: string }> {
    const normalized = this.validateAndNormalizePath(filePath);
    const absolute = path.resolve(this.repoPath, normalized);
    if (!absolute.startsWith(this.repoPath + path.sep)) {
      throw new Error(`Path traversal detected: ${filePath}`);
    }

    let realRepoPath: string;
    try {
      realRepoPath = await fsp.realpath(this.repoPath);
    } catch (err: unknown) {
      if (isNodeError(err) && err.code === 'ENOENT') {
        return { normalized, absolute };
      }
      throw err;
    }

    const segments = normalized.split('/');
    let current = this.repoPath;
    let deepestExisting = this.repoPath;

    for (const seg of segments) {
      current = path.join(current, seg);
      try {
        const st = await fsp.lstat(current);
        if (st.isSymbolicLink()) {
          throw new Error(`Symlinks are not allowed in storage: ${filePath}`);
        }
        deepestExisting = current;
      } catch (err: unknown) {
        if (isNodeError(err) && err.code === 'ENOENT') {
          break;
        }
        throw err;
      }
    }

    const realExisting = await fsp.realpath(deepestExisting);
    if (
      realExisting !== realRepoPath &&
      !realExisting.startsWith(realRepoPath + path.sep)
    ) {
      throw new Error(`Symlink escape detected: ${filePath}`);
    }

    return { normalized, absolute };
  }

  /** Convert a SHA + meta into a Revision object. */
  private shaToRevision(sha: string, meta: CommitMeta): Revision {
    return {
      id: sha,
      message: meta.message,
      authorId: meta.authorId,
      authorName: meta.authorName,
      timestamp: new Date(),
    };
  }

  /** Recursively walk a directory and produce TreeNode[]. */
  private async walkDirectory(
    dir: string,
    relativeTo: string
  ): Promise<TreeNode[]> {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const nodes: TreeNode[] = [];

    for (const entry of entries) {
      // Skip .git internals.
      if (entry.name === '.git') continue;

      const entryRelPath = relativeTo
        ? `${relativeTo}/${entry.name}`
        : entry.name;

      if (entry.isDirectory()) {
        const children = await this.walkDirectory(
          path.join(dir, entry.name),
          entryRelPath
        );
        nodes.push({
          path: entryRelPath,
          name: entry.name,
          type: 'directory',
          children,
        });
      } else if (entry.isFile()) {
        nodes.push({
          path: entryRelPath,
          name: entry.name,
          type: 'file',
        });
      }
    }

    return nodes;
  }

  /** Check whether a commit changed a specific file path relative to its parent. */
  private async commitTouchesPath(
    oid: string,
    filePath: string
  ): Promise<boolean> {
    try {
      // Try to read the blob at the given path in this commit.
      const current = await git
        .readBlob({ fs, dir: this.repoPath, oid, filepath: filePath })
        .catch(() => null);

      // Read the parent's version of the same file.
      const commit = await git.readCommit({ fs, dir: this.repoPath, oid });
      const parents = commit.commit.parent;

      if (parents.length === 0) {
        // Root commit — file is "touched" if it exists in this commit.
        return current !== null;
      }

      const parentBlob = await git
        .readBlob({
          fs,
          dir: this.repoPath,
          oid: parents[0],
          filepath: filePath,
        })
        .catch(() => null);

      // If both are null, file was never here.
      if (current === null && parentBlob === null) return false;

      // If one is null, file was added or deleted.
      if (current === null || parentBlob === null) return true;

      // Compare blob OIDs.
      return current.oid !== parentBlob.oid;
    } catch {
      return false;
    }
  }

  /** Remove empty directories up to (but not including) the repo root. */
  private async pruneEmptyDirs(dir: string): Promise<void> {
    while (dir !== this.repoPath && dir.startsWith(this.repoPath)) {
      try {
        const entries = await fsp.readdir(dir);
        if (entries.length === 0) {
          await fsp.rmdir(dir);
          dir = path.dirname(dir);
        } else {
          break;
        }
      } catch {
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class FileNotFoundError extends Error {
  /** The internal path is stored for server-side logging but not exposed in the message. */
  readonly internalPath: string;
  constructor(filePath: string) {
    super('Page content not found');
    this.name = 'FileNotFoundError';
    this.internalPath = filePath;
  }
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function isNodeError(err: unknown): err is NodeJS.ErrnoException {
  return err instanceof Error && 'code' in err;
}
