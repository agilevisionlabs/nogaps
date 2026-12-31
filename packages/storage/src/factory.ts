import type { StorageBackend } from './interface';
import { GitBackend } from './git-backend';
import { S3Backend } from './s3-backend';

export type StorageBackendConfig =
  | { type: 'git'; repoPath: string }
  | {
      type: 's3';
      prefix: string;
      bucket: string;
      endpoint: string;
      accessKey: string;
      secretKey: string;
      region: string;
    };

export function createStorageBackend(
  config: StorageBackendConfig
): StorageBackend {
  switch (config.type) {
    case 'git':
      return new GitBackend({ repoPath: config.repoPath });
    case 's3':
      return new S3Backend({
        prefix: config.prefix,
        bucket: config.bucket,
        endpoint: config.endpoint,
        accessKey: config.accessKey,
        secretKey: config.secretKey,
        region: config.region,
      });
    default: {
      const exhaustive: never = config;
      throw new Error(
        `Unknown storage backend type: ${(exhaustive as { type: string }).type}`
      );
    }
  }
}
