export const MOBILE_NAV_DRAWER_ID = 'mobile-workspace-nav';
export const DESKTOP_NAV_MEDIA_QUERY = '(min-width: 768px)';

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

let customMobileHeaderCount = 0;
const customMobileHeaderListeners = new Set<BoolListener>();

function notifyMobileNav() {
  for (const listener of mobileNavListeners) {
    listener(mobileNavOpen);
  }
}

function notifyCustomMobileHeader() {
  const active = customMobileHeaderCount > 0;
  for (const listener of customMobileHeaderListeners) {
    listener(active);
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

export function registerCustomMobileHeader(): () => void {
  customMobileHeaderCount += 1;
  if (customMobileHeaderCount === 1) {
    notifyCustomMobileHeader();
  }
  let unregistered = false;
  return () => {
    if (unregistered) return;
    unregistered = true;
    customMobileHeaderCount = Math.max(0, customMobileHeaderCount - 1);
    if (customMobileHeaderCount === 0) {
      notifyCustomMobileHeader();
    }
  };
}

export function subscribeCustomMobileHeader(
  listener: BoolListener
): () => void {
  customMobileHeaderListeners.add(listener);
  listener(customMobileHeaderCount > 0);
  return () => {
    customMobileHeaderListeners.delete(listener);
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
