export type EdgeZone = 'right' | 'left' | 'bottom' | 'top' | null;

export interface ClipRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface HoverState {
  cell: HTMLTableCellElement;
  cellRect: DOMRect;
  tableRect: DOMRect;
  clipRect: ClipRect;
  rowIndex: number;
  colIndex: number;
  edgeZone: EdgeZone;
}

const EDGE_ZONE_PX = 10;
const EDGE_HYSTERESIS_PX = 2;
// How far above / to the left of the table the cursor can stray while still
// "reaching" the row/column handles without us clearing the hover state.
const HANDLE_REACH_PX = 32;

export function resolveTargetElement(
  target: EventTarget | null
): Element | null {
  if (!target) return null;
  if (typeof (target as Element).closest === 'function') {
    return target as Element;
  }
  const parent = (target as Node).parentElement;
  if (parent && typeof parent.closest === 'function') {
    return parent;
  }
  return null;
}

export function computeEdgeZone(
  cellRect: Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom'>,
  clientX: number,
  clientY: number,
  prevEdgeZone: EdgeZone
): EdgeZone {
  const distRight = cellRect.right - clientX;
  const distLeft = clientX - cellRect.left;
  const distBottom = cellRect.bottom - clientY;
  const distTop = clientY - cellRect.top;
  // Pick the closest edge within EDGE_ZONE_PX. Detecting left/top as well
  // as right/bottom keeps the divider anchored to a single shared border
  // when the cursor slides across it — otherwise the divider would
  // disappear the moment the cursor crossed into the neighbouring cell.
  const candidates: Array<[EdgeZone, number]> = [];
  if (distRight >= 0 && distRight <= EDGE_ZONE_PX)
    candidates.push(['right', distRight]);
  if (distLeft >= 0 && distLeft <= EDGE_ZONE_PX)
    candidates.push(['left', distLeft]);
  if (distBottom >= 0 && distBottom <= EDGE_ZONE_PX)
    candidates.push(['bottom', distBottom]);
  if (distTop >= 0 && distTop <= EDGE_ZONE_PX)
    candidates.push(['top', distTop]);
  candidates.sort((a, b) => a[1] - b[1]);

  let edgeZone: EdgeZone = candidates[0]?.[0] ?? null;
  // Avoid 1px diagonal corner flicker by keeping the previous edge when
  // it is still within EDGE_HYSTERESIS_PX of the closest candidate.
  if (
    prevEdgeZone &&
    candidates.length > 1 &&
    candidates[0] &&
    prevEdgeZone !== candidates[0][0]
  ) {
    const prevCandidate = candidates.find(([zone]) => zone === prevEdgeZone);
    if (
      prevCandidate &&
      prevCandidate[1] - candidates[0][1] <= EDGE_HYSTERESIS_PX
    ) {
      edgeZone = prevCandidate[0];
    }
  }
  return edgeZone;
}

export function getVisibleClipRect(
  tableEl: HTMLElement,
  doc: Pick<Document, 'body' | 'documentElement'> = document,
  win: Pick<Window, 'innerWidth' | 'innerHeight' | 'getComputedStyle'> = window
): ClipRect {
  let top = 0;
  let left = 0;
  let right = win.innerWidth;
  let bottom = win.innerHeight;

  let parent = tableEl.parentElement;
  while (parent && parent !== doc.body && parent !== doc.documentElement) {
    const style = win.getComputedStyle(parent);
    const clipsX =
      style.overflowX === 'auto' ||
      style.overflowX === 'scroll' ||
      style.overflowX === 'hidden' ||
      style.overflowX === 'clip';
    const clipsY =
      style.overflowY === 'auto' ||
      style.overflowY === 'scroll' ||
      style.overflowY === 'hidden' ||
      style.overflowY === 'clip';
    if (clipsX || clipsY) {
      const rect = parent.getBoundingClientRect();
      if (clipsX) {
        left = Math.max(left, rect.left);
        right = Math.min(right, rect.right);
      }
      if (clipsY) {
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
      }
    }
    parent = parent.parentElement;
  }

  return { top, left, right, bottom };
}

