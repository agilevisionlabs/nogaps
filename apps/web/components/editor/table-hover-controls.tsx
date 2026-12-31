'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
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

interface Props {
  editable: boolean;
}

type EdgeZone = 'right' | 'left' | 'bottom' | 'top' | null;

interface ClipRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

interface HoverState {
  cell: HTMLElement;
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

function getVisibleClipRect(tableEl: HTMLElement): ClipRect {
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

export function TableHoverControls({ editable }: Props) {
  const [hover, setHover] = useState<HoverState | null>(null);
  const hoverRef = useRef<HoverState | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rowMenu, setRowMenu] = useState(false);
  const [colMenu, setColMenu] = useState(false);
  const [deletePreview, setDeletePreview] = useState<'row' | 'col' | null>(
    null
  );
  const [, getInstance] = useInstance();

  useEffect(() => {
    hoverRef.current = hover;
  }, [hover]);

  useEffect(() => {
    if (!editable) return;

    let editorEl: HTMLElement | null = null;

    const resolveEditor = () => {
      if (editorEl && editorEl.isConnected) return;
      const editor = getInstance();
      if (!editor) return;
      try {
        editor.action((ctx: any) => {
          const view = ctx.get(editorViewCtx);
          editorEl = view.dom as HTMLElement;
        });
      } catch {
        // editor not ready yet
      }
    };

    const handleMouseMove = (event: MouseEvent) => {
      resolveEditor();
      if (!editorEl) return;

      const stack = document.elementsFromPoint(event.clientX, event.clientY);
      let cell: HTMLElement | null = null;
      let overControls = false;

      for (const el of stack) {
        if (
          !overControls &&
          containerRef.current &&
          containerRef.current.contains(el)
        ) {
          overControls = true;
        }
        if (!cell) {
          const candidate = (el as HTMLElement).closest?.('td, th') ?? null;
          if (candidate && editorEl.contains(candidate)) {
            cell = candidate as HTMLElement;
          }
        }
      }

      if (overControls && hoverRef.current) return;

      if (!cell) {
        // The cursor is outside any cell, but it may still be travelling from
        // a cell toward one of the row/column handles (which sit a few px
        // above / to the left of the table). Keep the current hover state
        // alive while we're inside that reach buffer so the handle does not
        // disappear out from under the user.
        const prev = hoverRef.current;
        if (prev) {
          const tableEl = prev.cell.closest('table') as HTMLElement | null;
          const tableRect = tableEl?.getBoundingClientRect() ?? null;
          if (tableRect) {
            const x = event.clientX;
            const y = event.clientY;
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
          setHover(null);
          setRowMenu(false);
          setColMenu(false);
          setDeletePreview(null);
        }
        return;
      }

      const cellRect = cell.getBoundingClientRect();
      const distRight = cellRect.right - event.clientX;
      const distLeft = event.clientX - cellRect.left;
      const distBottom = cellRect.bottom - event.clientY;
      const distTop = event.clientY - cellRect.top;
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
      const prev = hoverRef.current;
      let edgeZone: EdgeZone = candidates[0]?.[0] ?? null;
      // Avoid 1px diagonal corner flicker by keeping the previous edge when
      // it is still within EDGE_HYSTERESIS_PX of the closest candidate.
      if (
        prev?.edgeZone &&
        candidates.length > 1 &&
        candidates[0] &&
        prev.edgeZone !== candidates[0][0]
      ) {
        const prevCandidate = candidates.find(
          ([zone]) => zone === prev.edgeZone
        );
        if (
          prevCandidate &&
          prevCandidate[1] - candidates[0][1] <= EDGE_HYSTERESIS_PX
        ) {
          edgeZone = prevCandidate[0];
        }
      }

      const rowEl = cell.closest('tr') as HTMLTableRowElement | null;
      const tableEl = cell.closest('table');
      if (!rowEl || !tableEl) return;

      const allRows = Array.from(
        tableEl.querySelectorAll('tr')
      ) as HTMLTableRowElement[];
      const rowIndex = allRows.indexOf(rowEl);
      const colIndex = Array.from(rowEl.children).indexOf(cell);
      if (rowIndex < 0 || colIndex < 0) return;

      const next: HoverState = {
        cell,
        cellRect,
        tableRect: tableEl.getBoundingClientRect(),
        clipRect: getVisibleClipRect(tableEl),
        rowIndex,
        colIndex,
        edgeZone,
      };

      const sameCell = prev && prev.cell === cell;
      if (
        sameCell &&
        prev.edgeZone === next.edgeZone &&
        prev.cellRect.left === next.cellRect.left &&
        prev.cellRect.top === next.cellRect.top &&
        prev.cellRect.width === next.cellRect.width &&
        prev.cellRect.height === next.cellRect.height &&
        prev.tableRect.left === next.tableRect.left &&
        prev.tableRect.top === next.tableRect.top &&
        prev.tableRect.width === next.tableRect.width &&
        prev.tableRect.height === next.tableRect.height
      ) {
        return;
      }

      setHover(next);
      if (!sameCell) {
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
      }
    };

    const handleScrollOrResize = () => {
      const prev = hoverRef.current;
      if (!prev) return;
      if (!prev.cell.isConnected) {
        setHover(null);
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
        return;
      }
      const tableEl = prev.cell.closest('table');
      if (!tableEl) {
        setHover(null);
        return;
      }
      const cellRect = prev.cell.getBoundingClientRect();
      const tableRect = tableEl.getBoundingClientRect();
      const clipRect = getVisibleClipRect(tableEl);
      if (
        cellRect.bottom < clipRect.top ||
        cellRect.top > clipRect.bottom ||
        cellRect.right < clipRect.left ||
        cellRect.left > clipRect.right
      ) {
        setHover(null);
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
        return;
      }
      setHover({
        ...prev,
        cellRect,
        tableRect,
        clipRect,
      });
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (!containerRef.current) return;
      if (containerRef.current.contains(event.target as Node)) return;
      setRowMenu(false);
      setColMenu(false);
      setDeletePreview(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
      }
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [editable, getInstance]);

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
      });

      setHover(null);
      setRowMenu(false);
      setColMenu(false);
      setDeletePreview(null);
    },
    [getInstance]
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
  const rowEl = hover.cell.closest('tr') as HTMLElement | null;
  const rowClientRect = rowEl?.getBoundingClientRect() ?? cellRect;
  const rowTop = Math.max(rowClientRect.top, clipRect.top);
  const rowBottom = Math.min(rowClientRect.bottom, clipRect.bottom);
  const rowHeight = Math.max(0, rowBottom - rowTop);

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
          className="milkdown-table-row-handle"
          data-active={rowMenu ? 'true' : 'false'}
          onMouseDown={stop}
          onClick={(event) => {
            stop(event);
            setRowMenu((value) => !value);
            setColMenu(false);
          }}
          style={{
            position: 'absolute',
            top: cellCenterY - 10,
            left: tableLeft - 22,
            pointerEvents: 'auto',
          }}
        >
          <span aria-hidden="true">⋮</span>
        </button>
      ) : null}

      {/* Column handle — outside the top edge of the hovered column */}
      {tableRect.top - 22 >= clipRect.top &&
      cellCenterX >= clipRect.left &&
      cellCenterX <= clipRect.right ? (
        <button
          type="button"
          title="Column options"
          aria-label="Column options"
          className="milkdown-table-col-handle"
          data-active={colMenu ? 'true' : 'false'}
          onMouseDown={stop}
          onClick={(event) => {
            stop(event);
            setColMenu((value) => !value);
            setRowMenu(false);
          }}
          style={{
            position: 'absolute',
            top: tableRect.top - 22,
            left: cellCenterX - 10,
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
                    top: cellCenterY - 10,
                    left: borderX - 10,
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
                    top: borderY - 10,
                    left: cellCenterX - 10,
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
          className="milkdown-table-menu-popup"
          onMouseDown={stop}
          style={{
            position: 'absolute',
            top: cellCenterY + 14,
            left: tableLeft - 22,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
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
            className="milkdown-table-menu-item milkdown-table-menu-item-danger"
            onMouseEnter={() => setDeletePreview('row')}
            onMouseLeave={() => setDeletePreview(null)}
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
          className="milkdown-table-menu-popup"
          onMouseDown={stop}
          style={{
            position: 'absolute',
            top: tableTop - 2,
            left: cellCenterX + 14,
            pointerEvents: 'auto',
          }}
        >
          <button
            type="button"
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
            className="milkdown-table-menu-item milkdown-table-menu-item-danger"
            onMouseEnter={() => setDeletePreview('col')}
            onMouseLeave={() => setDeletePreview(null)}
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
