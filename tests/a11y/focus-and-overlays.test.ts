import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  MOBILE_NAV_DRAWER_ID,
  DESKTOP_NAV_MEDIA_QUERY,
  openMobileNav,
  closeMobileNav,
  consumeMobileNavTrigger,
  subscribeMobileNav,
  bindMobileNavDesktopClose,
  type MediaQueryListLike,
} from '../../apps/web/lib/mobile-nav';
import {
  ConfirmAction,
  handleConfirmActionCancel,
  handleConfirmActionKeyDown,
  runConfirmAction,
} from '../../apps/web/components/ui/confirm-action';
import {
  OPEN_OVERLAY_SELECTOR,
  ToastCard,
  ToastProvider,
  handleToastKeyDown,
  hasOpenOverlay,
} from '../../apps/web/components/ui/toast';
import {
  clearToasts,
  toast as toastStore,
} from '../../apps/web/lib/toast-store';

const webRequire = createRequire(
  path.resolve(__dirname, '../../apps/web/package.json')
);
const { createElement } = webRequire('react') as {
  createElement: (
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ) => unknown;
};
const { renderToStaticMarkup } = webRequire('react-dom/server') as {
  renderToStaticMarkup: (element: unknown) => string;
};

function createMockMediaQueryList(initialMatches: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const mql: MediaQueryListLike & {
    dispatchChange: (matches: boolean) => void;
    listenerCount: () => number;
  } = {
    matches: initialMatches,
    addEventListener(_type, listener) {
      listeners.add(listener);
    },
    removeEventListener(_type, listener) {
      listeners.delete(listener);
    },
    dispatchChange(matches: boolean) {
      mql.matches = matches;
      for (const listener of [...listeners]) {
        listener({ matches });
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
  return mql;
}

describe('Mobile navigation state, trigger tracking, and desktop auto-close', () => {
  it('syncs open/close state and consumes trigger element once', () => {
    assert.equal(typeof MOBILE_NAV_DRAWER_ID, 'string');
    assert.ok(MOBILE_NAV_DRAWER_ID.length > 0);

    const states: boolean[] = [];
    const unsubscribe = subscribeMobileNav((open) => states.push(open));
    try {
      const fakeTrigger = { isConnected: true } as unknown as HTMLElement;
      openMobileNav(fakeTrigger);
      assert.equal(states.at(-1), true);
      assert.equal(consumeMobileNavTrigger(), fakeTrigger);
      assert.equal(consumeMobileNavTrigger(), null);

      closeMobileNav();
      assert.equal(states.at(-1), false);
    } finally {
      closeMobileNav();
      consumeMobileNavTrigger();
      unsubscribe();
    }
  });

  it('auto-closes the mobile drawer when viewport crosses >= 768px and cleans up listeners', () => {
    let observedQuery = '';
    const mql = createMockMediaQueryList(false);
    const states: boolean[] = [];
    let autoCloseCount = 0;

    const unsubNav = subscribeMobileNav((open) => states.push(open));
    const unsubDesktop = bindMobileNavDesktopClose(
      () => {
        autoCloseCount += 1;
      },
      (query) => {
        observedQuery = query;
        return mql;
      }
    );

    try {
      assert.equal(observedQuery, DESKTOP_NAV_MEDIA_QUERY);
      assert.equal(mql.listenerCount(), 1);

      // Open drawer on mobile (< 768px)
      openMobileNav();
      assert.equal(states.at(-1), true);
      assert.equal(autoCloseCount, 0);

      // Cross into desktop (>= 768px): drawer must close so modal overlay does not trap desktop UI
      mql.dispatchChange(true);
      assert.equal(states.at(-1), false);
      assert.equal(autoCloseCount, 1);

      // Crossing back to mobile should not reopen the drawer
      mql.dispatchChange(false);
      assert.equal(states.at(-1), false);
      assert.equal(autoCloseCount, 1);

      // Crossing to desktop while already closed should not fire onAutoClose
      mql.dispatchChange(true);
      assert.equal(autoCloseCount, 1);

      // Attempting to open while already at desktop immediately closes
      openMobileNav();
      assert.equal(states.at(-1), false);
      assert.equal(autoCloseCount, 2);
    } finally {
      unsubDesktop();
      assert.equal(mql.listenerCount(), 0);
      closeMobileNav();
      consumeMobileNavTrigger();
      unsubNav();
    }
  });
});

describe('ConfirmAction rendering and interaction handlers', () => {
  it('renders an accessible trigger button initially without showing the confirmation group', () => {
    const html = renderToStaticMarkup(
      createElement(ConfirmAction, {
        trigger: 'Delete space',
        triggerAriaLabel: 'Delete space Docs',
        triggerTitle: 'Delete space',
        confirmLabel: 'Confirm delete',
        onConfirm: () => {},
      })
    );

    assert.match(html, /^<button\b/);
    assert.match(html, /type="button"/);
    assert.match(html, /aria-label="Delete space Docs"/);
    assert.match(html, /title="Delete space"/);
    assert.match(html, />Delete space<\/button>$/);
    assert.doesNotMatch(html, /role="group"/);
    assert.doesNotMatch(html, /Confirm delete/);
  });

  it('disables the trigger button when disabled or isPending is true', () => {
    const disabledHtml = renderToStaticMarkup(
      createElement(ConfirmAction, {
        trigger: 'Revoke',
        confirmLabel: 'Confirm',
        disabled: true,
        onConfirm: () => {},
      })
    );
    assert.match(disabledHtml, /\bdisabled=""/);

    const pendingHtml = renderToStaticMarkup(
      createElement(ConfirmAction, {
        trigger: 'Revoke',
        confirmLabel: 'Confirm',
        isPending: true,
        onConfirm: () => {},
      })
    );
    assert.match(pendingHtml, /\bdisabled=""/);
  });

  it('cancels and restores focus on Cancel click and Escape key, ignoring other keys', () => {
    let confirming = true;
    let restoreFocusCalls = 0;

    const deps = {
      isPending: false,
      setConfirming: (next: boolean) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    };

    // Non-Escape key does not dismiss
    let prevented = false;
    let stopped = false;
    handleConfirmActionKeyDown(
      {
        key: 'Enter',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      deps
    );
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);
    assert.equal(prevented, false);
    assert.equal(stopped, false);

    // Escape key stops propagation, prevents default, closes confirmation, and marks focus restore
    handleConfirmActionKeyDown(
      {
        key: 'Escape',
        preventDefault: () => {
          prevented = true;
        },
        stopPropagation: () => {
          stopped = true;
        },
      },
      deps
    );
    assert.equal(prevented, true);
    assert.equal(stopped, true);
    assert.equal(confirming, false);
    assert.equal(restoreFocusCalls, 1);

    // Direct Cancel click closes confirmation and marks focus restore
    confirming = true;
    handleConfirmActionCancel(deps);
    assert.equal(confirming, false);
    assert.equal(restoreFocusCalls, 2);
  });

  it('ignores cancel and Escape while isPending is true', () => {
    let confirming = true;
    let restoreFocusCalls = 0;

    const deps = {
      isPending: true,
      setConfirming: (next: boolean) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    };

    handleConfirmActionCancel(deps);
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);

    handleConfirmActionKeyDown(
      {
        key: 'Escape',
        preventDefault: () => {},
        stopPropagation: () => {},
      },
      deps
    );
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);
  });

  it('closes and restores focus when onConfirm resolves, and stays open when it rejects', async () => {
    let confirming = true;
    let restoreFocusCalls = 0;
    let confirmCalls = 0;

    await runConfirmAction({
      onConfirm: async () => {
        confirmCalls += 1;
      },
      setConfirming: (next) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    });
    assert.equal(confirmCalls, 1);
    assert.equal(confirming, false);
    assert.equal(restoreFocusCalls, 1);

    confirming = true;
    restoreFocusCalls = 0;
    await runConfirmAction({
      onConfirm: async () => {
        throw new Error('network error');
      },
      setConfirming: (next) => {
        confirming = next;
      },
      markRestoreFocus: () => {
        restoreFocusCalls += 1;
      },
    });
    assert.equal(confirming, true);
    assert.equal(restoreFocusCalls, 0);
  });
});

describe('ToastProvider and ToastCard accessibility and Escape guard', () => {
  it('renders an always-mounted Notifications region landmark even when no toasts are active', () => {
    clearToasts();
    const html = renderToStaticMarkup(
      createElement(ToastProvider, null, createElement('main', null, 'Body'))
    );

    assert.match(html, /<div[^>]*role="region"[^>]*aria-label="Notifications"/);
    assert.match(html, /<main>Body<\/main>/);
  });

  it('renders accessible live regions, >=24x24px close button target, and dark-safe loading accent token', () => {
    clearToasts();
    try {
      const loadingHtml = renderToStaticMarkup(
        createElement(ToastCard, {
          item: {
            id: 'toast-loading',
            variant: 'loading',
            title: 'Uploading image...',
            duration: null,
          },
        })
      );
      assert.match(loadingHtml, /role="status"/);
      assert.match(loadingHtml, /aria-live="polite"/);
      assert.match(loadingHtml, /aria-atomic="true"/);
      assert.match(loadingHtml, /border-l-\[var\(--accent-text\)\]/);
      assert.match(loadingHtml, /text-\[var\(--accent-text\)\]/);
      assert.match(
        loadingHtml,
        /<button[^>]*aria-label="Close notification"[^>]*class="[^"]*\bmin-h-6\b[^"]*\bmin-w-6\b[^"]*"/
      );

      const errorHtml = renderToStaticMarkup(
        createElement(ToastCard, {
          item: {
            id: 'toast-error',
            variant: 'error',
            title: 'Save failed',
            description: 'Try again.',
            duration: null,
          },
        })
      );
      assert.match(errorHtml, /role="alert"/);
      assert.match(errorHtml, /aria-live="assertive"/);
    } finally {
      clearToasts();
    }
  });

  it('dismisses the latest toast on Escape only when not defaultPrevented and no overlay is open', () => {
    clearToasts();
    try {
      let dismissed = 0;
      const dismissLatest = () => {
        dismissed += 1;
      };
      const emptyDoc = {
        querySelector: () => null,
      };

      // Non-Escape key does not dismiss
      assert.equal(
        handleToastKeyDown(
          { key: 'Enter', defaultPrevented: false },
          { dismissLatest, doc: emptyDoc }
        ),
        false
      );
      assert.equal(dismissed, 0);

      // Already-handled Escape (defaultPrevented) does not dismiss
      assert.equal(
        handleToastKeyDown(
          { key: 'Escape', defaultPrevented: true },
          { dismissLatest, doc: emptyDoc }
        ),
        false
      );
      assert.equal(dismissed, 0);

      // Open modal/dialog/menu/listbox/popover blocks Escape toast dismissal
      const overlayDoc = {
        querySelector: (selector: string) =>
          selector === OPEN_OVERLAY_SELECTOR ? {} : null,
      };
      assert.equal(hasOpenOverlay(overlayDoc), true);
      assert.equal(
        handleToastKeyDown(
          { key: 'Escape', defaultPrevented: false },
          { dismissLatest, doc: overlayDoc }
        ),
        false
      );
      assert.equal(dismissed, 0);

      // Native HTML :popover-open also blocks Escape toast dismissal
      const popoverDoc = {
        querySelector: (selector: string) =>
          selector === ':popover-open' ? {} : null,
      };
      assert.equal(hasOpenOverlay(popoverDoc), true);
      assert.equal(
        handleToastKeyDown(
          { key: 'Escape', defaultPrevented: false },
          { dismissLatest, doc: popoverDoc }
        ),
        false
      );
      assert.equal(dismissed, 0);

      // Unhandled Escape with no open overlays dismisses latest toast
      assert.equal(hasOpenOverlay(emptyDoc), false);
      assert.equal(
        handleToastKeyDown(
          { key: 'Escape', defaultPrevented: false },
          { dismissLatest, doc: emptyDoc }
        ),
        true
      );
      assert.equal(dismissed, 1);

      // Verify integration with real toast store when dismissLatest is omitted
      toastStore.error({ title: 'First error' });
      toastStore.error({ title: 'Second error' });
      assert.equal(
        handleToastKeyDown(
          { key: 'Escape', defaultPrevented: false },
          { doc: emptyDoc }
        ),
        true
      );
    } finally {
      clearToasts();
    }
  });
});
