import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  charCount,
  resolveDocumentStatsCounts,
  wordCount,
} from '../../apps/web/components/editor/text-metrics';
import {
  clampSlashIndex,
  stepSlashIndex,
} from '../../apps/web/components/editor/overlay-positioning';
import {
  buildPageLinkHighlightKey,
  derivePageLinkHighlight,
  stepPageLinkHighlight,
} from '../../apps/web/components/editor/page-link-picker';
import {
  buildSearchActiveIndexKey,
  deriveSearchActiveIndex,
  deriveSearchDebouncedQuery,
  getSearchDialogTransition,
  stepSearchActiveIndex,
} from '../../apps/web/components/search-dialog';
import {
  getSidebarCollapsedServerSnapshot,
  getSidebarCollapsedSnapshot,
  getSidebarStarredExpandedServerSnapshot,
  getSidebarStarredExpandedSnapshot,
  subscribeSidebarStorage,
  writeSidebarCollapsed,
  writeSidebarStarredExpanded,
} from '../../apps/web/components/sidebar/index';

describe('DocumentStats tagged live counts and initialText prop changes', () => {
  it('derives baseline counts from initialText when no live counts exist', () => {
    const counts = resolveDocumentStatsCounts('Hello world from NoGaps', null);
    assert.deepEqual(counts, {
      words: wordCount('Hello world from NoGaps'),
      chars: charCount('Hello world from NoGaps'),
    });
  });

  it('uses debounced live counts while sourceInitialText matches initialText', () => {
    const counts = resolveDocumentStatsCounts('Initial text', {
      sourceInitialText: 'Initial text',
      words: 12,
      chars: 84,
    });
    assert.deepEqual(counts, { words: 12, chars: 84 });
  });

  it('immediately derives new baseline counts when initialText prop changes', () => {
    const counts = resolveDocumentStatsCounts('Brand new page content here', {
      sourceInitialText: 'Previous page content',
      words: 99,
      chars: 500,
    });
    assert.deepEqual(counts, {
      words: 5,
      chars: 'Brand new page content here'.length,
    });
  });
});

describe('MilkdownEditor slash index clamping and wrap-around', () => {
  it('clamps out-of-range or negative indices to 0 when filtered commands shrink', () => {
    assert.equal(clampSlashIndex(0, 5), 0);
    assert.equal(clampSlashIndex(4, 5), 4);
    assert.equal(clampSlashIndex(5, 5), 0);
    assert.equal(clampSlashIndex(7, 3), 0);
    assert.equal(clampSlashIndex(-1, 3), 0);
    assert.equal(clampSlashIndex(2, 0), 0);
  });

  it('wraps around cleanly on next/prev and clamps stale indices before stepping', () => {
    assert.equal(stepSlashIndex(0, 4, 'next'), 1);
    assert.equal(stepSlashIndex(3, 4, 'next'), 0);
    assert.equal(stepSlashIndex(0, 4, 'prev'), 3);
    // Stale index 6 with list shrunk to 3 clamps to 0 first, then steps to 1 / 2
    assert.equal(stepSlashIndex(6, 3, 'next'), 1);
    assert.equal(stepSlashIndex(6, 3, 'prev'), 2);
    assert.equal(stepSlashIndex(2, 0, 'next'), 0);
  });
});

describe('PageLinkPicker keyed highlight resets and wrap-around', () => {
  it('resets derived highlight to 0 whenever query or result count changes', () => {
    const key1 = buildPageLinkHighlightKey('arch', 4);
    const state = { key: key1, index: 3 };
    assert.equal(derivePageLinkHighlight(state, key1), 3);

    const keyAfterQueryChange = buildPageLinkHighlightKey('archi', 4);
    assert.equal(derivePageLinkHighlight(state, keyAfterQueryChange), 0);

    const keyAfterCountChange = buildPageLinkHighlightKey('arch', 2);
    assert.equal(derivePageLinkHighlight(state, keyAfterCountChange), 0);
  });

  it('steps with wrap-around and resets from stale keys', () => {
    const key = buildPageLinkHighlightKey('docs', 3);
    const s1 = stepPageLinkHighlight({ key: '', index: 2 }, key, 3, 'next');
    assert.deepEqual(s1, { key, index: 1 });

    const s2 = stepPageLinkHighlight(s1, key, 3, 'next');
    assert.deepEqual(s2, { key, index: 2 });

    const s3 = stepPageLinkHighlight(s2, key, 3, 'next');
    assert.deepEqual(s3, { key, index: 0 });

    const sPrev = stepPageLinkHighlight(s3, key, 3, 'prev');
    assert.deepEqual(sPrev, { key, index: 2 });

    const sEmpty = stepPageLinkHighlight(sPrev, 'docs\u00000', 0, 'next');
    assert.deepEqual(sEmpty, { key: 'docs\u00000', index: 0 });
  });
});

