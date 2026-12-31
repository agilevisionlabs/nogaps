import type {
  CommitMeta,
  DiffResult,
  PaginationOpts,
  Revision,
  TreeNode,
} from './types';

export interface StorageBackend {
  /** Read a file from the current HEAD / latest version. */
  readFile(path: string): Promise<Buffer>;

  /** Write (create or overwrite) a file and commit the change. */
  writeFile(path: string, content: Buffer, meta: CommitMeta): Promise<Revision>;

  /** Delete a file and commit the change. */
  deleteFile(path: string, meta: CommitMeta): Promise<Revision>;

  /** Move / rename a file and commit the change. */
  moveFile(from: string, to: string, meta: CommitMeta): Promise<Revision>;

  /** List the file tree, optionally scoped to a prefix (directory). */
  listTree(prefix?: string): Promise<TreeNode[]>;

  /** List revisions (commits) that touched the given path. */
  listRevisions(path: string, opts?: PaginationOpts): Promise<Revision[]>;

  /** Read a file's content at a specific revision. */
  readFileAtRevision(path: string, revisionId: string): Promise<Buffer>;

  /** Return the content of a file at two revisions for diffing. */
  diff(path: string, fromRev: string, toRev: string): Promise<DiffResult>;

  /** Return a URL that can be used to access the file (e.g. presigned URL or API path). */
  getFileUrl(path: string): Promise<string>;

  /** Check whether a file exists at the current HEAD. */
  fileExists(path: string): Promise<boolean>;

  /** Perform any one-time setup (create repo, bucket, etc.). */
  initialize(): Promise<void>;
}
