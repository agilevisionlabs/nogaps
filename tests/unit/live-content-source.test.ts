import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  LIVE_CONTENT_SYNC_DEBOUNCE_MS,
  subscribeLiveContentUpdates,
  type LiveContentSource,
} from '../../apps/web/components/editor/live-content-source';
import { rewriteAttachmentMarkdownOutbound } from '../../apps/web/lib/portable-paths';

function createMockEditorContentSource(initialContent: string) {
  let liveDoc = initialContent;
  let cachedContent = initialContent;
  let isStale = false;
  let getMarkdownCalls = 0;
  const listeners = new Set<() => void>();

  const getLatestContent = (): string => {
    if (isStale) {
      getMarkdownCalls += 1;
      cachedContent = liveDoc;
      isStale = false;
    }
    return cachedContent;
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const handleEditorDirty = (nextDoc: string) => {
    liveDoc = nextDoc;
    isStale = true;
    listeners.forEach((listener) => listener());
  };

  const source: LiveContentSource = {
    getLatestContent,
    subscribe,
  };

  return {
    source,
    handleEditorDirty,
    getMarkdownCalls: () => getMarkdownCalls,
    listenerCount: () => listeners.size,
  };
}

function buildLargeMarkdownDocument(targetBytes: number): string {
  const paragraph =
    '## Section Overview\n\n' +
    'This documentation paragraph contains **bold text**, *italic text*, `inline code`, ' +
    'and an attachment reference ![Architecture Diagram](/api/attachments/by-path?workspaceId=ws-1&path=docs%2Fassets%2Fdiagram.png) ' +
    'plus regular prose describing system architecture and operational runbooks.\n\n';
  const repeats = Math.ceil(targetBytes / paragraph.length);
  return paragraph.repeat(repeats).slice(0, targetBytes);
}

describe('LiveContentSource on-demand pull & debounce behavior', () => {
  it('invokes getMarkdown() zero times across 100 keystrokes when no History subscriber is active', () => {
    const editor = createMockEditorContentSource('# Initial');

    for (let i = 1; i <= 100; i++) {
      editor.handleEditorDirty(`# Initial\n${'a'.repeat(i)}`);
    }

    assert.equal(editor.getMarkdownCalls(), 0);
    assert.equal(editor.listenerCount(), 0);
  });

  it('immediately pulls unsaved edits when History opens and shares cached serialization across consumers', () => {
    const editor = createMockEditorContentSource('# Initial');

    for (let i = 1; i <= 100; i++) {
      editor.handleEditorDirty(`# Initial\n${'x'.repeat(i)}`);
    }
    assert.equal(editor.getMarkdownCalls(), 0);

    // PageHistory opens and immediately pulls latest content
    const historyContent = editor.source.getLatestContent();
    assert.equal(historyContent, `# Initial\n${'x'.repeat(100)}`);
    assert.equal(editor.getMarkdownCalls(), 1);

    // DocumentStats or save flusher reading before the next edit reuses the cache
    const statsContent = editor.source.getLatestContent();
    assert.equal(statsContent, historyContent);
    assert.equal(editor.getMarkdownCalls(), 1);
  });

  it('debounces live updates to at most one getMarkdown() call per typing pause', async () => {
    const editor = createMockEditorContentSource('Start');
    const updates: string[] = [];

    const cleanup = subscribeLiveContentUpdates(
      editor.source,
      (content) => updates.push(content),
      30
    );

    try {
      for (let i = 1; i <= 50; i++) {
        editor.handleEditorDirty(`Start ${'k'.repeat(i)}`);
      }

      // Zero synchronous serializations during typing
      assert.equal(editor.getMarkdownCalls(), 0);
      assert.equal(updates.length, 0);

      // Wait for debounce pause to elapse
      await new Promise((resolve) => setTimeout(resolve, 60));

      assert.equal(editor.getMarkdownCalls(), 1);
      assert.deepEqual(updates, [`Start ${'k'.repeat(50)}`]);
    } finally {
      cleanup();
    }
  });

  it('cancels pending debounce timer and unsubscribes cleanly when leaving live diff mode', async () => {
    const editor = createMockEditorContentSource('Start');
    const updates: string[] = [];

    const cleanup = subscribeLiveContentUpdates(
      editor.source,
      (content) => updates.push(content),
      30
    );

    editor.handleEditorDirty('Unsaved edit before switching to preview');
    assert.equal(editor.listenerCount(), 1);

    // Simulate switching to preview mode, switching base revision, or unmounting
    cleanup();
    assert.equal(editor.listenerCount(), 0);

    // Further edits while unsubscribed must not trigger serialization
    editor.handleEditorDirty('Edit while in preview mode');
    await new Promise((resolve) => setTimeout(resolve, 60));

    assert.equal(editor.getMarkdownCalls(), 0);
    assert.equal(updates.length, 0);
  });

  it('uses 250ms default debounce constant', () => {
    assert.equal(LIVE_CONTENT_SYNC_DEBOUNCE_MS, 250);
  });

  it('benchmark: O(1) dirty notifications eliminate per-keystroke serialization overhead on a 50 KB document', () => {
    const baseDoc = buildLargeMarkdownDocument(50 * 1024);
    const keystrokes = 100;
    const ctx = {
      workspaceId: 'ws-1',
      pageFilePath: 'docs/architecture.md',
    };

    // Warm up JIT
    for (let i = 0; i < 5; i++) {
      rewriteAttachmentMarkdownOutbound(`${baseDoc}w`, ctx);
    }

    // Before (PR #64 regression): synchronous getMarkdown/rewrite inside handleEditorDirty
    let eagerSerializations = 0;
    const beforeStart = performance.now();
    for (let i = 0; i < keystrokes; i++) {
      rewriteAttachmentMarkdownOutbound(`${baseDoc}${'a'.repeat(i + 1)}`, ctx);
      eagerSerializations += 1;
    }
    const beforeMs = performance.now() - beforeStart;

    // After (shared ref pull): handleEditorDirty only flips stale flag & notifies subscribers
    const editor = createMockEditorContentSource(baseDoc);
    const cleanup = subscribeLiveContentUpdates(
      editor.source,
      () => {},
      LIVE_CONTENT_SYNC_DEBOUNCE_MS
    );
    const afterStart = performance.now();
    for (let i = 0; i < keystrokes; i++) {
      editor.handleEditorDirty(`${baseDoc}${'a'.repeat(i + 1)}`);
    }
    const afterMs = performance.now() - afterStart;
    cleanup();

    assert.equal(eagerSerializations, keystrokes);
    assert.equal(editor.getMarkdownCalls(), 0);

    const reductionPct =
      beforeMs > 0 ? ((beforeMs - afterMs) / beforeMs) * 100 : 100;
    assert.ok(
      reductionPct >= 85,
      `Expected >= 85% keystroke scripting reduction, got ${reductionPct.toFixed(2)}% (before=${beforeMs.toFixed(2)}ms, after=${afterMs.toFixed(2)}ms)`
    );
  });
});

describe('PageEditor & PageHistory live content regression contract', () => {
  const repoRoot = path.resolve(process.cwd());

  it('prevents synchronous serialization in handleEditorDirty and removes parent liveContent push state', async () => {
    const pageSource = await fs.readFile(
      path.join(
        repoRoot,
        'apps/web/app/(app)/[workspaceSlug]/[spaceSlug]/[...pagePath]/page.tsx'
      ),
      'utf8'
    );

    const dirtyMatch = pageSource.match(
      /const handleEditorDirty = useCallback\(([\s\S]*?)\n {2}\);/
    );
    assert.ok(dirtyMatch, 'Could not locate handleEditorDirty in page.tsx');
    const dirtyBody = dirtyMatch[1]!;

    assert.equal(
      dirtyBody.includes('getLatestContent('),
      false,
      'handleEditorDirty must not synchronously invoke getLatestContent()'
    );
    assert.equal(
      dirtyBody.includes('getMarkdown('),
      false,
      'handleEditorDirty must not synchronously invoke getMarkdown()'
    );
    assert.equal(
      dirtyBody.includes('onContentChange'),
      false,
      'handleEditorDirty must not call onContentChange'
    );

    // PageViewContent must not hold liveContentState or pass onContentChange
    assert.equal(
      pageSource.includes('liveContentState'),
      false,
      'PageViewContent must not manage liveContentState'
    );
    assert.equal(
      pageSource.includes('contentSyncTimerRef'),
      false,
      'PageViewContent must not own contentSyncTimerRef'
    );
    assert.equal(
      pageSource.includes('onContentChange'),
      false,
      'PageEditor must not accept or receive onContentChange'
    );

    // Shared ref pull wiring in PageViewContent, PageEditor, and PageHistory
    assert.ok(
      pageSource.includes(
        'liveContentSourceRef = useRef<LiveContentSource | null>(null)'
      ),
      'PageViewContent must create liveContentSourceRef'
    );
    assert.ok(
      pageSource.includes("isComparingAgainstLive && viewMode === 'diff'"),
      "PageHistory must gate live content subscription on isComparingAgainstLive && viewMode === 'diff'"
    );
    assert.ok(
      pageSource.includes('subscribeLiveContentUpdates('),
      'PageHistory must use subscribeLiveContentUpdates for debounced pull'
    );
  });
});
