// Minimal GitHub REST client. Avoids pulling in @octokit/rest just to call
// two endpoints — keeps the bundle small and the surface area auditable.

const API_BASE = 'https://api.github.com';
const REQUIRED_SCOPE = 'repo';

const GITHUB_OWNER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/;
const GITHUB_REPO_RE = /^[a-zA-Z0-9._-]+$/;
const FORBIDDEN_BRANCH_CHARS_RE = /[~^:?*[\\\s]/;

function isValidGithubOwner(owner: string): boolean {
  return GITHUB_OWNER_RE.test(owner);
}

function isValidGithubRepo(name: string): boolean {
  return name !== '.' && name !== '..' && GITHUB_REPO_RE.test(name);
}

export function isValidGitBranchName(branch: string): boolean {
  if (
    typeof branch !== 'string' ||
    branch.length === 0 ||
    branch.length > 100
  ) {
    return false;
  }
  if (branch === '@') {
    return false;
  }
  if (
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.startsWith('.') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.endsWith('.lock')
  ) {
    return false;
  }
  if (branch.includes('..') || branch.includes('//') || branch.includes('@{')) {
    return false;
  }
  for (let i = 0; i < branch.length; i++) {
    const code = branch.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) {
      return false;
    }
  }
  if (FORBIDDEN_BRANCH_CHARS_RE.test(branch)) {
    return false;
  }
  for (const segment of branch.split('/')) {
    if (
      segment.length === 0 ||
      segment.startsWith('.') ||
      segment.endsWith('.lock')
    ) {
      return false;
    }
  }
  return true;
}

export interface GithubUser {
  login: string;
  scopes: string[];
  /** True for fine-grained PATs, where scope strings aren't returned. */
  fineGrained: boolean;
}

export interface GithubRepo {
  owner: string;
  name: string;
  defaultBranch: string;
  empty: boolean;
  permissions: {
    push: boolean;
    admin: boolean;
  };
}

export class GithubApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'GithubApiError';
    this.status = status;
  }
}

function authHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'Nogaps-GithubSync/1.0',
  };
}

async function gh<T>(
  token: string,
  path: string
): Promise<{ data: T; headers: Headers }> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: authHeaders(token),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new GithubApiError(
      res.status,
      `GitHub API ${path} failed (${res.status}): ${body.slice(0, 200)}`
    );
  }
  const data = (await res.json()) as T;
  return { data, headers: res.headers };
}

export async function validateToken(token: string): Promise<GithubUser> {
  const { data, headers } = await gh<{ login: string }>(token, '/user');
  // Classic PATs return X-OAuth-Scopes: "repo, read:org, ...".
  // Fine-grained PATs don't include this header.
  const scopesHeader = headers.get('x-oauth-scopes');
  const scopes = scopesHeader
    ? scopesHeader
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const fineGrained = scopesHeader === null;

  if (!fineGrained && !scopes.includes(REQUIRED_SCOPE)) {
    throw new GithubApiError(
      403,
      `Token is missing the required '${REQUIRED_SCOPE}' scope.`
    );
  }

  return { login: data.login, scopes, fineGrained };
}

export interface ParsedRepo {
  owner: string;
  name: string;
  /** Canonical https form, no .git suffix, no trailing slash. */
  url: string;
}

/** Accepts https URLs and `owner/repo` shorthand. */
export function parseRepoUrl(input: string): ParsedRepo {
  const trimmed = input
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');

  // Bare owner/repo form.
  if (!trimmed.includes('://')) {
    const bareMatch = trimmed.match(/^([^/]+)\/([^/]+)$/);
    if (bareMatch) {
      const [, owner, name] = bareMatch;
      if (!isValidGithubOwner(owner) || !isValidGithubRepo(name)) {
        throw new Error('Invalid GitHub repository owner or name.');
      }
      return { owner, name, url: `https://github.com/${owner}/${name}` };
    }
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(
      'Invalid repository URL. Use https://github.com/owner/repo or owner/repo.'
    );
  }
  if (url.protocol !== 'https:') {
    throw new Error('Repository URL must use https.');
  }
  if (url.username || url.password) {
    throw new Error('Repository URL must not contain credentials.');
  }
  if (url.hostname.toLowerCase() !== 'github.com' || url.port) {
    throw new Error('Only github.com repositories are supported.');
  }
  if (url.search || url.hash) {
    throw new Error(
      'Repository URL must not contain query parameters or fragments.'
    );
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2) {
    throw new Error('Repository URL must include owner and repo.');
  }
  const [owner, name] = parts;
  if (!isValidGithubOwner(owner) || !isValidGithubRepo(name)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }
  return {
    owner,
    name,
    url: `https://github.com/${owner}/${name}`,
  };
}

export async function getRepo(
  token: string,
  owner: string,
  name: string
): Promise<GithubRepo> {
  if (!isValidGithubOwner(owner) || !isValidGithubRepo(name)) {
    throw new Error('Invalid GitHub repository owner or name.');
  }

  const encodedOwner = encodeURIComponent(owner);
  const encodedName = encodeURIComponent(name);

  const { data } = await gh<{
    default_branch: string;
    size: number;
    permissions?: { push?: boolean; admin?: boolean };
  }>(token, `/repos/${encodedOwner}/${encodedName}`);

  if (!data.permissions?.push) {
    throw new GithubApiError(
      403,
      'Token does not have push access to this repo.'
    );
  }

  return {
    owner,
    name,
    defaultBranch: data.default_branch,
    empty: data.size === 0,
    permissions: {
      push: !!data.permissions.push,
      admin: !!data.permissions.admin,
    },
  };
}