describe('SearchDialog open/close transitions, query derivation, and activeIndex resets', () => {
  it('derives an empty debounced query whenever trimmed input is blank', () => {
    assert.equal(deriveSearchDebouncedQuery('', 'stale query'), '');
    assert.equal(deriveSearchDebouncedQuery('abc', 'ab'), 'ab');
    assert.equal(deriveSearchDebouncedQuery('abc', 'abc'), 'abc');
  });

  it('resets input, debounced query, activeIndex, and moveError on open and resets mode/context on close', () => {
    const openSearch = getSearchDialogTransition(true);
    assert.deepEqual(openSearch, {
      open: true,
      inputValue: '',
      debouncedQuery: '',
      activeIndexState: { key: '', index: 0 },
      moveError: null,
    });

    const openMove = getSearchDialogTransition(true, {
      mode: 'move',
      context: { pageId: 'page-1' },
    });
    assert.deepEqual(openMove, {
      open: true,
      inputValue: '',
      debouncedQuery: '',
      activeIndexState: { key: '', index: 0 },
      moveError: null,
      mode: 'move',
      context: { pageId: 'page-1' },
    });

    const closed = getSearchDialogTransition(false);
    assert.deepEqual(closed, {
      open: false,
      mode: 'search',
      context: null,
      moveError: null,
    });
  });

  it('resets activeIndex to 0 when item count, trimmedInput, or debouncedQuery changes', () => {
    const k1 = buildSearchActiveIndexKey(5, 'api', 'api');
    const state = { key: k1, index: 4 };
    assert.equal(deriveSearchActiveIndex(state, k1), 4);

    assert.equal(
      deriveSearchActiveIndex(
        state,
        buildSearchActiveIndexKey(3, 'api', 'api')
      ),
      0
    );
    assert.equal(
      deriveSearchActiveIndex(
        state,
        buildSearchActiveIndexKey(5, 'api2', 'api')
      ),
      0
    );
    assert.equal(
      deriveSearchActiveIndex(
        state,
        buildSearchActiveIndexKey(5, 'api', 'api2')
      ),
      0
    );

    const wrappedNext = stepSearchActiveIndex(state, k1, 5, 'next');
    assert.deepEqual(wrappedNext, { key: k1, index: 0 });
    const wrappedPrev = stepSearchActiveIndex(wrappedNext, k1, 5, 'prev');
    assert.deepEqual(wrappedPrev, { key: k1, index: 4 });
  });
});

describe('Sidebar useSyncExternalStore storage readers and fallbacks', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage'
  );

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it('returns deterministic SSR server snapshots regardless of client storage', () => {
    assert.equal(getSidebarCollapsedServerSnapshot(), false);
    assert.equal(getSidebarStarredExpandedServerSnapshot(), true);
  });

  it('reads persisted values from localStorage and notifies subscribers on write', () => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => store.clear(),
      },
    });

    let notifications = 0;
    const unsubscribe = subscribeSidebarStorage(() => {
      notifications += 1;
    });

    try {
      writeSidebarCollapsed(false);
      writeSidebarStarredExpanded(true);
      assert.equal(getSidebarCollapsedSnapshot(), false);
      assert.equal(getSidebarStarredExpandedSnapshot(), true);

      writeSidebarCollapsed(true);
      assert.equal(getSidebarCollapsedSnapshot(), true);
      assert.equal(store.get('nogaps:sidebar-collapsed'), 'true');

      writeSidebarStarredExpanded(false);
      assert.equal(getSidebarStarredExpandedSnapshot(), false);
      assert.equal(store.get('nogaps:sidebar-starred-collapsed'), 'true');

      assert.equal(notifications, 4);
    } finally {
      unsubscribe();
    }
  });

  it('falls back to in-memory state and notifies subscribers when localStorage throws', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error('SecurityError: storage denied');
        },
        setItem: () => {
          throw new Error('QuotaExceededError: storage denied');
        },
      },
    });

    let notifications = 0;
    const unsubscribe = subscribeSidebarStorage(() => {
      notifications += 1;
    });

    try {
      writeSidebarCollapsed(true);
      assert.equal(getSidebarCollapsedSnapshot(), true);

      writeSidebarCollapsed(false);
      assert.equal(getSidebarCollapsedSnapshot(), false);

      writeSidebarStarredExpanded(false);
      assert.equal(getSidebarStarredExpandedSnapshot(), false);

      writeSidebarStarredExpanded(true);
      assert.equal(getSidebarStarredExpandedSnapshot(), true);

      assert.equal(notifications, 4);
    } finally {
      unsubscribe();
    }
  });
});
