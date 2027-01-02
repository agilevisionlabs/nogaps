export const SIDEBAR_COLLAPSED_COOKIE_NAME = 'nogaps_sidebar_collapsed';
export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'nogaps:sidebar-collapsed';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/**
 * Parses the server or client cookie value for desktop sidebar collapsed state.
 */
export function parseSidebarCollapsedCookie(
  value: string | undefined | null
): boolean {
  return value === '1' || value === 'true';
}

/**
 * Builds the `document.cookie` assignment string for the collapsed preference.
 */
export function serializeSidebarCollapsedCookie(
  collapsed: boolean,
  options?: { secure?: boolean }
): string {
  const base = `${SIDEBAR_COLLAPSED_COOKIE_NAME}=${collapsed ? '1' : '0'}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
  return options?.secure ? `${base}; Secure` : base;
}

/**
 * Checks whether `document.cookie` already contains the sidebar collapsed cookie.
 */
export function hasSidebarCollapsedCookie(cookieHeader: string): boolean {
  if (!cookieHeader) return false;
  return cookieHeader
    .split(';')
    .some((part) =>
      part.trim().startsWith(`${SIDEBAR_COLLAPSED_COOKIE_NAME}=`)
    );
}

/**
 * Reads the legacy/fallback `localStorage` preference if available.
 */
export function readSidebarCollapsedStorage(): boolean | null {
  try {
    const saved = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // Ignore storage access errors
  }
  return null;
}

/**
 * Persists the desktop sidebar collapsed preference to both cookie (for SSR)
 * and `localStorage` (for offline/static fallback parity).
 */
export function writeSidebarCollapsedPreference(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed));
  } catch {
    // Ignore storage access errors
  }
  try {
    if (typeof document !== 'undefined') {
      const secure =
        typeof window !== 'undefined' && window.location.protocol === 'https:';
      document.cookie = serializeSidebarCollapsedCookie(collapsed, { secure });
    }
  } catch {
    // Ignore cookie write errors
  }
}
