import { createHash, randomBytes } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type BucketLocationConstraint,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { FileNotFoundError } from './git-backend';
import type { StorageBackend } from './interface';
import type {
  CommitMeta,
  DiffResult,
  PaginationOpts,
  Revision,
  TreeNode,
} from './types';

export interface S3BackendOptions {
  prefix: string;
  bucket: string;
  endpoint: string;
  accessKey: string;
  secretKey: string;
  region: string;
  client?: S3Client;
}

interface StoredRevisionMeta {
  id: string;
  message: string;
  authorId: string;
  authorName: string;
  timestamp: string;
}

const REVISION_ID_RE = /^[a-f0-9]+$/;

const MAX_SHARED_S3_CLIENTS = 16;
const GLOBAL_S3_CLIENT_POOL_KEY = '__nogapsSharedS3Clients__' as const;

type GlobalWithS3ClientPool = typeof globalThis & {
  [GLOBAL_S3_CLIENT_POOL_KEY]?: Map<string, S3Client>;
};

const moduleClientPool = new Map<string, S3Client>();

function getSharedS3ClientPool(): Map<string, S3Client> {
  if (process.env.NODE_ENV !== 'production') {
    const g = globalThis as GlobalWithS3ClientPool;
    if (!g[GLOBAL_S3_CLIENT_POOL_KEY]) {
      g[GLOBAL_S3_CLIENT_POOL_KEY] = new Map<string, S3Client>();
    }
    return g[GLOBAL_S3_CLIENT_POOL_KEY];
  }
  return moduleClientPool;
}

function buildS3ClientPoolKey(
  region: string,
  endpoint: string,
  accessKey: string,
  secretKey: string
): string {
  const hasCredentials = Boolean(accessKey && secretKey);
  const normalizedAccessKey = hasCredentials ? accessKey : '';
  const secretHash = hasCredentials
    ? createHash('sha256').update(secretKey).digest('hex')
    : '';
  return JSON.stringify([region, endpoint, normalizedAccessKey, secretHash]);
}

function getSharedS3Client(
  region: string,
  opts: Pick<S3BackendOptions, 'endpoint' | 'accessKey' | 'secretKey'>
): S3Client {
  const endpoint = opts.endpoint || '';
  const pool = getSharedS3ClientPool();
  const key = buildS3ClientPoolKey(
    region,
    endpoint,
    opts.accessKey,
    opts.secretKey
  );

  const existing = pool.get(key);
  if (existing) {
    // Refresh insertion order so eviction removes the least-recently-used client
    pool.delete(key);
    pool.set(key, existing);
    return existing;
  }

  if (pool.size >= MAX_SHARED_S3_CLIENTS) {
    const oldestKey = pool.keys().next().value;
    if (oldestKey !== undefined) {
      const evicted = pool.get(oldestKey);
      pool.delete(oldestKey);
      evicted?.destroy();
    }
  }

  const client = new S3Client({
    region,
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    ...(opts.accessKey && opts.secretKey
      ? {
          credentials: {
            accessKeyId: opts.accessKey,
            secretAccessKey: opts.secretKey,
          },
        }
      : {}),
  });

  pool.set(key, client);
  return client;
}

function clearClientPool(pool: Map<string, S3Client>): void {
  const clients = [...pool.values()];
  pool.clear();
  for (const client of clients) {
    client.destroy();
  }
}

export function destroySharedS3Clients(): void {
  clearClientPool(moduleClientPool);
  const g = globalThis as GlobalWithS3ClientPool;
  if (g[GLOBAL_S3_CLIENT_POOL_KEY]) {
    clearClientPool(g[GLOBAL_S3_CLIENT_POOL_KEY]);
  }
}

export class S3Backend implements StorageBackend {
  private readonly opts: S3BackendOptions;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly region: string;
  private readonly basePrefix: string;

  constructor(opts: S3BackendOptions) {
    this.opts = opts;
    this.bucket = opts.bucket;
    this.region = opts.region || 'us-east-1';
    this.basePrefix = normalizePrefix(opts.prefix);
    this.client = opts.client ?? getSharedS3Client(this.region, opts);
  }