export interface TableHoverControllerOptions {
  getEditorEl: () => HTMLElement | null;
  getContainerEl: () => HTMLElement | null;
  getHover: () => HoverState | null;
  setHover: (next: HoverState | null) => void;
  resetMenus: () => void;
  doc?: Pick<
    Document,
    | 'addEventListener'
    | 'removeEventListener'
    | 'elementsFromPoint'
    | 'body'
    | 'documentElement'
  >;
  win?: Pick<
    Window,
    | 'addEventListener'
    | 'removeEventListener'
    | 'requestAnimationFrame'
    | 'cancelAnimationFrame'
    | 'innerWidth'
    | 'innerHeight'
    | 'getComputedStyle'
  >;
}

export function attachTableHoverListeners({
  getEditorEl,
  getContainerEl,
  getHover,
  setHover,
  resetMenus,
  doc = document,
  win = window,
}: TableHoverControllerOptions): () => void {
  let editorEl: HTMLElement | null = null;
  let moveRafId: number | null = null;
  let scrollRafId: number | null = null;
  let pendingMove: {
    clientX: number;
    clientY: number;
    target: EventTarget | null;
  } | null = null;

  const resolveEditor = () => {
    if (editorEl && editorEl.isConnected) return;
    editorEl = getEditorEl();
  };

  const clearHover = () => {
    setHover(null);
    resetMenus();
  };

  const cancelPendingMove = () => {
    if (moveRafId !== null) {
      win.cancelAnimationFrame(moveRafId);
      moveRafId = null;
    }
    pendingMove = null;
  };

  const flushMouseMove = () => {
    moveRafId = null;
    const move = pendingMove;
    pendingMove = null;
    if (!move) return;

    resolveEditor();
    if (!editorEl) return;

    const prev = getHover();
    const containerEl = getContainerEl();
    const targetEl = resolveTargetElement(move.target);

    if (prev && containerEl && targetEl && containerEl.contains(targetEl)) {
      return;
    }

    let cell: HTMLTableCellElement | null = null;
    if (targetEl && targetEl.isConnected) {
      const candidate = targetEl.closest('td, th');
      if (candidate && editorEl.contains(candidate)) {
        cell = candidate as HTMLTableCellElement;
      }
    }

    if (!cell && !prev) {
      return;
    }

    // Narrow fallback: only use elementsFromPoint when an active hover may be
    // obscured by an overlay during a transition.
    if (!cell && prev) {
      const stack = doc.elementsFromPoint(move.clientX, move.clientY);
      let overControls = false;

      for (const el of stack) {
        if (!overControls && containerEl && containerEl.contains(el)) {
          overControls = true;
        }
        if (!cell) {
          const candidate = (el as HTMLElement).closest?.('td, th') ?? null;
          if (candidate && editorEl.contains(candidate)) {
            cell = candidate as HTMLTableCellElement;
          }
        }
      }

      if (overControls) return;
    }

    if (!cell) {
      // The cursor is outside any cell, but it may still be travelling from
      // a cell toward one of the row/column handles (which sit a few px
      // above / to the left of the table). Keep the current hover state
      // alive while we're inside that reach buffer so the handle does not
      // disappear out from under the user.
      if (prev) {
        if (prev.cell.isConnected) {
          const tableEl = prev.cell.closest('table') as HTMLElement | null;
          const tableRect = tableEl?.getBoundingClientRect() ?? null;
          if (tableRect) {
            const x = move.clientX;
            const y = move.clientY;
            const inTopReach =
              y >= tableRect.top - HANDLE_REACH_PX &&
              y < tableRect.top &&
              x >= tableRect.left - HANDLE_REACH_PX &&
              x <= tableRect.right;
            const inLeftReach =
              x >= tableRect.left - HANDLE_REACH_PX &&
              x < tableRect.left &&
              y >= tableRect.top - HANDLE_REACH_PX &&
              y <= tableRect.bottom;
            if (inTopReach || inLeftReach) return;
          }
        }
        clearHover();
      }
      return;
    }

    if (!cell.isConnected) return;

    const sameCell = Boolean(prev && prev.cell === cell);
    let cellRect: DOMRect | null = null;

    // Fast path for same-cell movement: re-read cellRect (a single layout read)
    // to detect shifts/reflows (e.g., remote collab edits above the table or
    // image loads) that move the table without firing scroll/resize. If
    // unchanged, reuse cached tableRect/clipRect and only update state when
    // edgeZone changes.
    if (sameCell && prev) {
      cellRect = cell.getBoundingClientRect();
      const rectUnchanged =
        prev.cellRect.top === cellRect.top &&
        prev.cellRect.left === cellRect.left &&
        prev.cellRect.width === cellRect.width &&
        prev.cellRect.height === cellRect.height;

      if (rectUnchanged) {
        const edgeZone = computeEdgeZone(
          cellRect,
          move.clientX,
          move.clientY,
          prev.edgeZone
        );
        if (edgeZone === prev.edgeZone) {
          return;
        }
        setHover({
          ...prev,
          edgeZone,
        });
        return;
      }
    }

    const rowEl = cell.closest('tr') as HTMLTableRowElement | null;
    const tableEl = cell.closest('table') as HTMLElement | null;
    if (!rowEl || !tableEl) return;

    const rowIndex = rowEl.rowIndex;
    const colIndex = cell.cellIndex;
    if (rowIndex < 0 || colIndex < 0) return;

    const resolvedCellRect = cellRect ?? cell.getBoundingClientRect();
    const edgeZone = computeEdgeZone(
      resolvedCellRect,
      move.clientX,
      move.clientY,
      prev?.edgeZone ?? null
    );

    const next: HoverState = {
      cell,
      cellRect: resolvedCellRect,
      tableRect: tableEl.getBoundingClientRect(),
      clipRect: getVisibleClipRect(tableEl, doc, win),
      rowIndex,
      colIndex,
      edgeZone,
    };

    setHover(next);
    if (!sameCell) {
      resetMenus();
    }
  };

  const handleMouseMove = (event: MouseEvent) => {
    const prev = getHover();
    const targetEl = resolveTargetElement(event.target);

    if (prev) {
      const containerEl = getContainerEl();
      if (containerEl && targetEl && containerEl.contains(targetEl)) {
        cancelPendingMove();
        return;
      }
    } else {
      const candidate = targetEl?.closest('td, th') ?? null;
      if (!candidate) {
        cancelPendingMove();
        return;
      }
      if (editorEl && editorEl.isConnected && !editorEl.contains(candidate)) {
        cancelPendingMove();
        return;
      }
    }

    pendingMove = {
      clientX: event.clientX,
      clientY: event.clientY,
      target: event.target,
    };

    if (moveRafId === null) {
      moveRafId = win.requestAnimationFrame(flushMouseMove);
    }
  };

  const flushScrollOrResize = () => {
    scrollRafId = null;
    const prev = getHover();
    if (!prev) return;
    if (!prev.cell.isConnected) {
      clearHover();
      return;
    }
    const tableEl = prev.cell.closest('table') as HTMLElement | null;
    if (!tableEl) {
      setHover(null);
      return;
    }
    const cellRect = prev.cell.getBoundingClientRect();
    const tableRect = tableEl.getBoundingClientRect();
    const clipRect = getVisibleClipRect(tableEl, doc, win);
    if (
      cellRect.bottom < clipRect.top ||
      cellRect.top > clipRect.bottom ||
      cellRect.right < clipRect.left ||
      cellRect.left > clipRect.right
    ) {
      clearHover();
      return;
    }
    setHover({
      ...prev,
      cellRect,
      tableRect,
      clipRect,
    });
  };

  const handleScrollOrResize = () => {
    if (!getHover()) return;
    if (scrollRafId !== null) return;
    scrollRafId = win.requestAnimationFrame(flushScrollOrResize);
  };

  const handleMouseDown = (event: MouseEvent) => {
    const containerEl = getContainerEl();
    if (!containerEl) return;
    if (containerEl.contains(event.target as Node)) return;
    resetMenus();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      resetMenus();
    }
  };

  doc.addEventListener('mousemove', handleMouseMove as EventListener, {
    passive: true,
  });
  doc.addEventListener('mousedown', handleMouseDown as EventListener);
  doc.addEventListener('keydown', handleKeyDown as EventListener);
  doc.addEventListener('scroll', handleScrollOrResize as EventListener, {
    capture: true,
    passive: true,
  });
  win.addEventListener('resize', handleScrollOrResize as EventListener, {
    passive: true,
  });

  return () => {
    cancelPendingMove();
    if (scrollRafId !== null) {
      win.cancelAnimationFrame(scrollRafId);
      scrollRafId = null;
    }
    doc.removeEventListener('mousemove', handleMouseMove as EventListener);
    doc.removeEventListener('mousedown', handleMouseDown as EventListener);
    doc.removeEventListener('keydown', handleKeyDown as EventListener);
    doc.removeEventListener('scroll', handleScrollOrResize as EventListener, {
      capture: true,
    });
    win.removeEventListener('resize', handleScrollOrResize as EventListener);
  };
}
