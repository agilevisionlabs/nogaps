import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import git, { type ReadCommitResult, type TreeObject } from 'isomorphic-git';
import type { StorageBackend } from './interface';
import type {
  CommitMeta,
  DiffResult,
  PaginationOpts,
  Revision,
  TreeNode,
} from './types';

const execFileAsync = promisify(execFile);

const GIT_LOG_MAX_BUFFER = 10 * 1024 * 1024; // 10 MiB
const GIT_LOG_TIMEOUT_MS = 10_000;
const FALLBACK_ERROR_CODES = new Set([
  'ENOENT',
  'EACCES',
  'EPERM',
  'ENOTDIR',
  'ETIMEDOUT',
  'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
]);

export interface GitBackendOptions {
  repoPath: string;
  /** Optional git binary path (defaults to `'git'`). Primarily for testing fallback behavior. */
  gitBinary?: string;
  /** Optional timeout in milliseconds for native `git log` (defaults to 10_000). */
  gitLogTimeoutMs?: number;
}

export class GitBackend implements StorageBackend {
  private readonly repoPath: string;
  private readonly gitBinary: string;
  private readonly gitLogTimeoutMs: number;
  private nativeGitAvailable: boolean | null = null;
  private loggedFallbackWarning = false;

  constructor(opts: GitBackendOptions) {
    this.repoPath = path.resolve(opts.repoPath);
    this.gitBinary = opts.gitBinary ?? 'git';
    this.gitLogTimeoutMs = opts.gitLogTimeoutMs ?? GIT_LOG_TIMEOUT_MS;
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

  /**
   * List revisions that touched `filePath`, walking the first-parent mainline
   * history from `HEAD`. Merge commits that introduce changes to `filePath`
   * relative to their first parent appear as a single mainline revision; side-
   * branch commits are not expanded. Both the native `git log` fast path and
   * the `isomorphic-git` fallback enforce these identical semantics.
   */
  async listRevisions(
    filePath: string,
    opts?: PaginationOpts
  ): Promise<Revision[]> {
    const normalized = this.validateAndNormalizePath(filePath);
    const offset = Number.isFinite(opts?.offset)
      ? Math.max(0, Math.floor(opts!.offset!))
      : 0;
    const limit =
      opts?.limit !== undefined && Number.isFinite(opts.limit)
        ? Math.floor(opts.limit)
        : undefined;
    if (limit !== undefined && limit <= 0) {
      return [];
    }

    // Avoid spawning a subprocess on empty or uninitialized repositories.
    const headOid = await this.resolveHeadOid();
    if (headOid === null) {
      return [];
    }

    // Directory paths are trees, not file blobs; short-circuit before git log.
    const isCurrentDir = await this.isWorkingTreeDirectory(normalized);
    if (isCurrentDir) {
      return [];
    }

    if (this.nativeGitAvailable !== false) {
      const nativeResult = await this.tryListRevisionsNative(
        normalized,
        offset,
        limit
      );
      if (nativeResult !== null) {
        return nativeResult;
      }
    }

    return this.listRevisionsFallback(headOid, normalized, offset, limit);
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

  /** Resolve HEAD to a commit OID, returning null for empty or uninitialized repos. */
  private async resolveHeadOid(): Promise<string | null> {
    try {
      return await git.resolveRef({ fs, dir: this.repoPath, ref: 'HEAD' });
    } catch {
      return null;
    }
  }

  /** Check whether a normalized path currently exists as a directory in the working tree. */
  private async isWorkingTreeDirectory(normalized: string): Promise<boolean> {
    try {
      const st = await fsp.lstat(path.join(this.repoPath, normalized));
      return st.isDirectory();
    } catch {
      return false;
    }
  }

  /**
   * Execute native `git log` along the first-parent lineage with NUL-delimited
   * fields and `--raw` verification.
   * Returns `null` only when native git is unavailable or exceeds subprocess
   * safety limits (missing/unexecutable binary, timeout, killed, or maxBuffer),
   * permanently disabling native git for this instance and signaling fallback.
   * Genuine git errors (e.g. corrupt repository, dubious ownership, non-zero
   * exit) are rethrown so callers observe hard repository failures.
   */
  private async tryListRevisionsNative(
    normalized: string,
    offset: number,
    limit: number | undefined
  ): Promise<Revision[] | null> {
    const args: string[] = [
      '--literal-pathspecs',
      'log',
      '--first-parent',
      '-m',
      '--raw',
      '--no-renames',
      '-z',
      '--format=%H%x00%an%x00%at%x00%B',
    ];
    if (offset > 0) {
      args.push('--skip', String(offset));
    }
    if (limit !== undefined) {
      args.push('--max-count', String(limit));
    }
    args.push('--', normalized);

    try {
      const { stdout } = await execFileAsync(this.gitBinary, args, {
        cwd: this.repoPath,
        env: buildSanitizedGitEnv(),
        shell: false,
        encoding: 'utf8',
        maxBuffer: GIT_LOG_MAX_BUFFER,
        timeout: this.gitLogTimeoutMs,
      });
      this.nativeGitAvailable = true;
      return parseNativeGitLogOutput(stdout, normalized);
    } catch (err: unknown) {
      if (isExecFileFallbackError(err)) {
        this.nativeGitAvailable = false;
        if (!this.loggedFallbackWarning) {
          this.loggedFallbackWarning = true;
          console.warn(
            `[GitBackend] Native git log unavailable (${describeFallbackReason(err)}); falling back to isomorphic-git for listRevisions`
          );
        }
        return null;
      }
      throw err;
    }
  }

  /**
   * Incremental isomorphic-git first-parent walker with subtree OID short-circuiting.
   * Used when native `git` is unavailable or hits subprocess resource limits.
   */
  private async listRevisionsFallback(
    headOid: string,
    normalized: string,
    offset: number,
    limit: number | undefined
  ): Promise<Revision[]> {
    const cache: Record<string, unknown> = {};
    const pathSegments = normalized.split('/');
    const treeCache = new Map<string, TreeObject | null>();
    const targetCount = limit !== undefined ? offset + limit : undefined;
    const revisions: Revision[] = [];

    let currentCommit: ReadCommitResult | null = await git.readCommit({
      fs,
      dir: this.repoPath,
      oid: headOid,
      cache,
    });

    while (currentCommit !== null) {
      const parents = currentCommit.commit.parent;
      let parentCommit: ReadCommitResult | null = null;
      let touched: boolean;

      if (parents.length === 0) {
        const blobOid = await this.resolveBlobOidInTree(
          currentCommit.commit.tree,
          pathSegments,
          0,
          cache,
          treeCache
        );
        touched = blobOid !== null;
      } else {
        parentCommit = await git.readCommit({
          fs,
          dir: this.repoPath,
          oid: parents[0],
          cache,
        });
        touched = await this.commitTreesDifferAtPath(
          currentCommit.commit.tree,
          parentCommit.commit.tree,
          pathSegments,
          cache,
          treeCache
        );
      }

      if (touched) {
        revisions.push({
          id: currentCommit.oid,
          message: currentCommit.commit.message,
          authorId: '',
          authorName: currentCommit.commit.author.name,
          timestamp: new Date(currentCommit.commit.author.timestamp * 1000),
        });
        if (targetCount !== undefined && revisions.length >= targetCount) {
          break;
        }
      }

      currentCommit = parentCommit;
    }

    return limit !== undefined
      ? revisions.slice(offset, offset + limit)
      : revisions.slice(offset);
  }

  /**
   * Compare two commit root trees at `pathSegments`, short-circuiting whenever
   * an intermediate subtree OID matches between current and parent commits.
   */
  private async commitTreesDifferAtPath(
    currentRootTreeOid: string,
    parentRootTreeOid: string | undefined,
    pathSegments: string[],
    cache: Record<string, unknown>,
    treeCache: Map<string, TreeObject | null>
  ): Promise<boolean> {
    try {
      if (parentRootTreeOid === undefined) {
        const curBlob = await this.resolveBlobOidInTree(
          currentRootTreeOid,
          pathSegments,
          0,
          cache,
          treeCache
        );
        return curBlob !== null;
      }

      let curTreeOid = currentRootTreeOid;
      let parTreeOid = parentRootTreeOid;

      for (let i = 0; i < pathSegments.length; i++) {
        if (curTreeOid === parTreeOid) {
          return false;
        }

        const segment = pathSegments[i];
        const [curEntries, parEntries] = await Promise.all([
          this.readTreeCached(curTreeOid, cache, treeCache),
          this.readTreeCached(parTreeOid, cache, treeCache),
        ]);

        const curMatch = curEntries?.find((item) => item.path === segment);
        const parMatch = parEntries?.find((item) => item.path === segment);

        if (i === pathSegments.length - 1) {
          const curBlob = curMatch?.type === 'blob' ? curMatch.oid : null;
          const parBlob = parMatch?.type === 'blob' ? parMatch.oid : null;
          return curBlob !== parBlob;
        }

        const curNext = curMatch?.type === 'tree' ? curMatch.oid : null;
        const parNext = parMatch?.type === 'tree' ? parMatch.oid : null;

        if (curNext === parNext) {
          return false;
        }
        if (curNext === null) {
          const parBlob = await this.resolveBlobOidInTree(
            parNext!,
            pathSegments,
            i + 1,
            cache,
            treeCache
          );
          return parBlob !== null;
        }
        if (parNext === null) {
          const curBlob = await this.resolveBlobOidInTree(
            curNext,
            pathSegments,
            i + 1,
            cache,
            treeCache
          );
          return curBlob !== null;
        }

        curTreeOid = curNext;
        parTreeOid = parNext;
      }

      return false;
    } catch {
      return false;
    }
  }

  /** Read a git tree object with per-call memoization. */
  private async readTreeCached(
    treeOid: string,
    cache: Record<string, unknown>,
    treeCache: Map<string, TreeObject | null>
  ): Promise<TreeObject | null> {
    let entries = treeCache.get(treeOid);
    if (entries === undefined) {
      try {
        const result = await git.readTree({
          fs,
          dir: this.repoPath,
          oid: treeOid,
          cache,
        });
        entries = result.tree;
      } catch {
        entries = null;
      }
      treeCache.set(treeOid, entries);
    }
    return entries;
  }

  /** Resolve a normalized path's blob OID starting at `startIndex` without inflating blobs. */
  private async resolveBlobOidInTree(
    rootTreeOid: string,
    pathSegments: string[],
    startIndex: number,
    cache: Record<string, unknown>,
    treeCache: Map<string, TreeObject | null>
  ): Promise<string | null> {
    let currentTreeOid = rootTreeOid;
    for (let i = startIndex; i < pathSegments.length; i++) {
      const segment = pathSegments[i];
      const entries = await this.readTreeCached(
        currentTreeOid,
        cache,
        treeCache
      );
      if (!entries) {
        return null;
      }

      const match = entries.find((item) => item.path === segment);
      if (!match) {
        return null;
      }

      if (i === pathSegments.length - 1) {
        return match.type === 'blob' ? match.oid : null;
      }

      if (match.type !== 'tree') {
        return null;
      }

      currentTreeOid = match.oid;
    }

    return null;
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

function isExecFileFallbackError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const code = (err as NodeJS.ErrnoException).code;
  if (typeof code === 'string' && FALLBACK_ERROR_CODES.has(code)) {
    return true;
  }
  return (err as { killed?: boolean }).killed === true;
}

function describeFallbackReason(err: unknown): string {
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    if (typeof code === 'string' && code.length > 0) {
      return code;
    }
    const killed = (err as { killed?: boolean }).killed;
    const signal = (err as { signal?: string | null }).signal;
    if (killed) {
      return signal ? `killed by ${signal}` : 'killed';
    }
  }
  return 'unknown error';
}

/**
 * Build a sanitized environment for native `git` invocations by stripping
 * ambient `GIT_*` overrides (such as `GIT_DIR`, `GIT_WORK_TREE`,
 * `GIT_OBJECT_DIRECTORY`, `GIT_CONFIG_*`) and disabling system/global config.
 */
function buildSanitizedGitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) {
      delete env[key];
    }
  }
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_CONFIG_GLOBAL = os.devNull;
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

