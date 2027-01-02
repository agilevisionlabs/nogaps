'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { commandsCtx, editorViewCtx } from '@milkdown/core';
import { useInstance } from '@milkdown/react';
import {
  addColAfterCommand,
  addColBeforeCommand,
  addRowAfterCommand,
  addRowBeforeCommand,
  deleteSelectedCellsCommand,
  selectColCommand,
  selectRowCommand,
} from '@milkdown/preset-gfm';
import { TextSelection } from '@milkdown/prose/state';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  computeAnchoredOverlayPosition,
  type OverlayPlacement,
  type OverlayRect,
  type OverlaySize,
} from './overlay-positioning';
import { useOverlayDismiss } from './use-overlay-dismiss';

interface Props {
  editable: boolean;
}

interface ActiveTableState {
  cell: HTMLElement;
  cellRect: OverlayRect;
  tableRect: OverlayRect;
  clipRect: OverlayRect;
  rowIndex: number;
  colIndex: number;
}

interface PositionedOverlay {
  left: number;
  top: number;
  placement: OverlayPlacement;
}

const DEFAULT_BAR_SIZE: OverlaySize = { width: 280, height: 38 };
const DEFAULT_MENU_SIZE: OverlaySize = { width: 184, height: 120 };

function toOverlayRect(rect: DOMRect): OverlayRect {
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
  };
}

