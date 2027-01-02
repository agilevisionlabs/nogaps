import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  attachTableHoverListeners,
  computeEdgeZone,
  resolveTargetElement,
  type HoverState,
} from '../../apps/web/components/editor/table-hover-controller';

interface RectInit {
  top: number;
  left: number;
  width: number;
  height: number;
}

function makeRect({ top, left, width, height }: RectInit): DOMRect {
  return {
    top,
    left,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON() {
      return { top, left, width, height };
    },
  } as DOMRect;
}

class MockNode {
  parentElement: MockElement | null = null;
  isConnected = true;
}

class MockTextNode extends MockNode {
  constructor(parent: MockElement) {
    super();
    this.parentElement = parent;
  }
}

class MockElement extends MockNode {
  tagName: string;
  children: MockElement[] = [];
  rect: DOMRect;
  overflowX = 'visible';
  overflowY = 'visible';
  rowIndex = -1;
  cellIndex = -1;
  private onRectRead?: () => void;
  private onQuerySelectorAll?: (selector: string) => void;

  constructor(
    tagName: string,
    options?: {
      rect?: DOMRect;
      overflowX?: string;
      overflowY?: string;
      onRectRead?: () => void;
      onQuerySelectorAll?: (selector: string) => void;
    }
  ) {
    super();
    this.tagName = tagName.toUpperCase();
    this.rect =
      options?.rect ?? makeRect({ top: 0, left: 0, width: 100, height: 40 });
    this.overflowX = options?.overflowX ?? 'visible';
    this.overflowY = options?.overflowY ?? 'visible';
    this.onRectRead = options?.onRectRead;
    this.onQuerySelectorAll = options?.onQuerySelectorAll;
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  contains(node: unknown): boolean {
    let cur = node as MockNode | null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  matchesSelector(selector: string): boolean {
    const tags = selector
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    return tags.includes(this.tagName);
  }

  closest(selector: string): MockElement | null {
    if (this.matchesSelector(selector)) return this;
    let cur: MockElement | null = this.parentElement;
    while (cur) {
      if (cur.matchesSelector(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): MockElement[] {
    this.onQuerySelectorAll?.(selector);
    const results: MockElement[] = [];
    const visit = (el: MockElement) => {
      for (const child of el.children) {
        if (child.matchesSelector(selector)) {
          results.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return results;
  }

  getBoundingClientRect(): DOMRect {
    this.onRectRead?.();
    return this.rect;
  }
}

interface ListenerRecord {
  type: string;
  listener: EventListener;
  options?: boolean | AddEventListenerOptions;
}

function createMockEnvironment() {
  const docListeners: ListenerRecord[] = [];
  const winListeners: ListenerRecord[] = [];
  let nextRafId = 1;
  const pendingRafs = new Map<number, FrameRequestCallback>();
  const canceledRafIds: number[] = [];

  const counts = {
    elementsFromPoint: 0,
    getComputedStyle: 0,
    getBoundingClientRect: 0,
    querySelectorAllTr: 0,
    rafScheduled: 0,
  };

  let elementsFromPointResult: Element[] = [];

  const documentElement = new MockElement('HTML');
  const body = new MockElement('BODY');
  documentElement.appendChild(body);

  const doc = {
    body: body as unknown as HTMLElement,
    documentElement: documentElement as unknown as HTMLElement,
    elementsFromPoint(_x: number, _y: number): Element[] {
      counts.elementsFromPoint += 1;
      return elementsFromPointResult;
    },
    addEventListener(
      type: string,
      listener: EventListener,
      options?: boolean | AddEventListenerOptions
    ) {
      docListeners.push({ type, listener, options });
    },
    removeEventListener(
      type: string,
      listener: EventListener,
      options?: boolean | EventListenerOptions
    ) {
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const idx = docListeners.findIndex((r) => {
        const recCapture =
          typeof r.options === 'boolean'
            ? r.options
            : Boolean(r.options?.capture);
        return (
          r.type === type && r.listener === listener && recCapture === capture
        );
      });
      if (idx >= 0) docListeners.splice(idx, 1);
    },
  };

  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    getComputedStyle(el: Element): CSSStyleDeclaration {
      counts.getComputedStyle += 1;
      const mockEl = el as unknown as MockElement;
      return {
        overflowX: mockEl.overflowX ?? 'visible',
        overflowY: mockEl.overflowY ?? 'visible',
      } as CSSStyleDeclaration;
    },
    requestAnimationFrame(cb: FrameRequestCallback): number {
      counts.rafScheduled += 1;
      const id = nextRafId++;
      pendingRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id: number): void {
      canceledRafIds.push(id);
      pendingRafs.delete(id);
    },
    addEventListener(
      type: string,
      listener: EventListener,
      options?: boolean | AddEventListenerOptions
    ) {
      winListeners.push({ type, listener, options });
    },
    removeEventListener(
      type: string,
      listener: EventListener,
      _options?: boolean | EventListenerOptions
    ) {
      const idx = winListeners.findIndex(
        (r) => r.type === type && r.listener === listener
      );
      if (idx >= 0) winListeners.splice(idx, 1);
    },
  };

  const dispatchDoc = (type: string, event: unknown) => {
    for (const rec of [...docListeners]) {
      if (rec.type === type) {
        rec.listener(event as Event);
      }
    }
  };

  const dispatchWin = (type: string, event: unknown) => {
    for (const rec of [...winListeners]) {
      if (rec.type === type) {
        rec.listener(event as Event);
      }
    }
  };

  const flushRaf = () => {
    const entries = Array.from(pendingRafs.entries());
    pendingRafs.clear();
    for (const [, cb] of entries) {
      cb(16);
    }
  };

  const buildTable = (
    bodyRows: number,
    cols: number,
    options?: { withThead?: boolean }
  ) => {
    const scrollWrapper = new MockElement('DIV', {
      rect: makeRect({ top: 40, left: 40, width: 800, height: 600 }),
      overflowX: 'auto',
      overflowY: 'auto',
      onRectRead: () => {
        counts.getBoundingClientRect += 1;
      },
    });
    const editorEl = new MockElement('DIV', {
      rect: makeRect({ top: 60, left: 60, width: 700, height: 500 }),
      onRectRead: () => {
        counts.getBoundingClientRect += 1;
      },
    });
    const tableEl = new MockElement('TABLE', {
      rect: makeRect({
        top: 100,
        left: 100,
        width: cols * 120,
        height: (bodyRows + (options?.withThead ? 1 : 0)) * 40,
      }),
      onRectRead: () => {
        counts.getBoundingClientRect += 1;
      },
      onQuerySelectorAll: (selector) => {
        if (selector === 'tr') counts.querySelectorAllTr += 1;
      },
    });

    body.appendChild(scrollWrapper);
    scrollWrapper.appendChild(editorEl);
    editorEl.appendChild(tableEl);

    const rows: MockElement[] = [];
    const cellsByRow: MockElement[][] = [];
    let currentRowIdx = 0;

    const addSection = (
      sectionTag: 'THEAD' | 'TBODY',
      cellTag: 'TH' | 'TD',
      count: number
    ) => {
      const section = new MockElement(sectionTag);
      tableEl.appendChild(section);
      for (let r = 0; r < count; r++) {
        const tr = new MockElement('TR');
        tr.rowIndex = currentRowIdx;
        section.appendChild(tr);
        rows.push(tr);

        const rowCells: MockElement[] = [];
        for (let c = 0; c < cols; c++) {
          const cell = new MockElement(cellTag, {
            rect: makeRect({
              top: 100 + currentRowIdx * 40,
              left: 100 + c * 120,
              width: 120,
              height: 40,
            }),
            onRectRead: () => {
              counts.getBoundingClientRect += 1;
            },
          });
          cell.cellIndex = c;
          tr.appendChild(cell);
          rowCells.push(cell);
        }
        cellsByRow.push(rowCells);
        currentRowIdx += 1;
      }
    };

    if (options?.withThead) {
      addSection('THEAD', 'TH', 1);
    }
    addSection('TBODY', 'TD', bodyRows);

    return { scrollWrapper, editorEl, tableEl, rows, cellsByRow };
  };

  return {
    body,
    doc,
    win,
    counts,
    docListeners,
    winListeners,
    pendingRafs,
    canceledRafIds,
    setElementsFromPoint(els: Element[]) {
      elementsFromPointResult = els;
    },
    dispatchDoc,
    dispatchWin,
    flushRaf,
    buildTable,
  };
}

describe('TableHoverControls fast-path lookup, rAF coalescing, and O(1) indexing', () => {
  it('resolves Element and Text node targets before querying closest()', () => {
    const td = new MockElement('TD');
    const span = new MockElement('SPAN');
    td.appendChild(span);
    const textNode = new MockTextNode(span);

    assert.equal(resolveTargetElement(td as unknown as EventTarget), td);
    assert.equal(
      resolveTargetElement(textNode as unknown as EventTarget),
      span
    );
    assert.equal(resolveTargetElement(null), null);
  });

  it('performs zero elementsFromPoint, getComputedStyle, and getBoundingClientRect calls during pointer movement outside tables', () => {
    const env = createMockEnvironment();
    const editorEl = new MockElement('DIV');
    const paragraph = new MockElement('P');
    const sidebar = new MockElement('ASIDE');
    editorEl.appendChild(paragraph);
    env.body.appendChild(editorEl);
    env.body.appendChild(sidebar);
    const proseText = new MockTextNode(paragraph);

    let hover: HoverState | null = null;
    let setHoverCalls = 0;

    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
        setHoverCalls += 1;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    for (let i = 0; i < 100; i++) {
      const target =
        i % 3 === 0 ? paragraph : i % 3 === 1 ? proseText : sidebar;
      env.dispatchDoc('mousemove', {
        clientX: 20 + i,
        clientY: 20 + i,
        target,
      });
    }
    env.flushRaf();

    assert.equal(env.counts.elementsFromPoint, 0);
    assert.equal(env.counts.getComputedStyle, 0);
    assert.equal(env.counts.getBoundingClientRect, 0);
    assert.equal(env.counts.rafScheduled, 0);
    assert.equal(setHoverCalls, 0);
    assert.equal(hover, null);

    cleanup();
  });

  it('uses direct closest("td, th") fast path for elements and Text nodes without calling elementsFromPoint', () => {
    const env = createMockEnvironment();
    const { editorEl, cellsByRow } = env.buildTable(3, 3, { withThead: true });
    const headerCell = cellsByRow[0]![1]!;
    const bodyCell = cellsByRow[2]![2]!;
    const bodyCellText = new MockTextNode(bodyCell);

    let hover: HoverState | null = null;

    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    // Direct hit on <th> in <thead>
    env.dispatchDoc('mousemove', {
      clientX: 280,
      clientY: 120,
      target: headerCell,
    });
    env.flushRaf();

    assert.equal(env.counts.elementsFromPoint, 0);
    assert.equal(env.counts.querySelectorAllTr, 0);
    assert.ok(hover);
    assert.equal(hover.rowIndex, 0);
    assert.equal(hover.colIndex, 1);

    // Direct hit on Text node inside <td> in <tbody>
    env.dispatchDoc('mousemove', {
      clientX: 400,
      clientY: 200,
      target: bodyCellText,
    });
    env.flushRaf();

    assert.equal(env.counts.elementsFromPoint, 0);
    assert.equal(env.counts.querySelectorAllTr, 0);
    assert.equal(hover.rowIndex, 2);
    assert.equal(hover.colIndex, 2);

    cleanup();
  });

  it('coalesces rapid mousemove and scroll bursts into one requestAnimationFrame per frame', () => {
    const env = createMockEnvironment();
    const { editorEl, cellsByRow } = env.buildTable(5, 3, { withThead: true });
    const cellA = cellsByRow[1]![0]!;
    const cellB = cellsByRow[3]![2]!;

    let hover: HoverState | null = null;
    let setHoverCalls = 0;

    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
        setHoverCalls += 1;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    // Burst of 20 mousemove events in the same frame ending on cellB
    for (let i = 0; i < 19; i++) {
      env.dispatchDoc('mousemove', {
        clientX: 150 + i,
        clientY: 160,
        target: cellA,
      });
    }
    env.dispatchDoc('mousemove', {
      clientX: 390,
      clientY: 240,
      target: cellB,
    });

    assert.equal(env.counts.rafScheduled, 1);
    assert.equal(setHoverCalls, 0);

    env.flushRaf();
    assert.equal(setHoverCalls, 1);
    assert.equal(hover?.cell, cellB as unknown as HTMLTableCellElement);
    assert.equal(hover?.rowIndex, 3);
    assert.equal(hover?.colIndex, 2);

    // Burst of 30 scroll + resize events in the same frame
    const rectsBeforeScroll = env.counts.getBoundingClientRect;
    const stylesBeforeScroll = env.counts.getComputedStyle;
    const rafBeforeScroll = env.counts.rafScheduled;

    for (let i = 0; i < 25; i++) {
      env.dispatchDoc('scroll', {});
    }
    for (let i = 0; i < 5; i++) {
      env.dispatchWin('resize', {});
    }

    // Only 1 rAF scheduled, zero synchronous layout reads during the burst
    assert.equal(env.counts.rafScheduled - rafBeforeScroll, 1);
    assert.equal(env.counts.getBoundingClientRect - rectsBeforeScroll, 0);
    assert.equal(env.counts.getComputedStyle - stylesBeforeScroll, 0);

    env.flushRaf();
    // Exactly one frame's worth of geometry reads (cell + table + 1 overflow ancestor)
    assert.equal(env.counts.getBoundingClientRect - rectsBeforeScroll, 3);
    assert.equal(setHoverCalls, 2);

    cleanup();
  });

  it('reuses cached tableRect/clipRect on unchanged same-cell moves and recomputes full geometry when the cell shifts without scroll/resize', () => {
    const env = createMockEnvironment();
    const { editorEl, tableEl, cellsByRow } = env.buildTable(4, 3, {
      withThead: true,
    });
    // Cell (1, 1): top=140, left=220, right=340, bottom=180
    const cell = cellsByRow[1]![1]!;

    let hover: HoverState | null = null;
    let setHoverCalls = 0;
    let resetMenusCalls = 0;

    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
        setHoverCalls += 1;
      },
      resetMenus: () => {
        resetMenusCalls += 1;
      },
      doc: env.doc,
      win: env.win,
    });

    // Enter center of cell
    env.dispatchDoc('mousemove', { clientX: 280, clientY: 160, target: cell });
    env.flushRaf();
    assert.equal(setHoverCalls, 1);
    assert.equal(resetMenusCalls, 1);
    assert.equal(hover?.edgeZone, null);

    const rectsAfterEnter = env.counts.getBoundingClientRect;
    const stylesAfterEnter = env.counts.getComputedStyle;
    const efpAfterEnter = env.counts.elementsFromPoint;

    // 15 moves inside the center of the same cell -> 1 cellRect guard read per frame,
    // zero getComputedStyle/tableRect/elementsFromPoint calls, zero state updates
    for (let i = 0; i < 15; i++) {
      env.dispatchDoc('mousemove', {
        clientX: 250 + i * 2,
        clientY: 160,
        target: cell,
      });
      env.flushRaf();
    }

    assert.equal(env.counts.getBoundingClientRect, rectsAfterEnter + 15);
    assert.equal(env.counts.getComputedStyle, stylesAfterEnter);
    assert.equal(env.counts.elementsFromPoint, efpAfterEnter);
    assert.equal(setHoverCalls, 1);

    // Move near right edge (x = 336, distRight = 4 <= 10) -> edgeZone changes to 'right'
    // with only the single cellRect guard read and zero getComputedStyle calls
    env.dispatchDoc('mousemove', { clientX: 336, clientY: 160, target: cell });
    env.flushRaf();
    assert.equal(hover?.edgeZone, 'right');
    assert.equal(setHoverCalls, 2);
    assert.equal(resetMenusCalls, 1); // same-cell edge change must not reset menus
    assert.equal(env.counts.getBoundingClientRect, rectsAfterEnter + 16);
    assert.equal(env.counts.getComputedStyle, stylesAfterEnter);

    // Simulate a remote collab edit / image load / reflow shifting the table down by 60px
    // without firing any scroll or resize event
    cell.rect = makeRect({ top: 200, left: 220, width: 120, height: 40 });
    tableEl.rect = makeRect({ top: 160, left: 100, width: 360, height: 200 });

    const rectsBeforeShift = env.counts.getBoundingClientRect;
    const stylesBeforeShift = env.counts.getComputedStyle;

    env.dispatchDoc('mousemove', { clientX: 280, clientY: 220, target: cell });
    env.flushRaf();

    // Must detect the shifted cellRect and recompute tableRect + clipRect without double-reading cellRect
    assert.equal(setHoverCalls, 3);
    assert.equal(resetMenusCalls, 1); // still same cell: must not reset open menus
    assert.equal(hover?.cellRect.top, 200);
    assert.equal(hover?.tableRect.top, 160);
    assert.equal(hover?.edgeZone, null);
    assert.equal(env.counts.getBoundingClientRect - rectsBeforeShift, 3);
    assert.ok(env.counts.getComputedStyle > stylesBeforeShift);

    // Verify EDGE_HYSTERESIS_PX keeps 'right' when 'bottom' is within 2px at corner
    // distRight = 340 - 335 = 5, distBottom = 240 - 236 = 4 (diff = 1 <= 2)
    assert.equal(computeEdgeZone(cell.rect, 335, 236, 'right'), 'right');

    cleanup();
  });

  it('intentionally does not acquire hover when a pointer-capturing overlay (popover or drag ghost) covers a cell with no active hover', () => {
    const env = createMockEnvironment();
    const { editorEl, cellsByRow } = env.buildTable(2, 2, { withThead: true });
    const cellA = cellsByRow[0]![0]!;
    const openPopover = new MockElement('DIV');
    const dragGhost = new MockElement('DIV');
    env.body.appendChild(openPopover);
    env.body.appendChild(dragGhost);

    let hover: HoverState | null = null;
    let setHoverCalls = 0;

    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
        setHoverCalls += 1;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    // Even if elementsFromPoint would return cellA beneath the popover/drag ghost,
    // hover is intentionally not acquired when no hover is active so moves over
    // non-table UI do zero hit-testing and zero rAF scheduling.
    env.setElementsFromPoint([
      openPopover as unknown as Element,
      cellA as unknown as Element,
    ]);
    env.dispatchDoc('mousemove', {
      clientX: 150,
      clientY: 120,
      target: openPopover,
    });
    env.flushRaf();

    env.setElementsFromPoint([
      dragGhost as unknown as Element,
      cellA as unknown as Element,
    ]);
    env.dispatchDoc('mousemove', {
      clientX: 155,
      clientY: 122,
      target: dragGhost,
    });
    env.flushRaf();

    assert.equal(hover, null);
    assert.equal(setHoverCalls, 0);
    assert.equal(env.counts.elementsFromPoint, 0);
    assert.equal(env.counts.rafScheduled, 0);
    assert.equal(env.counts.getBoundingClientRect, 0);
    assert.equal(env.counts.getComputedStyle, 0);

    cleanup();
  });

  it('uses elementsFromPoint only as a narrow fallback for overlays during active hover and preserves control/reach retention', () => {
    const env = createMockEnvironment();
    const { editorEl, cellsByRow } = env.buildTable(2, 2, { withThead: true });
    const cellA = cellsByRow[0]![0]!; // top=100, left=100, right=220, bottom=140
    const cellB = cellsByRow[1]![1]!;
    const containerEl = new MockElement('DIV');
    const handleBtn = new MockElement('BUTTON');
    containerEl.appendChild(handleBtn);
    const overlay = new MockElement('DIV');
    env.body.appendChild(containerEl);
    env.body.appendChild(overlay);

    let hover: HoverState | null = null;
    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => containerEl as unknown as HTMLElement,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    // Enter cellA directly
    env.dispatchDoc('mousemove', { clientX: 150, clientY: 120, target: cellA });
    env.flushRaf();
    assert.equal(hover?.cell, cellA as unknown as HTMLTableCellElement);
    assert.equal(env.counts.elementsFromPoint, 0);

    // Moving over controls container returns early without rAF or elementsFromPoint
    const rafBeforeControls = env.counts.rafScheduled;
    env.dispatchDoc('mousemove', {
      clientX: 85,
      clientY: 120,
      target: handleBtn,
    });
    env.flushRaf();
    assert.equal(env.counts.rafScheduled, rafBeforeControls);
    assert.equal(env.counts.elementsFromPoint, 0);
    assert.equal(hover?.cell, cellA as unknown as HTMLTableCellElement);

    // Moving over an overlay obscuring cellB uses narrow elementsFromPoint fallback
    env.setElementsFromPoint([
      overlay as unknown as Element,
      cellB as unknown as Element,
    ]);
    env.dispatchDoc('mousemove', {
      clientX: 260,
      clientY: 160,
      target: overlay,
    });
    env.flushRaf();
    assert.equal(env.counts.elementsFromPoint, 1);
    assert.equal(hover?.cell, cellB as unknown as HTMLTableCellElement);

    // Moving into HANDLE_REACH_PX buffer (top reach: y = 85 is within 32px above table top 100)
    env.setElementsFromPoint([env.body as unknown as Element]);
    env.dispatchDoc('mousemove', {
      clientX: 150,
      clientY: 85,
      target: env.body,
    });
    env.flushRaf();
    assert.equal(hover?.cell, cellB as unknown as HTMLTableCellElement);

    // Moving far away clears hover
    env.dispatchDoc('mousemove', {
      clientX: 10,
      clientY: 10,
      target: env.body,
    });
    env.flushRaf();
    assert.equal(hover, null);

    cleanup();
  });

  it('matches rowIndex/cellIndex across thead and tbody and guards detached nodes', () => {
    const env = createMockEnvironment();
    const { editorEl, tableEl, rows, cellsByRow } = env.buildTable(4, 3, {
      withThead: true,
    });

    // Verify rowIndex and cellIndex match querySelectorAll('tr') / children indices
    const allRows = tableEl.querySelectorAll('tr');
    for (let r = 0; r < rows.length; r++) {
      assert.equal(rows[r]!.rowIndex, allRows.indexOf(rows[r]!));
      for (let c = 0; c < cellsByRow[r]!.length; c++) {
        const cell = cellsByRow[r]![c]!;
        assert.equal(cell.cellIndex, rows[r]!.children.indexOf(cell));
      }
    }

    let hover: HoverState | null = null;
    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    // Detached cell (isConnected = false) scheduled before rAF runs is ignored
    const cell = cellsByRow[2]![1]!;
    env.dispatchDoc('mousemove', { clientX: 250, clientY: 200, target: cell });
    cell.isConnected = false;
    env.flushRaf();
    assert.equal(hover, null);

    // Detached rowIndex/cellIndex (-1) is ignored
    const detachedCell = new MockElement('TD');
    const detachedRow = new MockElement('TR');
    detachedRow.rowIndex = -1;
    detachedCell.cellIndex = -1;
    detachedRow.appendChild(detachedCell);
    tableEl.appendChild(detachedRow);
    env.dispatchDoc('mousemove', {
      clientX: 250,
      clientY: 200,
      target: detachedCell,
    });
    env.flushRaf();
    assert.equal(hover, null);

    cleanup();
  });

  it('attaches passive listeners and cancels pending rAFs on cleanup', () => {
    const env = createMockEnvironment();
    const { editorEl, cellsByRow } = env.buildTable(2, 2, { withThead: true });
    const cell = cellsByRow[0]![0]!;

    let hover: HoverState | null = null;
    const cleanup = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hover,
      setHover: (next) => {
        hover = next;
      },
      resetMenus: () => {},
      doc: env.doc,
      win: env.win,
    });

    const moveListener = env.docListeners.find((l) => l.type === 'mousemove');
    const scrollListener = env.docListeners.find((l) => l.type === 'scroll');
    const resizeListener = env.winListeners.find((l) => l.type === 'resize');

    assert.deepEqual(moveListener?.options, { passive: true });
    assert.deepEqual(scrollListener?.options, { capture: true, passive: true });
    assert.deepEqual(resizeListener?.options, { passive: true });

    // Enter a cell so hover is active, then queue both a move rAF and a scroll rAF
    env.dispatchDoc('mousemove', { clientX: 150, clientY: 120, target: cell });
    env.flushRaf();
    assert.ok(hover);

    env.dispatchDoc('mousemove', { clientX: 155, clientY: 120, target: cell });
    env.dispatchDoc('scroll', {});
    assert.equal(env.pendingRafs.size, 2);

    // Cleanup must cancel both pending rAFs and remove all listeners
    cleanup();
    assert.equal(env.pendingRafs.size, 0);
    assert.equal(env.canceledRafIds.length, 2);
    assert.equal(env.docListeners.length, 0);
    assert.equal(env.winListeners.length, 0);
  });

  it('dramatically reduces layout and hit-test calls compared to legacy unthrottled handler on table-free pages and multi-row tables', () => {
    // 1) Table-free page: 50 pointer moves over prose
    const envFree = createMockEnvironment();
    const editorFree = new MockElement('DIV');
    const para = new MockElement('P');
    editorFree.appendChild(para);
    envFree.body.appendChild(editorFree);

    let hoverFree: HoverState | null = null;
    const cleanupFree = attachTableHoverListeners({
      getEditorEl: () => editorFree as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hoverFree,
      setHover: (next) => {
        hoverFree = next;
      },
      resetMenus: () => {},
      doc: envFree.doc,
      win: envFree.win,
    });

    const freeMoves = 50;
    for (let i = 0; i < freeMoves; i++) {
      envFree.dispatchDoc('mousemove', {
        clientX: 100 + i,
        clientY: 100,
        target: para,
      });
      envFree.flushRaf();
    }
    cleanupFree();

    // Legacy called elementsFromPoint on every mousemove (50 calls)
    const legacyTableFreeHits = freeMoves;
    const optimizedTableFreeHits =
      envFree.counts.elementsFromPoint +
      envFree.counts.getComputedStyle +
      envFree.counts.getBoundingClientRect;
    assert.equal(optimizedTableFreeHits, 0);
    assert.ok(optimizedTableFreeHits < legacyTableFreeHits);

    // 2) Multi-row table (50 rows x 4 cols): 30 same-cell moves across 10 frames + 20 scroll events in 2 frames
    const envTable = createMockEnvironment();
    const { editorEl, cellsByRow } = envTable.buildTable(50, 4, {
      withThead: true,
    });
    const targetCell = cellsByRow[5]![2]!;

    let hoverTable: HoverState | null = null;
    const cleanupTable = attachTableHoverListeners({
      getEditorEl: () => editorEl as unknown as HTMLElement,
      getContainerEl: () => null,
      getHover: () => hoverTable,
      setHover: (next) => {
        hoverTable = next;
      },
      resetMenus: () => {},
      doc: envTable.doc,
      win: envTable.win,
    });

    for (let frame = 0; frame < 10; frame++) {
      for (let m = 0; m < 3; m++) {
        envTable.dispatchDoc('mousemove', {
          clientX: 380 + frame,
          clientY: 320,
          target: targetCell,
        });
      }
      envTable.flushRaf();
    }

    for (let frame = 0; frame < 2; frame++) {
      for (let s = 0; s < 10; s++) {
        envTable.dispatchDoc('scroll', {});
      }
      envTable.flushRaf();
    }
    cleanupTable();

    // Legacy counts for 30 mousemoves + 20 scrolls:
    // - elementsFromPoint: 30
    // - querySelectorAll('tr'): 30
    // - getBoundingClientRect: 30 * 3 + 20 * 3 = 150
    // - getComputedStyle: 30 * 2 + 20 * 2 = 100
    assert.equal(envTable.counts.elementsFromPoint, 0);
    assert.equal(envTable.counts.querySelectorAllTr, 0);
    // Optimized: 1 cell entry (3 rects) + 9 same-cell guard reads (9 rects) + 2 coalesced scroll frames (6 rects) = 18 total rect reads vs 150 legacy
    assert.equal(envTable.counts.getBoundingClientRect, 18);
    // Optimized: 1 cell entry + 2 coalesced scroll frames = 3 ancestor walks (2 ancestors each = 6) vs 100 legacy
    assert.equal(envTable.counts.getComputedStyle, 6);
  });
});
