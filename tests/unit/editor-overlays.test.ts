import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  clampPointOverlayPosition,
  computeAnchoredOverlayPosition,
} from '../../apps/web/components/editor/overlay-positioning';
import { createCodeBlockNodeView } from '../../apps/web/components/editor/code-block-node-view';

describe('editor overlay positioning', () => {
  it('places centered overlay above anchor when top space is sufficient', () => {
    const pos = computeAnchoredOverlayPosition(
      { top: 200, left: 300, right: 700, bottom: 400 },
      { width: 320, height: 44 },
      {
        preferredPlacement: 'top',
        align: 'center',
        offset: 8,
        margin: 12,
        viewport: { width: 1280, height: 800 },
      }
    );

    assert.equal(pos.placement, 'top');
    assert.equal(pos.left, 340);
    assert.equal(pos.top, 148);
  });

  it('flips overlay below anchor when top space is insufficient', () => {
    const pos = computeAnchoredOverlayPosition(
      { top: 20, left: 300, right: 700, bottom: 180 },
      { width: 360, height: 48 },
      {
        preferredPlacement: 'top',
        align: 'center',
        offset: 8,
        margin: 12,
        viewport: { width: 1280, height: 800 },
      }
    );

    assert.equal(pos.placement, 'bottom');
    assert.equal(pos.top, 188);
    assert.equal(pos.left, 320);
  });

  it('clamps horizontally at left and right viewport edges', () => {
    const leftEdge = computeAnchoredOverlayPosition(
      { top: 200, left: 0, right: 40, bottom: 300 },
      { width: 320, height: 48 },
      {
        preferredPlacement: 'top',
        align: 'center',
        offset: 8,
        margin: 12,
        viewport: { width: 1000, height: 800 },
      }
    );
    assert.equal(leftEdge.left, 12);

    const rightEdge = computeAnchoredOverlayPosition(
      { top: 200, left: 950, right: 1000, bottom: 300 },
      { width: 320, height: 48 },
      {
        preferredPlacement: 'top',
        align: 'center',
        offset: 8,
        margin: 12,
        viewport: { width: 1000, height: 800 },
      }
    );
    assert.equal(rightEdge.left, 1000 - 320 - 12);
  });

  it('flips dropdown menu above trigger when near bottom viewport edge', () => {
    const pos = computeAnchoredOverlayPosition(
      { top: 740, left: 200, right: 280, bottom: 772 },
      { width: 180, height: 128 },
      {
        preferredPlacement: 'bottom',
        align: 'start',
        offset: 6,
        margin: 12,
        viewport: { width: 1280, height: 800 },
      }
    );

    assert.equal(pos.placement, 'top');
    assert.equal(pos.top, 740 - 6 - 128);
    assert.equal(pos.left, 200);
  });

  it('clamps point-anchored overlays within viewport margins', () => {
    const bottomRight = clampPointOverlayPosition(
      { left: 1200, top: 760 },
      { width: 320, height: 280 },
      { margin: 12, viewport: { width: 1280, height: 800 } }
    );
    assert.equal(bottomRight.left, 1280 - 320 - 12);
    assert.equal(bottomRight.top, 800 - 280 - 12);

    const topLeft = clampPointOverlayPosition(
      { left: -40, top: -20 },
      { width: 320, height: 280 },
      { margin: 12, viewport: { width: 1280, height: 800 } }
    );
    assert.equal(topLeft.left, 12);
    assert.equal(topLeft.top, 12);
  });
});

class MockClassList {
  private set = new Set<string>();
  add(...tokens: string[]) {
    for (const token of tokens) this.set.add(token);
  }
  remove(...tokens: string[]) {
    for (const token of tokens) this.set.delete(token);
  }
  toggle(token: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) this.set.add(token);
    else this.set.delete(token);
    return force;
  }
  contains(token: string): boolean {
    return this.set.has(token);
  }
}

type MockListener = (event: Record<string, unknown>) => void;

class MockElement {
  tagName: string;
  className = '';
  classList = new MockClassList();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  children: MockElement[] = [];
  parentNode: MockElement | null = null;
  textContent = '';
  contentEditable = '';
  type = '';
  hidden = false;
  disabled = false;
  private listeners = new Map<string, MockListener[]>();

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get firstChild(): MockElement | null {
    return this.children[0] ?? null;
  }

  appendChild(child: MockElement): MockElement {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: MockElement): MockElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }

  addEventListener(type: string, handler: MockListener) {
    const list = this.listeners.get(type) ?? [];
    list.push(handler);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, handler: MockListener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchMockEvent(type: string, extra: Record<string, unknown> = {}) {
    const list = this.listeners.get(type) ?? [];
    const event: Record<string, unknown> = {
      type,
      target: this,
      preventDefault() {},
      stopPropagation() {},
      ...extra,
    };
    for (const handler of [...list]) {
      handler(event);
    }
  }

  contains(target: MockElement | null): boolean {
    if (!target) return false;
    if (target === this) return true;
    return this.children.some((child) => child.contains(target));
  }

  findByClass(cls: string): MockElement | null {
    if (this.className.split(/\s+/).includes(cls)) return this;
    for (const child of this.children) {
      const found = child.findByClass(cls);
      if (found) return found;
    }
    return null;
  }
}

