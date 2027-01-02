export const MOBILE_NAV_DRAWER_ID = 'mobile-workspace-nav';
export const DESKTOP_NAV_MEDIA_QUERY = '(min-width: 768px)';

const RESERVED_WORKSPACE_SEGMENTS = new Set(['search', 'settings']);

/**
 * Returns true for document routes (`/[workspaceSlug]/[spaceSlug]/[...pagePath]`)
 * that render their own 44px `TopBar` / `DocumentSkeleton` mobile header, so
 * `WorkspaceShell` can deterministically omit its fallback mobile header from
 * the initial server render with zero post-mount vertical shift.
 */
export function hasDocumentMobileHeader(
  pathname: string | null | undefined,
  workspaceSlug: string
): boolean {
  if (!pathname || !workspaceSlug) return false;
  const cleanPath = pathname.split(/[?#]/, 1)[0] ?? '';
  const segments = cleanPath.split('/').filter(Boolean);
  if (segments.length < 3) return false;

  let firstSegment = segments[0]!;
  try {
    firstSegment = decodeURIComponent(firstSegment);
  } catch {
    // Keep raw segment if malformed
  }
  if (firstSegment !== workspaceSlug) return false;

  const secondSegment = segments[1]!;
  return !RESERVED_WORKSPACE_SEGMENTS.has(secondSegment);
}

export interface MediaQueryListLike {
  matches: boolean;
  addEventListener: (
    type: 'change',
    listener: (event: { matches: boolean }) => void
  ) => void;
  removeEventListener: (
    type: 'change',
    listener: (event: { matches: boolean }) => void
  ) => void;
}

type BoolListener = (value: boolean) => void;

let mobileNavOpen = false;
let mobileNavTrigger: HTMLElement | null = null;
const mobileNavListeners = new Set<BoolListener>();

function notifyMobileNav() {
  for (const listener of mobileNavListeners) {
    listener(mobileNavOpen);
  }
}

export function openMobileNav(trigger?: HTMLElement | null): void {
  if (trigger) {
    mobileNavTrigger = trigger;
  } else if (
    typeof document !== 'undefined' &&
    document.activeElement instanceof HTMLElement
  ) {
    mobileNavTrigger = document.activeElement;
  }
  if (mobileNavOpen) return;
  mobileNavOpen = true;
  notifyMobileNav();
}

export function closeMobileNav(): void {
  if (!mobileNavOpen) return;
  mobileNavOpen = false;
  notifyMobileNav();
}

export function consumeMobileNavTrigger(): HTMLElement | null {
  const trigger = mobileNavTrigger;
  mobileNavTrigger = null;
  return trigger;
}

export function subscribeMobileNav(listener: BoolListener): () => void {
  mobileNavListeners.add(listener);
  listener(mobileNavOpen);
  return () => {
    mobileNavListeners.delete(listener);
  };
}

/**
 * Closes the mobile navigation drawer whenever the viewport matches the desktop
 * breakpoint (`>= 768px`) so the modal Radix Dialog never leaves the desktop UI
 * scroll-locked or inert behind `md:hidden`.
 */
export function bindMobileNavDesktopClose(
  onAutoClose?: () => void,
  matchMediaFn?: (query: string) => MediaQueryListLike
): () => void {
  const resolveMatchMedia =
    matchMediaFn ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? (query: string) => window.matchMedia(query)
      : null);

  if (!resolveMatchMedia) {
    return () => {};
  }

  const mql = resolveMatchMedia(DESKTOP_NAV_MEDIA_QUERY);

  const closeIfDesktop = (matches: boolean) => {
    if (matches && mobileNavOpen) {
      onAutoClose?.();
      closeMobileNav();
    }
  };

  closeIfDesktop(mql.matches);

  const handleChange = (event: { matches: boolean }) => {
    closeIfDesktop(event.matches);
  };

  mql.addEventListener('change', handleChange);
  const unsubNav = subscribeMobileNav((open) => {
    if (open && mql.matches) {
      onAutoClose?.();
      closeMobileNav();
    }
  });

  return () => {
    mql.removeEventListener('change', handleChange);
    unsubNav();
  };
}
