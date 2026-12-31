import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import git from 'isomorphic-git';
import http from 'isomorphic-git/http/node';
import { isValidGitBranchName } from './client';

export interface PushParams {
  /** Absolute path to the workspace's local git repo. */
  repoPath: string;
  remoteUrl: string;
  branch: string;
  /** GitHub PAT. Sent as the username; password is empty per GitHub's HTTPS auth convention. */
  token: string;
}

export interface PushOutcome {
  pushedSha: string;
  /** Sha that was at the remote ref before the push, if any. */
  previousRemoteSha: string | null;
  /** True if the local branch had no new commits to push. */
  upToDate: boolean;
}

export class GithubPushError extends Error {
  readonly code:
    | 'EMPTY_LOCAL_REPO'
    | 'NO_LOCAL_BRANCH'
    | 'NOT_FAST_FORWARD'
    | 'AUTH_FAILED'
    | 'NETWORK'
    | 'UNKNOWN';
  constructor(code: GithubPushError['code'], message: string) {
    super(message);
    this.name = 'GithubPushError';
    this.code = code;
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Push a workspace's local git repo to a remote GitHub repo.
 *
 * - Refuses non-fast-forward pushes (no force-push).
 * - Pushes the configured branch ref. Local branch must exist with at least one commit.
 */
export async function pushWorkspaceToGithub(
  params: PushParams
): Promise<PushOutcome> {
  const { repoPath, remoteUrl, branch, token } = params;

  if (!isValidGitBranchName(branch)) {
    throw new GithubPushError(
      'NO_LOCAL_BRANCH',
      `Invalid git branch name '${branch}'.`
    );
  }

  if (!(await pathExists(path.join(repoPath, '.git')))) {
    throw new GithubPushError(
      'EMPTY_LOCAL_REPO',
      'Workspace has no local git repo to push.'
    );
  }

  let localOid: string;
  try {
    localOid = await git.resolveRef({ fs, dir: repoPath, ref: branch });
  } catch {
    throw new GithubPushError(
      'NO_LOCAL_BRANCH',
      `Local branch '${branch}' does not exist in the workspace repo.`
    );
  }

  // Find current remote head (if branch exists on the remote).
  let previousRemoteSha: string | null = null;
  try {
    const info = await git.getRemoteInfo({
      http,
      url: remoteUrl,
      forPush: true,
      onAuth: () => ({ username: token }),
    });
    const refs = info.refs?.heads;
    if (refs && typeof refs === 'object') {
      previousRemoteSha = (refs as Record<string, string>)[branch] ?? null;
    }
  } catch (err) {
    throw mapTransportError(err);
  }

  // Already up to date — skip the push round-trip.
  if (previousRemoteSha && previousRemoteSha === localOid) {
    return { pushedSha: localOid, previousRemoteSha, upToDate: true };
  }

  try {
    const result = await git.push({
      fs,
      http,
      dir: repoPath,
      url: remoteUrl,
      ref: branch,
      remoteRef: branch,
      force: false,
      onAuth: () => ({ username: token }),
    });

    if (!result.ok) {
      const refStatus = result.refs?.[`refs/heads/${branch}`];
      const reason = refStatus?.error ?? result.error ?? 'unknown error';
      if (/non-fast-forward|stale info|fetch first/i.test(reason)) {
        throw new GithubPushError(
          'NOT_FAST_FORWARD',
          `Remote has commits not in the workspace history. Refusing to overwrite. (${reason})`
        );
      }
      throw new GithubPushError(
        'UNKNOWN',
        `GitHub rejected the push: ${reason}`
      );
    }
  } catch (err) {
    if (err instanceof GithubPushError) throw err;
    throw mapTransportError(err);
  }

  return { pushedSha: localOid, previousRemoteSha, upToDate: false };
}

function mapTransportError(err: unknown): GithubPushError {
  const message = err instanceof Error ? err.message : String(err);
  if (/401|403|authentication|unauthor/i.test(message)) {
    return new GithubPushError(
      'AUTH_FAILED',
      `Authentication to GitHub failed: ${message}`
    );
  }
  if (
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(message)
  ) {
    return new GithubPushError('NETWORK', `Could not reach GitHub: ${message}`);
  }
  return new GithubPushError('UNKNOWN', message);
}