  async initialize(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (err: unknown) {
      if (!isS3NotFound(err)) {
        throw err;
      }
      try {
        await this.client.send(
          new CreateBucketCommand({
            Bucket: this.bucket,
            ...(this.region !== 'us-east-1'
              ? {
                  CreateBucketConfiguration: {
                    LocationConstraint: this.region as BucketLocationConstraint,
                  },
                }
              : {}),
          })
        );
      } catch (createErr: unknown) {
        if (!isBucketAlreadyExists(createErr)) {
          throw createErr;
        }
      }
    }

    const markerKey = this.internalKey('.nogaps/workspace.yaml');
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: markerKey })
      );
    } catch (err: unknown) {
      if (!isS3NotFound(err)) {
        throw err;
      }
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: markerKey,
          Body: Buffer.from('# NoGaps workspace\n', 'utf-8'),
          ContentType: 'text/yaml',
        })
      );
    }
  }

  async readFile(filePath: string): Promise<Buffer> {
    const normalized = validateRelativePath(filePath);
    const key = this.objectKey(normalized);

    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key })
      );
      if (!response.Body) {
        throw new FileNotFoundError(filePath);
      }
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err: unknown) {
      if (err instanceof FileNotFoundError || isS3NotFound(err)) {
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
    const normalized = validateRelativePath(filePath);
    const key = this.objectKey(normalized);
    const timestamp = new Date();
    const revisionId = generateRevisionId(content, timestamp);

    const revMeta: StoredRevisionMeta = {
      id: revisionId,
      message: meta.message,
      authorId: meta.authorId,
      authorName: meta.authorName,
      timestamp: timestamp.toISOString(),
    };

    await Promise.all([
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: content,
        })
      ),
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: this.revisionBlobKey(normalized, revisionId),
          Body: content,
        })
      ),
      this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: this.revisionMetaKey(normalized, revisionId),
          Body: Buffer.from(JSON.stringify(revMeta), 'utf-8'),
          ContentType: 'application/json',
        })
      ),
    ]);

    return {
      id: revisionId,
      message: meta.message,
      authorId: meta.authorId,
      authorName: meta.authorName,
      timestamp,
    };
  }

  async deleteFile(filePath: string, meta: CommitMeta): Promise<Revision> {
    const normalized = validateRelativePath(filePath);
    const key = this.objectKey(normalized);

    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key })
      );
    } catch (err: unknown) {
      if (isS3NotFound(err)) {
        throw new FileNotFoundError(filePath);
      }
      throw err;
    }

    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key })
    );

    const timestamp = new Date();
    const revisionId = generateRevisionId(Buffer.from(normalized), timestamp);
    return {
      id: revisionId,
      message: meta.message,
      authorId: meta.authorId,
      authorName: meta.authorName,
      timestamp,
    };
  }

  async moveFile(
    from: string,
    to: string,
    meta: CommitMeta
  ): Promise<Revision> {
    const normalizedFrom = validateRelativePath(from);
    const normalizedTo = validateRelativePath(to);
    const content = await this.readFile(normalizedFrom);

    const revision = await this.writeFile(normalizedTo, content, meta);

    if (normalizedFrom !== normalizedTo) {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: this.objectKey(normalizedFrom),
        })
      );
    }

    return revision;
  }

  async listTree(prefix?: string): Promise<TreeNode[]> {
    const normalizedSub =
      prefix !== undefined && prefix !== '' ? validateRelativePath(prefix) : '';
    const listPrefix = normalizedSub
      ? `${this.basePrefix}${normalizedSub}/`
      : this.basePrefix;

    const relativeFiles: string[] = [];
    let continuationToken: string | undefined;

    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: listPrefix,
          ContinuationToken: continuationToken,
        })
      );

      for (const obj of response.Contents ?? []) {
        if (!obj.Key || obj.Key.endsWith('/')) continue;
        const workspaceRel = this.basePrefix
          ? obj.Key.startsWith(this.basePrefix)
            ? obj.Key.slice(this.basePrefix.length)
            : obj.Key
          : obj.Key;

        if (!workspaceRel) continue;
        const firstSeg = workspaceRel.split('/')[0]?.toLowerCase();
        if (firstSeg === '.nogaps' || firstSeg === '.git') continue;

        relativeFiles.push(workspaceRel);
      }

      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return buildTree(relativeFiles, normalizedSub);
  }

  async listRevisions(
    filePath: string,
    opts?: PaginationOpts
  ): Promise<Revision[]> {
    const normalized = validateRelativePath(filePath);
    const revPrefix = this.revisionPrefix(normalized);

    const metaKeys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: revPrefix,
          ContinuationToken: continuationToken,
        })
      );

      for (const obj of response.Contents ?? []) {
        if (obj.Key && obj.Key.endsWith('.meta.json')) {
          metaKeys.push(obj.Key);
        }
      }

      continuationToken = response.IsTruncated
        ? response.NextContinuationToken
        : undefined;
    } while (continuationToken);

    // Keys start with zero-padded hex timestamp so descending order is newest-first
    metaKeys.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));

    const offset = opts?.offset ?? 0;
    const limit = opts?.limit ?? metaKeys.length;
    const targetKeys = metaKeys.slice(offset, offset + limit);

    const revisions = await Promise.all(
      targetKeys.map(async (key): Promise<Revision | null> => {
        try {
          const res = await this.client.send(
            new GetObjectCommand({ Bucket: this.bucket, Key: key })
          );
          if (!res.Body) return null;
          const raw = await res.Body.transformToString('utf-8');
          const parsed = JSON.parse(raw) as StoredRevisionMeta;
          return {
            id: parsed.id,
            message: parsed.message,
            authorId: parsed.authorId,
            authorName: parsed.authorName,
            timestamp: new Date(parsed.timestamp),
          };
        } catch (err: unknown) {
          if (isS3NotFound(err)) return null;
          throw err;
        }
      })
    );

    return revisions
      .filter((r): r is Revision => r !== null)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
  }

  async readFileAtRevision(
    filePath: string,
    revisionId: string
  ): Promise<Buffer> {
    const normalized = validateRelativePath(filePath);
    if (!REVISION_ID_RE.test(revisionId)) {
      throw new FileNotFoundError(`${filePath} at revision ${revisionId}`);
    }

    const key = this.revisionBlobKey(normalized, revisionId);
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key })
      );
      if (!response.Body) {
        throw new FileNotFoundError(`${filePath} at revision ${revisionId}`);
      }
      const bytes = await response.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err: unknown) {
      if (err instanceof FileNotFoundError || isS3NotFound(err)) {
        throw new FileNotFoundError(`${filePath} at revision ${revisionId}`);
      }
      throw err;
    }
  }

  async diff(
    filePath: string,
    fromRev: string,
    toRev: string
  ): Promise<DiffResult> {
    const normalized = validateRelativePath(filePath);
    const oldContent = await this.readFileAtRevision(normalized, fromRev)
      .then((b) => b.toString('utf-8'))
      .catch(() => '');

    const newContent = await this.readFileAtRevision(normalized, toRev)
      .then((b) => b.toString('utf-8'))
      .catch(() => '');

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

  async getFileUrl(filePath: string): Promise<string> {
    const normalized = validateRelativePath(filePath);
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.objectKey(normalized),
      }),
      { expiresIn: 3600 }
    );
  }

  async fileExists(filePath: string): Promise<boolean> {
    const normalized = validateRelativePath(filePath);
    try {
      await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: this.objectKey(normalized),
        })
      );
      return true;
    } catch (err: unknown) {
      if (isS3NotFound(err)) {
        return false;
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private objectKey(normalizedPath: string): string {
    return `${this.basePrefix}${normalizedPath}`;
  }

  private internalKey(internalPath: string): string {
    return `${this.basePrefix}${internalPath}`;
  }

  private revisionPrefix(normalizedPath: string): string {
    const encoded = Buffer.from(normalizedPath, 'utf8').toString('base64url');
    return `${this.basePrefix}.nogaps/revisions/${encoded}/`;
  }

  private revisionBlobKey(normalizedPath: string, revisionId: string): string {
    return `${this.revisionPrefix(normalizedPath)}${revisionId}.blob`;
  }

  private revisionMetaKey(normalizedPath: string, revisionId: string): string {
    return `${this.revisionPrefix(normalizedPath)}${revisionId}.meta.json`;
  }
}

function normalizePrefix(prefix: string): string {
  const trimmed = prefix.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  if (trimmed.includes('\0')) {
    throw new Error('Invalid S3 prefix: null byte');
  }
  const segments = trimmed.split(/[/\\]+/);
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`Invalid S3 prefix: ${prefix}`);
  }
  if (
    segments.some(
      (seg) => seg.toLowerCase() === '.git' || seg.toLowerCase() === '.nogaps'
    )
  ) {
    throw new Error(`Forbidden S3 prefix segment: ${prefix}`);
  }
  return `${segments.join('/')}/`;
}

