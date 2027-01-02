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
import {
  attachTableHoverListeners,
  type HoverState,
} from './table-hover-controller';

interface Props {
  editable: boolean;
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

    return attachTableHoverListeners({
      getEditorEl: () => {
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
      },
      getContainerEl: () => containerRef.current,
      getHover: () => hoverRef.current,
      setHover: (next) => {
        hoverRef.current = next;
        setHover(next);
      },
      resetMenus: () => {
        setRowMenu(false);
        setColMenu(false);
        setDeletePreview(null);
      },
    });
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
