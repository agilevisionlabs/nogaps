import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  LIVE_CONTENT_SYNC_DEBOUNCE_MS,
  subscribeLiveContentUpdates,
  type LiveContentSource,
} from '../../apps/web/components/editor/live-content-source';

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

  it('coalesces multiple rapid typing bursts into one getMarkdown() call per pause', async () => {
    const editor = createMockEditorContentSource('Start');
    const updates: string[] = [];

    const cleanup = subscribeLiveContentUpdates(
      editor.source,
      (content) => updates.push(content),
      30
    );

    try {
      for (let i = 1; i <= 100; i++) {
        editor.handleEditorDirty(`Burst1 ${'a'.repeat(i)}`);
      }
      assert.equal(editor.getMarkdownCalls(), 0);

      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(editor.getMarkdownCalls(), 1);

      for (let i = 1; i <= 50; i++) {
        editor.handleEditorDirty(`Burst2 ${'b'.repeat(i)}`);
      }
      assert.equal(editor.getMarkdownCalls(), 1);

      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(editor.getMarkdownCalls(), 2);
      assert.deepEqual(updates, [
        `Burst1 ${'a'.repeat(100)}`,
        `Burst2 ${'b'.repeat(50)}`,
      ]);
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
});