function validateRelativePath(filePath: string): string {
  if (typeof filePath !== 'string' || filePath.includes('\0')) {
    throw new Error(`Invalid storage path: ${String(filePath)}`);
  }
  if (
    filePath.trim() === '' ||
    filePath.startsWith('/') ||
    filePath.startsWith('\\')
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

function generateRevisionId(content: Buffer, timestamp: Date): string {
  const tsHex = timestamp.getTime().toString(16).padStart(12, '0');
  const hashHex = createHash('sha256')
    .update(content)
    .digest('hex')
    .slice(0, 16);
  const randHex = randomBytes(4).toString('hex');
  return `${tsHex}${hashHex}${randHex}`;
}

function buildTree(workspaceRelFiles: string[], subPrefix: string): TreeNode[] {
  interface DirBuilder {
    files: TreeNode[];
    dirs: Map<string, DirBuilder>;
  }

  const root: DirBuilder = { files: [], dirs: new Map() };
  const prefixParts = subPrefix ? subPrefix.split('/') : [];

  for (const fullRel of workspaceRelFiles) {
    const parts = fullRel.split('/');
    const relParts =
      prefixParts.length > 0 &&
      parts.slice(0, prefixParts.length).join('/') === subPrefix
        ? parts.slice(prefixParts.length)
        : parts;

    if (relParts.length === 0) continue;

    let current = root;
    for (let i = 0; i < relParts.length - 1; i++) {
      const seg = relParts[i]!;
      let child = current.dirs.get(seg);
      if (!child) {
        child = { files: [], dirs: new Map() };
        current.dirs.set(seg, child);
      }
      current = child;
    }

    const fileName = relParts[relParts.length - 1]!;
    current.files.push({
      path: fullRel,
      name: fileName,
      type: 'file',
    });
  }

  function toNodes(builder: DirBuilder, currentPath: string): TreeNode[] {
    const nodes: TreeNode[] = [];
    for (const dirName of [...builder.dirs.keys()].sort()) {
      const childPath = currentPath ? `${currentPath}/${dirName}` : dirName;
      const childBuilder = builder.dirs.get(dirName)!;
      nodes.push({
        path: childPath,
        name: dirName,
        type: 'directory',
        children: toNodes(childBuilder, childPath),
      });
    }
    for (const fileNode of [...builder.files].sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      nodes.push(fileNode);
    }
    return nodes;
  }

  return toNodes(root, subPrefix);
}

function isS3NotFound(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    e.name === 'NoSuchKey' ||
    e.name === 'NotFound' ||
    e.name === 'NoSuchBucket' ||
    e.Code === 'NoSuchKey' ||
    e.Code === 'NoSuchBucket' ||
    e.$metadata?.httpStatusCode === 404
  );
}

function isBucketAlreadyExists(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; Code?: string };
  return (
    e.name === 'BucketAlreadyOwnedByYou' ||
    e.name === 'BucketAlreadyExists' ||
    e.Code === 'BucketAlreadyOwnedByYou' ||
    e.Code === 'BucketAlreadyExists'
  );
}
