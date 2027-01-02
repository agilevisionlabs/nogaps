/**
 * Safe relative-path helpers for post-invite redirects and account switching.
 */

function isSafeRelativePath(path: string): boolean {
  if (!path || /[\r\n\0]/.test(path)) {
    return false;
  }
  if (
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.startsWith('/\\')
  ) {
    return false;
  }
  return true;
}

/**
 * Builds the post-acceptance destination path for a workspace or page-scoped
 * invitation, safely falling back to the workspace root when no valid relative
 * target page path is available.
 */
export function buildInviteDestination(
  workspaceSlug: string,
  targetPagePath?: string | null
): string {
  const safeWorkspacePath = `/${encodeURIComponent(workspaceSlug)}`;
  if (!targetPagePath) {
    return safeWorkspacePath;
  }

  if (/[\r\n\0]/.test(targetPagePath)) {
    return safeWorkspacePath;
  }

  const trimmed = targetPagePath.trim();
  if (
    !trimmed ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    trimmed.includes('://')
  ) {
    return safeWorkspacePath;
  }

  const segments = trimmed.split('/').filter(Boolean);
  if (
    segments.length === 0 ||
    segments.some((segment) => segment === '.' || segment === '..')
  ) {
    return safeWorkspacePath;
  }

  const encodedPagePath = segments.map((s) => encodeURIComponent(s)).join('/');
  const destination = `${safeWorkspacePath}/${encodedPagePath}`;
  return isSafeRelativePath(destination) ? destination : safeWorkspacePath;
}

/**
 * Builds a validated same-origin `/login?callbackUrl=/invite/<token>` URL for
 * `next-auth/react`'s `signOut({ callbackUrl })` so account switching returns
 * the user to the same invitation without enabling open redirects.
 */
export function buildSwitchAccountCallbackUrl(
  token: string | undefined
): string {
  if (!token) {
    return '/login';
  }

  const cleanedToken = token.trim();
  if (!cleanedToken || /[\r\n\0]/.test(cleanedToken)) {
    return '/login';
  }

  const invitePath = `/invite/${encodeURIComponent(cleanedToken)}`;
  if (!isSafeRelativePath(invitePath)) {
    return '/login';
  }

  return `/login?callbackUrl=${encodeURIComponent(invitePath)}`;
}