function getVisibleClipRect(tableEl: HTMLElement): OverlayRect {
  let top = 0;
  let left = 0;
  let right = window.innerWidth;
  let bottom = window.innerHeight;

  let parent = tableEl.parentElement;
  while (
    parent &&
    parent !== document.body &&
    parent !== document.documentElement
  ) {
    const style = window.getComputedStyle(parent);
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

function findCellFromNode(
  node: Node | null,
  editorEl: HTMLElement
): HTMLElement | null {
  if (!node) return null;
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as HTMLElement)
      : node.parentElement;
  if (!element) return null;
  const cell = element.closest('td, th') as HTMLElement | null;
  if (!cell || !editorEl.contains(cell)) return null;
  return cell;
}

function buildActiveTableState(cell: HTMLElement): ActiveTableState | null {
  if (!cell.isConnected) return null;
  const rowEl = cell.closest('tr') as HTMLTableRowElement | null;
  const tableEl = cell.closest('table');
  if (!rowEl || !tableEl) return null;

  const allRows = Array.from(
    tableEl.querySelectorAll('tr')
  ) as HTMLTableRowElement[];
  const rowIndex = allRows.indexOf(rowEl);
  const colIndex = Array.from(rowEl.children).indexOf(cell);
  if (rowIndex < 0 || colIndex < 0) return null;

  const cellRect = toOverlayRect(cell.getBoundingClientRect());
  const tableRect = toOverlayRect(tableEl.getBoundingClientRect());
  const clipRect = getVisibleClipRect(tableEl);

  if (
    cellRect.bottom < clipRect.top ||
    cellRect.top > clipRect.bottom ||
    cellRect.right < clipRect.left ||
    cellRect.left > clipRect.right
  ) {
    return null;
  }

  return {
    cell,
    cellRect,
    tableRect,
    clipRect,
    rowIndex,
    colIndex,
  };
}

function isSameTableState(
  prev: ActiveTableState | null,
  next: ActiveTableState
): boolean {
  if (!prev) return false;
  return (
    prev.cell === next.cell &&
    prev.rowIndex === next.rowIndex &&
    prev.colIndex === next.colIndex &&
    prev.cellRect.left === next.cellRect.left &&
    prev.cellRect.top === next.cellRect.top &&
    prev.cellRect.right === next.cellRect.right &&
    prev.cellRect.bottom === next.cellRect.bottom &&
    prev.tableRect.left === next.tableRect.left &&
    prev.tableRect.top === next.tableRect.top &&
    prev.tableRect.right === next.tableRect.right &&
    prev.tableRect.bottom === next.tableRect.bottom &&
    prev.clipRect.top === next.clipRect.top &&
    prev.clipRect.left === next.clipRect.left &&
    prev.clipRect.right === next.clipRect.right &&
    prev.clipRect.bottom === next.clipRect.bottom
  );
}

function getBarAnchorRect(state: ActiveTableState): OverlayRect {
  const { tableRect, cellRect, clipRect } = state;
  if (tableRect.top >= clipRect.top) {
    return {
      top: tableRect.top,
      bottom: Math.min(tableRect.bottom, clipRect.bottom),
      left: Math.max(tableRect.left, clipRect.left),
      right: Math.min(tableRect.right, clipRect.right),
    };
  }
  return {
    top: Math.max(cellRect.top, clipRect.top),
    bottom: Math.min(cellRect.bottom, clipRect.bottom),
    left: Math.max(cellRect.left, clipRect.left),
    right: Math.min(cellRect.right, clipRect.right),
  };
}

function isSelectionInsideCell(view: any, cell: HTMLElement): boolean {
  try {
    const domAt = view.domAtPos(view.state.selection.from);
    const node = domAt?.node as Node | null;
    if (!node) return false;
    const el =
      node.nodeType === Node.ELEMENT_NODE
        ? (node as HTMLElement)
        : node.parentElement;
    return Boolean(el && cell.contains(el));
  } catch {
    return false;
  }
}

function ensureSelectionInCell(
  view: any,
  cell: HTMLElement
): { pos: number } | null {
  if (isSelectionInsideCell(view, cell)) {
    return { pos: view.state.selection.from };
  }
  const rect = cell.getBoundingClientRect();
  const coords = view.posAtCoords({
    left: rect.left + 5,
    top: rect.top + 5,
  });
  if (!coords) return null;
  const tr = view.state.tr.setSelection(
    TextSelection.near(view.state.doc.resolve(coords.inside))
  );
  view.dispatch(tr);
  return { pos: coords.inside };
}

export function TableHoverControls({ editable }: Props) {
  const [active, setActive] = useState<ActiveTableState | null>(null);
  const activeRef = useRef<ActiveTableState | null>(null);
  const selectedCellRef = useRef<HTMLElement | null>(null);
  const hoveredCellRef = useRef<HTMLElement | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const rowBtnRef = useRef<HTMLButtonElement | null>(null);
  const colBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [openMenu, setOpenMenu] = useState<'row' | 'col' | null>(null);
  const [deletePreview, setDeletePreview] = useState<'row' | 'col' | null>(
    null
  );
  const [barPos, setBarPos] = useState<PositionedOverlay | null>(null);
  const [menuPos, setMenuPos] = useState<PositionedOverlay | null>(null);

  const [, getInstance] = useInstance();

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  const dismissMenu = useCallback(() => {
    setOpenMenu(null);
    setDeletePreview(null);
  }, []);

  useOverlayDismiss({
    enabled: editable && openMenu !== null,
    containerRefs: [menuRef, rowBtnRef, colBtnRef],
    onDismiss: dismissMenu,
  });

  useEffect(() => {
    if (!editable) {
      selectedCellRef.current = null;
      hoveredCellRef.current = null;
      setActive(null);
      setOpenMenu(null);
      setDeletePreview(null);
      return;
    }

    let editorEl: HTMLElement | null = null;
    let editorView: any = null;

    const resolveEditor = () => {
      if (editorEl && editorEl.isConnected && editorView) return;
      const editor = getInstance();
      if (!editor) return;
      try {
        editor.action((ctx: any) => {
          const view = ctx.get(editorViewCtx);
          editorView = view;
          editorEl = view.dom as HTMLElement;
        });
      } catch {
        // Editor not ready yet
      }
    };

    const syncActiveFromRefs = () => {
      const targetCell = selectedCellRef.current ?? hoveredCellRef.current;
      if (!targetCell) {
        if (activeRef.current) {
          setActive(null);
          setOpenMenu(null);
          setDeletePreview(null);
        }
        return;
      }

      const next = buildActiveTableState(targetCell);
      if (!next) {
        if (selectedCellRef.current === targetCell) {
          selectedCellRef.current = null;
        }
        if (hoveredCellRef.current === targetCell) {
          hoveredCellRef.current = null;
        }
        setActive(null);
        setOpenMenu(null);
        setDeletePreview(null);
        return;
      }

      const prev = activeRef.current;
      if (isSameTableState(prev, next)) {
        return;
      }

      const sameCell = prev && prev.cell === next.cell;
      setActive(next);
      if (!sameCell) {
        setOpenMenu(null);
        setDeletePreview(null);
      }
    };

    const resolveCellFromSelection = (): HTMLElement | null => {
      resolveEditor();
      if (!editorEl) return null;

      const domSelection = window.getSelection();
      if (domSelection && domSelection.rangeCount > 0) {
        const fromDom = findCellFromNode(domSelection.anchorNode, editorEl);
        if (fromDom) return fromDom;
      }

      const fromActive = findCellFromNode(document.activeElement, editorEl);
      if (fromActive) return fromActive;

      if (editorView?.state?.selection) {
        try {
          const domAt = editorView.domAtPos(editorView.state.selection.from);
          const fromPm = findCellFromNode(domAt?.node ?? null, editorEl);
          if (fromPm) return fromPm;
        } catch {
          // Ignore transient pos resolution errors during doc updates
        }
      }

      return null;
    };

    const handleSelectionOrFocus = () => {
      const activeElement = document.activeElement;
      if (
        activeElement &&
        containerRef.current &&
        containerRef.current.contains(activeElement)
      ) {
        return;
      }
      selectedCellRef.current = resolveCellFromSelection();
      syncActiveFromRefs();
    };

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) {
        return;
      }

      resolveEditor();
      if (!editorEl) return;

      const cell = findCellFromNode(target, editorEl);
      selectedCellRef.current = cell;
      if (!cell) {
        hoveredCellRef.current = null;
      }
      syncActiveFromRefs();
    };

    const handlePointerMove = (event: PointerEvent) => {
      // Touch and pen interactions are driven by selection/pointerdown.
      if (event.pointerType !== 'mouse') return;
      // When a table cell is actively selected/focused, keep the bar anchored to it.
      if (selectedCellRef.current && selectedCellRef.current.isConnected) {
        return;
      }

      resolveEditor();
      if (!editorEl) return;

      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) {
        return;
      }

      const cell = findCellFromNode(target, editorEl);
      if (cell) {
        hoveredCellRef.current = cell;
        syncActiveFromRefs();
      } else if (hoveredCellRef.current) {
        hoveredCellRef.current = null;
        syncActiveFromRefs();
      }
    };

    const handleScrollOrResize = () => {
      if (!activeRef.current) return;
      syncActiveFromRefs();
    };

    document.addEventListener('selectionchange', handleSelectionOrFocus);
    document.addEventListener('focusin', handleSelectionOrFocus);
    document.addEventListener('keyup', handleSelectionOrFocus);
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);

    // Pick up any pre-existing selection in a table cell on mount.
    handleSelectionOrFocus();

    return () => {
      document.removeEventListener('selectionchange', handleSelectionOrFocus);
      document.removeEventListener('focusin', handleSelectionOrFocus);
      document.removeEventListener('keyup', handleSelectionOrFocus);
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [editable, getInstance]);

  useLayoutEffect(() => {
    if (!editable || !active) {
      setBarPos(null);
      return;
    }

    const rect = barRef.current?.getBoundingClientRect();
    const size: OverlaySize = {
      width: rect && rect.width > 0 ? rect.width : DEFAULT_BAR_SIZE.width,
      height: rect && rect.height > 0 ? rect.height : DEFAULT_BAR_SIZE.height,
    };

    setBarPos(
      computeAnchoredOverlayPosition(getBarAnchorRect(active), size, {
        preferredPlacement: 'top',
        align: 'start',
        offset: 8,
        margin: 12,
      })
    );
  }, [editable, active]);

  useLayoutEffect(() => {
    if (!editable || !active || !openMenu) {
      setMenuPos(null);
      return;
    }

    const triggerEl =
      openMenu === 'row' ? rowBtnRef.current : colBtnRef.current;
    if (!triggerEl) {
      setMenuPos(null);
      return;
    }

    const triggerRect = toOverlayRect(triggerEl.getBoundingClientRect());
    const menuRect = menuRef.current?.getBoundingClientRect();
    const size: OverlaySize = {
      width:
        menuRect && menuRect.width > 0
          ? menuRect.width
          : DEFAULT_MENU_SIZE.width,
      height:
        menuRect && menuRect.height > 0
          ? menuRect.height
          : DEFAULT_MENU_SIZE.height,
    };

    setMenuPos(
      computeAnchoredOverlayPosition(triggerRect, size, {
        preferredPlacement: 'bottom',
        align: 'start',
        offset: 6,
        margin: 12,
      })
    );
  }, [editable, active, openMenu, barPos]);

  const runAdd = useCallback(
    (commandKey: any) => {
      const state = activeRef.current;
      if (!state) return;
      const editor = getInstance();
      if (!editor) return;
      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const commands = ctx.get(commandsCtx);
        if (!ensureSelectionInCell(view, state.cell)) return;
        commands.call(commandKey);
        view.focus();
      });
    },
    [getInstance]
  );

  const runDelete = useCallback(
    (axis: 'row' | 'col') => {
      const state = activeRef.current;
      if (!state) return;
      const editor = getInstance();
      if (!editor) return;

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const commands = ctx.get(commandsCtx);
        const placed = ensureSelectionInCell(view, state.cell);
        if (!placed) return;
        if (axis === 'row') {
          commands.call(selectRowCommand.key, {
            index: state.rowIndex,
            pos: placed.pos,
          });
        } else {
          commands.call(selectColCommand.key, {
            index: state.colIndex,
            pos: placed.pos,
          });
        }
        commands.call(deleteSelectedCellsCommand.key);
        view.focus();
      });

      selectedCellRef.current = null;
      hoveredCellRef.current = null;
      setActive(null);
      setOpenMenu(null);
      setDeletePreview(null);
    },
    [getInstance]
  );

  if (!editable || !active) return null;
  if (typeof document === 'undefined') return null;

  const { cellRect, tableRect, clipRect } = active;

  const stop = (event: React.SyntheticEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const tableTop = Math.max(tableRect.top, clipRect.top);
  const tableBottom = Math.min(tableRect.bottom, clipRect.bottom);
  const tableLeft = Math.max(tableRect.left, clipRect.left);
  const tableRight = Math.min(tableRect.right, clipRect.right);
  const tableWidth = Math.max(0, tableRight - tableLeft);
  const tableHeight = Math.max(0, tableBottom - tableTop);

  const rowEl = active.cell.closest('tr') as HTMLElement | null;
  const rowClientRect = rowEl
    ? toOverlayRect(rowEl.getBoundingClientRect())
    : cellRect;
  const rowTop = Math.max(rowClientRect.top, clipRect.top);
  const rowBottom = Math.min(rowClientRect.bottom, clipRect.bottom);
  const rowHeight = Math.max(0, rowBottom - rowTop);

  const resolvedBarPos =
    barPos ??
    computeAnchoredOverlayPosition(getBarAnchorRect(active), DEFAULT_BAR_SIZE, {
      preferredPlacement: 'top',
      align: 'start',
      offset: 8,
      margin: 12,
    });

  return createPortal(
    <div
      ref={containerRef}
      className="milkdown-table-hover-controls"
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        zIndex: 35,
      }}
    >
      {/* Delete preview overlay — shown while hovering/focusing "Delete row/column" */}
      {deletePreview === 'row' ? (
        <div
          className="milkdown-table-delete-preview"
          style={{
            position: 'fixed',
            top: rowTop,
            left: tableLeft,
            width: tableWidth,
            height: rowHeight,
            pointerEvents: 'none',
          }}
        />
      ) : null}
      {deletePreview === 'col' ? (
        <div
          className="milkdown-table-delete-preview"
          style={{
            position: 'fixed',
            top: tableTop,
            left: cellRect.left,
            width: Math.max(0, cellRect.right - cellRect.left),
            height: tableHeight,
            pointerEvents: 'none',
          }}
        />
      ) : null}

      {/* Unified selection-driven floating table action bar */}
      <div
        ref={barRef}
        role="toolbar"
        aria-label="Table controls"
        className="milkdown-table-action-bar"
        data-placement={resolvedBarPos.placement}
        onMouseDown={stop}
        style={{
          position: 'fixed',
          left: resolvedBarPos.left,
          top: resolvedBarPos.top,
          pointerEvents: 'auto',
        }}
      >
        <button
          ref={rowBtnRef}
          type="button"
          className="milkdown-table-bar-button"
          aria-label="Row options"
          aria-haspopup="menu"
          aria-expanded={openMenu === 'row'}
          data-active={openMenu === 'row' ? 'true' : 'false'}
          onMouseDown={stop}
          onClick={(event) => {
            stop(event);
            setOpenMenu((prev) => (prev === 'row' ? null : 'row'));
            setDeletePreview(null);
          }}
        >
          <span>Row</span>
          <ChevronDown size={14} className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <button
          ref={colBtnRef}
          type="button"
          className="milkdown-table-bar-button"
          aria-label="Column options"
          aria-haspopup="menu"
          aria-expanded={openMenu === 'col'}
          data-active={openMenu === 'col' ? 'true' : 'false'}
          onMouseDown={stop}
          onClick={(event) => {
            stop(event);
            setOpenMenu((prev) => (prev === 'col' ? null : 'col'));
            setDeletePreview(null);
          }}
        >
          <span>Column</span>
          <ChevronDown size={14} className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <div className="milkdown-table-bar-separator" aria-hidden="true" />

        <button
          type="button"
          className="milkdown-table-bar-button"
          aria-label="Add row"
          title="Insert row below"
          onMouseDown={stop}
          onClick={(event) => {
            stop(event);
            setOpenMenu(null);
            runAdd(addRowAfterCommand.key);
          }}
        >
          <Plus size={12} className="h-3 w-3" aria-hidden="true" />
          <span>Row</span>
        </button>

        <button
          type="button"
          className="milkdown-table-bar-button"
          aria-label="Add column"
          title="Insert column right"
          onMouseDown={stop}
          onClick={(event) => {
            stop(event);
            setOpenMenu(null);
            runAdd(addColAfterCommand.key);
          }}
        >
          <Plus size={12} className="h-3 w-3" aria-hidden="true" />
          <span>Col</span>
        </button>
      </div>

      {/* Clamped Row dropdown menu */}
      {openMenu === 'row' ? (
        <div
          ref={menuRef}
          role="menu"
          tabIndex={-1}
          aria-label="Row actions"
          className="milkdown-table-menu-popup"
          data-placement={menuPos?.placement ?? 'bottom'}
          onMouseDown={stop}
          style={{
            position: 'fixed',
            left: menuPos?.left ?? resolvedBarPos.left,
            top: menuPos?.top ?? resolvedBarPos.top + 44,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="milkdown-table-menu-item"
            onMouseDown={stop}
            onClick={(event) => {
              stop(event);
              runAdd(addRowBeforeCommand.key);
              setOpenMenu(null);
            }}
          >
            <ArrowUp size={14} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Insert row above</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="milkdown-table-menu-item"
            onMouseDown={stop}
            onClick={(event) => {
              stop(event);
              runAdd(addRowAfterCommand.key);
              setOpenMenu(null);
            }}
          >
            <ArrowDown size={14} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Insert row below</span>
          </button>
          <div className="milkdown-table-menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="milkdown-table-menu-item milkdown-table-menu-item-danger"
            onMouseDown={stop}
            onMouseEnter={() => setDeletePreview('row')}
            onMouseLeave={() => setDeletePreview(null)}
            onFocus={() => setDeletePreview('row')}
            onBlur={() => setDeletePreview(null)}
            onClick={(event) => {
              stop(event);
              runDelete('row');
            }}
          >
            <Trash2 size={14} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete row</span>
          </button>
        </div>
      ) : null}

      {/* Clamped Column dropdown menu */}
      {openMenu === 'col' ? (
        <div
          ref={menuRef}
          role="menu"
          tabIndex={-1}
          aria-label="Column actions"
          className="milkdown-table-menu-popup"
          data-placement={menuPos?.placement ?? 'bottom'}
          onMouseDown={stop}
          style={{
            position: 'fixed',
            left: menuPos?.left ?? resolvedBarPos.left,
            top: menuPos?.top ?? resolvedBarPos.top + 44,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="milkdown-table-menu-item"
            onMouseDown={stop}
            onClick={(event) => {
              stop(event);
              runAdd(addColBeforeCommand.key);
              setOpenMenu(null);
            }}
          >
            <ArrowLeft size={14} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Insert column left</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="milkdown-table-menu-item"
            onMouseDown={stop}
            onClick={(event) => {
              stop(event);
              runAdd(addColAfterCommand.key);
              setOpenMenu(null);
            }}
          >
            <ArrowRight size={14} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Insert column right</span>
          </button>
          <div className="milkdown-table-menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="milkdown-table-menu-item milkdown-table-menu-item-danger"
            onMouseDown={stop}
            onMouseEnter={() => setDeletePreview('col')}
            onMouseLeave={() => setDeletePreview(null)}
            onFocus={() => setDeletePreview('col')}
            onBlur={() => setDeletePreview(null)}
            onClick={(event) => {
              stop(event);
              runDelete('col');
            }}
          >
            <Trash2 size={14} className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete column</span>
          </button>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