function withMockDocument<T>(fn: () => T): T {
  const globalRecord = globalThis as Record<string, unknown>;
  const prevDoc = globalRecord.document;
  const docListeners = new Map<string, MockListener[]>();
  globalRecord.document = {
    createElement(tag: string) {
      return new MockElement(tag);
    },
    addEventListener(type: string, handler: MockListener) {
      const list = docListeners.get(type) ?? [];
      list.push(handler);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, handler: MockListener) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  try {
    return fn();
  } finally {
    if (prevDoc === undefined) {
      delete globalRecord.document;
    } else {
      globalRecord.document = prevDoc;
    }
  }
}

type CodeBlockNodeArg = Parameters<typeof createCodeBlockNodeView>[0];
type CodeBlockViewArg = Parameters<typeof createCodeBlockNodeView>[1];

describe('mermaid code-block-node-view read-only guards', () => {
  it('hides overflow menu, blocks delete transactions, and preserves source toggle in read-only mode', () => {
    withMockDocument(() => {
      const dispatched: Array<{ from: number; to: number }> = [];
      const mockNode = {
        type: { name: 'code_block' },
        attrs: { language: 'mermaid' },
        textContent: '',
        nodeSize: 12,
      };
      const mockView = {
        editable: false,
        state: {
          doc: {
            nodeAt(pos: number) {
              return pos === 4 ? mockNode : null;
            },
          },
          tr: {
            delete(from: number, to: number) {
              return { from, to };
            },
          },
        },
        dispatch(tr: { from: number; to: number }) {
          dispatched.push(tr);
        },
      };

      const nodeView = createCodeBlockNodeView(
        mockNode as unknown as CodeBlockNodeArg,
        mockView as unknown as CodeBlockViewArg,
        () => 4
      );
      const dom = nodeView.dom as unknown as MockElement;
      const menuWrap = dom.findByClass('milkdown-mermaid-menu');
      const menuBtn = dom.findByClass('milkdown-mermaid-menu-button');
      const removeItem = dom.findByClass('milkdown-mermaid-menu-item');
      const toggleBtn = dom.findByClass('milkdown-mermaid-toggle');

      assert.ok(menuWrap);
      assert.ok(menuBtn);
      assert.ok(removeItem);
      assert.ok(toggleBtn);

      // Overflow menu is hidden and disabled in read-only mode
      assert.equal(menuWrap.hidden, true);
      assert.equal(menuWrap.style.display, 'none');
      assert.equal(menuBtn.disabled, true);

      // Clicking menu button or remove item does not open menu or dispatch delete
      menuBtn.dispatchMockEvent('click');
      assert.equal(menuWrap.classList.contains('open'), false);

      removeItem.dispatchMockEvent('click');
      assert.equal(dispatched.length, 0);

      // Toggling rendered/source still works in read-only mode
      assert.equal(dom.classList.contains('mermaid-mode-rendered'), true);
      assert.equal(toggleBtn.textContent, 'View source');
      toggleBtn.dispatchMockEvent('click');
      assert.equal(dom.classList.contains('mermaid-mode-source'), true);
      assert.equal(toggleBtn.textContent, 'Render');

      nodeView.destroy?.();
    });
  });

  it('shows overflow menu and dispatches delete in editable mode, then hides when updated to read-only', () => {
    withMockDocument(() => {
      const dispatched: Array<{ from: number; to: number }> = [];
      const mockNode = {
        type: { name: 'code_block' },
        attrs: { language: 'mermaid' },
        textContent: '',
        nodeSize: 10,
      };
      const mockView = {
        editable: true,
        state: {
          doc: {
            nodeAt(pos: number) {
              return pos === 2 ? mockNode : null;
            },
          },
          tr: {
            delete(from: number, to: number) {
              return { from, to };
            },
          },
        },
        dispatch(tr: { from: number; to: number }) {
          dispatched.push(tr);
        },
      };

      const nodeView = createCodeBlockNodeView(
        mockNode as unknown as CodeBlockNodeArg,
        mockView as unknown as CodeBlockViewArg,
        () => 2
      );
      const dom = nodeView.dom as unknown as MockElement;
      const menuWrap = dom.findByClass('milkdown-mermaid-menu')!;
      const menuBtn = dom.findByClass('milkdown-mermaid-menu-button')!;
      const removeItem = dom.findByClass('milkdown-mermaid-menu-item')!;

      assert.equal(menuWrap.hidden, false);
      assert.equal(menuWrap.style.display, '');
      assert.equal(menuBtn.disabled, false);

      menuBtn.dispatchMockEvent('click');
      assert.equal(menuWrap.classList.contains('open'), true);

      removeItem.dispatchMockEvent('click');
      assert.equal(dispatched.length, 1);
      assert.deepEqual(dispatched[0], { from: 2, to: 12 });

      // Flipping to read-only and updating hides the menu
      mockView.editable = false;
      nodeView.update?.(
        mockNode as unknown as CodeBlockNodeArg,
        [],
        {} as unknown as Parameters<NonNullable<typeof nodeView.update>>[2]
      );
      assert.equal(menuWrap.hidden, true);
      assert.equal(menuWrap.style.display, 'none');

      nodeView.destroy?.();
    });
  });
});
