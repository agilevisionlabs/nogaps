'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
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
  attachTableHoverListeners,
  getVisibleClipRect,
  type EdgeZone,
  type HoverState,
} from './table-hover-controller';

interface Props {
  editable: boolean;
}

const HANDLE_SIZE_PX = 24;
const HANDLE_HALF_PX = HANDLE_SIZE_PX / 2;
// Offset outside the table border so 24x24px row/column handles sit 28px
// center-to-center from first-column / first-row edge add handles (>= 24px).
const HANDLE_OFFSET_PX = 40;
export function TableHoverControls({ editable }: Props) {
  const [hover, setHover] = useState<HoverState | null>(null);
  const hoverRef = useRef<HoverState | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rowMenuRef = useRef<HTMLDivElement | null>(null);
  const colMenuRef = useRef<HTMLDivElement | null>(null);
  const dismissedCellRef = useRef<HTMLElement | null>(null);
  const [rowMenu, setRowMenu] = useState(false);
  const [colMenu, setColMenu] = useState(false);
  const [deletePreview, setDeletePreview] = useState<'row' | 'col' | null>(
    null
  );
  const rowMenuId = useId();
  const colMenuId = useId();
  const [, getInstance] = useInstance();

  useEffect(() => {
    hoverRef.current = hover;
  }, [hover]);

  const buildHoverStateForCell = useCallback(
    (cell: HTMLTableCellElement, edgeZone: EdgeZone): HoverState | null => {
      const rowEl = cell.closest('tr') as HTMLTableRowElement | null;
      const tableEl = cell.closest('table');
      if (!rowEl || !tableEl) return null;

      const allRows = Array.from(
        tableEl.querySelectorAll('tr')
      ) as HTMLTableRowElement[];
      const rowIndex = allRows.indexOf(rowEl);
      const colIndex = Array.from(rowEl.children).indexOf(cell);
      if (rowIndex < 0 || colIndex < 0) return null;

      return {
        cell,
        cellRect: cell.getBoundingClientRect(),
        tableRect: tableEl.getBoundingClientRect(),
        clipRect: getVisibleClipRect(tableEl),
        rowIndex,
        colIndex,
        edgeZone,
      };
    },
    []
  );

  const focusEditor = useCallback(() => {
    const editor = getInstance();
    if (!editor) return;
    try {
      editor.action((ctx: any) => {
        ctx.get(editorViewCtx).focus();
      });
    } catch {
      // editor not ready
    }
  }, [getInstance]);

  useEffect(() => {
    if (!rowMenu) return;
    const firstItem =
      rowMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    firstItem?.focus();
  }, [rowMenu]);

  useEffect(() => {
    if (!colMenu) return;
    const firstItem =
      colMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
    firstItem?.focus();
  }, [colMenu]);

  useEffect(() => {
    if (!editable) return;

    const getEditorEl = (): HTMLElement | null => {
      const editor = getInstance();
      if (!editor) return null;
      let dom: HTMLElement | null = null;
      try {
        editor.action((ctx: any) => {
          const view = ctx.get(editorViewCtx);
          dom = view.dom as HTMLElement;
        });
      } catch {
        // editor not ready yet
      }
      return dom;
    };

    const detachHover = attachTableHoverListeners({
      getEditorEl,
      getContainerEl: () => containerRef.current,
      getHover: () => hoverRef.current,
      setHover: (next) => {
        if (next) {
          dismissedCellRef.current = null;
        }
        hoverRef.current = next;
        setHover(next);
      },
      resetMenus: () => {
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
      },
    });

    const syncFromEditorSelection = () => {
      const editorEl = getEditorEl();
      if (!editorEl) return;

      const activeEl = document.activeElement;
      if (
        activeEl &&
        containerRef.current &&
        containerRef.current.contains(activeEl)
      ) {
        return;
      }

      const editor = getInstance();
      if (!editor) return;

      let cell: HTMLTableCellElement | null = null;
      try {
        editor.action((ctx: any) => {
          const view = ctx.get(editorViewCtx);
          if (!view.hasFocus() && document.activeElement !== view.dom) {
            return;
          }
          const { $from } = view.state.selection;
          let inTable = false;
          for (let d = $from.depth; d > 0; d -= 1) {
            const name = $from.node(d).type.name;
            if (name === 'table_cell' || name === 'table_header') {
              inTable = true;
              break;
            }
          }
          if (!inTable) return;
          const domAtPos = view.domAtPos($from.pos);
          const node = domAtPos.node;
          const el = node instanceof HTMLElement ? node : node.parentElement;
          const candidate = el?.closest(
            'td, th'
          ) as HTMLTableCellElement | null;
          if (candidate && editorEl.contains(candidate)) {
            cell = candidate;
          }
        });
      } catch {
        // editor not ready yet
      }

      if (!cell) {
        dismissedCellRef.current = null;
        return;
      }

      if (dismissedCellRef.current === cell) {
        return;
      }
      dismissedCellRef.current = null;

      const next = buildHoverStateForCell(cell, null);
      if (!next) return;

      const prev = hoverRef.current;
      const sameCell = prev && prev.cell === next.cell;
      if (
        sameCell &&
        prev.cellRect.left === next.cellRect.left &&
        prev.cellRect.top === next.cellRect.top &&
        prev.cellRect.width === next.cellRect.width &&
        prev.cellRect.height === next.cellRect.height &&
        prev.tableRect.left === next.tableRect.left &&
        prev.tableRect.top === next.tableRect.top
      ) {
        return;
      }

      hoverRef.current = next;
      setHover(next);
      if (!sameCell) {
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const hadControlsFocus =
          Boolean(document.activeElement) &&
          Boolean(containerRef.current?.contains(document.activeElement));
        if (hoverRef.current) {
          dismissedCellRef.current = hoverRef.current.cell;
        }
        hoverRef.current = null;
        setHover(null);
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
        if (hadControlsFocus) {
          event.preventDefault();
          focusEditor();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('selectionchange', syncFromEditorSelection);
    document.addEventListener('focusin', syncFromEditorSelection);
    return () => {
      detachHover();
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('selectionchange', syncFromEditorSelection);
      document.removeEventListener('focusin', syncFromEditorSelection);
    };
  }, [buildHoverStateForCell, editable, focusEditor, getInstance]);

  const placeSelectionInCell = (
    view: any,
    cell: HTMLElement
  ): { pos: number } | null => {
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
  };

  const runAdd = useCallback(
    (commandKey: any) => {
      const state = hoverRef.current;
      if (!state) return;
      const editor = getInstance();
      if (!editor) return;
      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const commands = ctx.get(commandsCtx);
        if (!placeSelectionInCell(view, state.cell)) return;
        commands.call(commandKey);
        view.focus();
      });
    },
    [getInstance]
  );

  const runDelete = useCallback(
    (axis: 'row' | 'col') => {
      const state = hoverRef.current;
      if (!state) return;
      const editor = getInstance();
      if (!editor) return;

      editor.action((ctx: any) => {
        const view = ctx.get(editorViewCtx);
        const commands = ctx.get(commandsCtx);
        const placed = placeSelectionInCell(view, state.cell);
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

      setHover(null);
      setRowMenu(false);
      setColMenu(false);
      setDeletePreview(null);
    },
    [getInstance]
  );

  const handleMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, axis: 'row' | 'col') => {
      const menuEl = axis === 'row' ? rowMenuRef.current : colMenuRef.current;
      if (!menuEl) return;
      const items = Array.from(
        menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      );
      if (items.length === 0) return;

      const currentIndex = items.indexOf(
        document.activeElement as HTMLButtonElement
      );

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        items[nextIndex]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        const prevIndex =
          currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
        items[prevIndex]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        items[items.length - 1]?.focus();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
        focusEditor();
      }
    },
    [focusEditor]
  );

  if (!editable || !hover) return null;
  if (typeof document === 'undefined') return null;

  const { cellRect, tableRect, clipRect, edgeZone } = hover;

  const stop = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };

  // Clamp table bounds to visible scroll containers so dividers never draw
  // over the top header / sidebar or outside the viewport.
  const tableTop = Math.max(tableRect.top, clipRect.top);
  const tableBottom = Math.min(tableRect.bottom, clipRect.bottom);
  const tableLeft = Math.max(tableRect.left, clipRect.left);
  const tableRight = Math.min(tableRect.right, clipRect.right);
  const tableWidth = Math.max(0, tableRight - tableLeft);
  const tableHeight = Math.max(0, tableBottom - tableTop);

  const cellTop = cellRect.top;
  const cellLeft = cellRect.left;
  const cellCenterX = cellLeft + cellRect.width / 2;
  const cellCenterY = cellTop + cellRect.height / 2;

  // Full-row rect (height/top of the row, width of the visible table) for the
  // "delete row" preview overlay.
  let rowTop = 0;
  let rowHeight = 0;
  if (deletePreview === 'row') {
    const rowEl = hover.cell.closest('tr') as HTMLElement | null;
    const rowClientRect = rowEl?.getBoundingClientRect() ?? cellRect;
    rowTop = Math.max(rowClientRect.top, clipRect.top);
    const rowBottom = Math.min(rowClientRect.bottom, clipRect.bottom);
    rowHeight = Math.max(0, rowBottom - rowTop);
  }

  // Use a fixed viewport-sized container with overflow:hidden so controls and
  // dividers can NEVER expand document.body or trigger window scrollbars.
  return createPortal(
    <div
      ref={containerRef}
      className="milkdown-table-hover-controls"
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        zIndex: 30,
      }}
    >
      {/* Delete preview overlay — shown while hovering "Delete row/column" */}
      {deletePreview === 'row' ? (
        <div
          className="milkdown-table-delete-preview"
          style={{
            position: 'absolute',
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
            position: 'absolute',
            top: tableTop,
            left: cellLeft,
            width: cellRect.width,
            height: tableHeight,
            pointerEvents: 'none',
          }}
        />
      ) : null}

      {/* Row handle — outside the left edge of the hovered row */}
      {cellCenterY >= clipRect.top && cellCenterY <= clipRect.bottom ? (
        <button
          type="button"
          title="Row options"
          aria-label="Row options"
          aria-haspopup="menu"
          aria-expanded={rowMenu}
          aria-controls={rowMenu ? rowMenuId : undefined}
          className="milkdown-table-row-handle"
          data-active={rowMenu ? 'true' : 'false'}
          onMouseDown={stop}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setRowMenu(true);
              setColMenu(false);
            }
          }}
          onClick={(event) => {
            stop(event);
            setRowMenu((value) => !value);
            setColMenu(false);
          }}
          style={{
            position: 'absolute',
            top: cellCenterY - HANDLE_HALF_PX,
            left: tableLeft - HANDLE_OFFSET_PX,
            pointerEvents: 'auto',
          }}
        >
          <span aria-hidden="true">⋮</span>
        </button>
      ) : null}

      {/* Column handle — outside the top edge of the hovered column */}
      {tableRect.top - HANDLE_OFFSET_PX >= clipRect.top &&
      cellCenterX >= clipRect.left &&
      cellCenterX <= clipRect.right ? (
        <button
          type="button"
          title="Column options"
          aria-label="Column options"
          aria-haspopup="menu"
          aria-expanded={colMenu}
          aria-controls={colMenu ? colMenuId : undefined}
          className="milkdown-table-col-handle"
          data-active={colMenu ? 'true' : 'false'}
          onMouseDown={stop}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setColMenu(true);
              setRowMenu(false);
            }
          }}
          onClick={(event) => {
            stop(event);
            setColMenu((value) => !value);
            setRowMenu(false);
          }}
          style={{
            position: 'absolute',
            top: tableRect.top - HANDLE_OFFSET_PX,
            left: cellCenterX - HANDLE_HALF_PX,
            pointerEvents: 'auto',
          }}
        >
          <span aria-hidden="true">⋯</span>
        </button>
      ) : null}

      {/* Column edge (right of current cell, or left = right of previous):
          divider highlight + add-column button anchored on the shared border */}
      {edgeZone === 'right' || edgeZone === 'left'
        ? (() => {
            const borderX =
              edgeZone === 'right' ? cellRect.right : cellRect.left;
            const command =
              edgeZone === 'right'
                ? addColAfterCommand.key
                : addColBeforeCommand.key;
            return (
              <>
                <div
                  className="milkdown-table-divider milkdown-table-divider-col"
                  style={{
                    position: 'absolute',
                    top: tableTop,
                    left: borderX - 1,
                    width: 2,
                    height: tableHeight,
                    pointerEvents: 'none',
                  }}
                />
                <button
                  type="button"
                  title="Add column"
                  aria-label="Add column"
                  className="milkdown-table-add-handle milkdown-table-add-col"
                  onMouseDown={stop}
                  onClick={(event) => {
                    stop(event);
                    runAdd(command);
                  }}
                  style={{
                    position: 'absolute',
                    top: cellCenterY - HANDLE_HALF_PX,
                    left: borderX - HANDLE_HALF_PX,
                    pointerEvents: 'auto',
                  }}
                >
                  +
                </button>
              </>
            );
          })()
        : null}

      {/* Row edge (bottom of current cell, or top = bottom of previous):
          divider highlight + add-row button anchored on the shared border */}
      {edgeZone === 'bottom' || edgeZone === 'top'
        ? (() => {
            const borderY =
              edgeZone === 'bottom' ? cellRect.bottom : cellRect.top;
            const command =
              edgeZone === 'bottom'
                ? addRowAfterCommand.key
                : addRowBeforeCommand.key;
            return (
              <>
                <div
                  className="milkdown-table-divider milkdown-table-divider-row"
                  style={{
                    position: 'absolute',
                    top: borderY - 1,
                    left: tableLeft,
                    width: tableWidth,
                    height: 2,
                    pointerEvents: 'none',
                  }}
                />
                <button
                  type="button"
                  title="Add row"
                  aria-label="Add row"
                  className="milkdown-table-add-handle milkdown-table-add-row"
                  onMouseDown={stop}
                  onClick={(event) => {
                    stop(event);
                    runAdd(command);
                  }}
                  style={{
                    position: 'absolute',
                    top: borderY - HANDLE_HALF_PX,
                    left: cellCenterX - HANDLE_HALF_PX,
                    pointerEvents: 'auto',
                  }}
                >
                  +
                </button>
              </>
            );
          })()
        : null}

      {/* Row menu — anchored next to the row handle */}
      {rowMenu ? (
        <div
          ref={rowMenuRef}
          id={rowMenuId}
          role="menu"
          tabIndex={-1}
          aria-label="Row options"
          className="milkdown-table-menu-popup"
          onMouseDown={stop}
          onKeyDown={(event) => handleMenuKeyDown(event, 'row')}
          style={{
            position: 'absolute',
            top: cellCenterY + HANDLE_HALF_PX + 4,
            left: tableLeft - HANDLE_OFFSET_PX,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="milkdown-table-menu-item"
            onClick={(event) => {
              stop(event);
              runAdd(addRowBeforeCommand.key);
              setRowMenu(false);
            }}
          >
            Insert row above
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="milkdown-table-menu-item"
            onClick={(event) => {
              stop(event);
              runAdd(addRowAfterCommand.key);
              setRowMenu(false);
            }}
          >
            Insert row below
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="milkdown-table-menu-item milkdown-table-menu-item-danger"
            onMouseEnter={() => setDeletePreview('row')}
            onMouseLeave={() => setDeletePreview(null)}
            onFocus={() => setDeletePreview('row')}
            onBlur={() => setDeletePreview(null)}
            onClick={(event) => {
              stop(event);
              runDelete('row');
            }}
          >
            Delete row
          </button>
        </div>
      ) : null}

      {/* Column menu — anchored below the column handle */}
      {colMenu ? (
        <div
          ref={colMenuRef}
          id={colMenuId}
          role="menu"
          tabIndex={-1}
          aria-label="Column options"
          className="milkdown-table-menu-popup"
          onMouseDown={stop}
          onKeyDown={(event) => handleMenuKeyDown(event, 'col')}
          style={{
            position: 'absolute',
            top: tableTop - HANDLE_HALF_PX,
            left: cellCenterX + HANDLE_HALF_PX + 4,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="milkdown-table-menu-item"
            onClick={(event) => {
              stop(event);
              runAdd(addColBeforeCommand.key);
              setColMenu(false);
            }}
          >
            Insert column left
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="milkdown-table-menu-item"
            onClick={(event) => {
              stop(event);
              runAdd(addColAfterCommand.key);
              setColMenu(false);
            }}
          >
            Insert column right
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="milkdown-table-menu-item milkdown-table-menu-item-danger"
            onMouseEnter={() => setDeletePreview('col')}
            onMouseLeave={() => setDeletePreview(null)}
            onFocus={() => setDeletePreview('col')}
            onBlur={() => setDeletePreview(null)}
            onClick={(event) => {
              stop(event);
              runDelete('col');
            }}
          >
            Delete column
          </button>
        </div>
      ) : null}
    </div>,
    document.body
  );
}
