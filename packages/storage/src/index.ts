// Types
export type {
  CommitMeta,
  DiffHunk,
  DiffResult,
  PaginationOpts,
  Revision,
  TreeNode,
} from './types';

// Interface
export type { StorageBackend } from './interface';

// Implementations
export { GitBackend, FileNotFoundError } from './git-backend';
export type { GitBackendOptions } from './git-backend';

export { S3Backend, destroySharedS3Clients } from './s3-backend';
export type { S3BackendOptions } from './s3-backend';

// Factory
export { createStorageBackend } from './factory';
export type { StorageBackendConfig } from './factory';