const RAW_DIFF_ENTRY_RE = /^\n?:([0-7]{6}) ([0-7]{6}) /;

/**
 * Parse NUL-delimited `git log --raw --no-renames -z --format=%H%x00%an%x00%at%x00%B`
 * output into `Revision[]`, filtering out directory-only pathspec matches.
 */
function parseNativeGitLogOutput(
  stdout: string,
  normalizedPath: string
): Revision[] {
  if (stdout.length === 0) {
    return [];
  }

  const tokens = stdout.split('\0');
  const revisions: Revision[] = [];
  let i = 0;

  while (i < tokens.length) {
    const id = tokens[i];
    if (id === '') {
      i++;
      continue;
    }
    if (i + 3 >= tokens.length) {
      break;
    }

    const authorName = tokens[i + 1];
    const timestampSec = Number(tokens[i + 2]);
    const message = tokens[i + 3];
    let j = i + 4;
    let matchedTargetFile = false;

    while (j + 1 < tokens.length) {
      const meta = tokens[j];
      const match = RAW_DIFF_ENTRY_RE.exec(meta);
      if (!match) {
        break;
      }
      const oldMode = match[1];
      const newMode = match[2];
      const changedPath = tokens[j + 1];
      if (
        changedPath === normalizedPath &&
        (oldMode.startsWith('100') || newMode.startsWith('100'))
      ) {
        matchedTargetFile = true;
      }
      j += 2;
    }

    if (matchedTargetFile) {
      revisions.push({
        id,
        message,
        authorId: '',
        authorName,
        timestamp: new Date(timestampSec * 1000),
      });
    }

    i = j;
  }

  return revisions;
}
