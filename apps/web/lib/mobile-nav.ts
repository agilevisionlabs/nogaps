export const MOBILE_NAV_DRAWER_ID = 'mobile-workspace-nav';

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
