import path from 'node:path';
import { TRPCError } from '@trpc/server';
import { createStorageBackend, type StorageBackend } from '@nogaps/storage';

import { getEnv } from '@/lib/env';

type WorkspaceStorageConfig = {
  slug?: string | null;
  storageBackend: string;
  gitRepoPath: string | null;
  s3Prefix: string | null;
};

const LEGACY_GIT_REPOS_ROOTS = [
  './data/repos',
  'data/repos',
  '/app/data/repos',
];

function getConfiguredGitReposPath(): string {
  const explicitReposPath = process.env.GIT_REPOS_PATH?.trim();
  if (explicitReposPath) {
    return explicitReposPath;
  }

  const legacyDataDir = process.env.GIT_DATA_DIR?.trim();
  if (legacyDataDir) {
    return path.join(legacyDataDir, 'repos');
  }

  return getEnv().GIT_REPOS_PATH;
}

export function buildWorkspaceGitRepoPath(workspaceSlug: string): string {
  return path.join(getConfiguredGitReposPath(), workspaceSlug);
}

export function resolveWorkspaceGitRepoPath(gitRepoPath: string): string {
  if (!gitRepoPath || gitRepoPath.includes('\0')) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Invalid workspace git repository path',
    });
  }

  const configuredRoot = path.resolve(getConfiguredGitReposPath());
  const resolvedStoredPath = path.resolve(gitRepoPath);

  if (
    resolvedStoredPath === configuredRoot ||
    resolvedStoredPath.startsWith(`${configuredRoot}${path.sep}`)
  ) {
    return resolvedStoredPath;
  }

  for (const legacyRoot of new Set(
    LEGACY_GIT_REPOS_ROOTS.map((root) => path.resolve(root))
  )) {
    if (
      resolvedStoredPath === legacyRoot ||
      resolvedStoredPath.startsWith(`${legacyRoot}${path.sep}`)
    ) {
      const relativePath = path.relative(legacyRoot, resolvedStoredPath);
      return relativePath
        ? path.join(configuredRoot, relativePath)
        : configuredRoot;
    }
  }

  throw new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: 'Workspace git repository path is outside allowed storage root',
  });
}

export function createWorkspaceStorageBackend(
  workspace: WorkspaceStorageConfig
): StorageBackend {
  if (workspace.storageBackend === 'git') {
    const repoPath = workspace.gitRepoPath?.trim()
      ? resolveWorkspaceGitRepoPath(workspace.gitRepoPath)
      : workspace.slug?.trim()
        ? buildWorkspaceGitRepoPath(workspace.slug)
        : null;

    if (!repoPath) {
      throw new TRPCError({
        code: 'INTERNAL_SERVER_ERROR',
        message:
          'Workspace is configured for git but has no gitRepoPath or slug',
      });
    }

    return createStorageBackend({
      type: 'git',
      repoPath,
    });
  }

  if (!workspace.s3Prefix) {
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Workspace is configured for s3 but has no s3Prefix',
    });
  }

  const env = getEnv();
  return createStorageBackend({
    type: 's3',
    prefix: workspace.s3Prefix,
    bucket: env.S3_BUCKET,
    endpoint: env.S3_ENDPOINT ?? '',
    accessKey: env.S3_ACCESS_KEY ?? '',
    secretKey: env.S3_SECRET_KEY ?? '',
    region: env.S3_REGION,
  });
}
