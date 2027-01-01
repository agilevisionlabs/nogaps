'use client';

import { memo, useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ChevronDown,
  ChevronRight,
  Loader2,
  MoreHorizontal,
} from 'lucide-react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';
import { openCommandPalette } from '@/components/search-dialog';

interface Page {
  id: string;
  title: string;
  filePath: string;
  parentPageId: string | null;
  sortOrder: number;
}

interface PageTreeProps {
  pages: Page[];
  workspaceSlug: string;
  workspaceId: string;
  spaceSlug: string;
  spaceId: string;
  canEdit?: boolean;
  parentId?: string | null;
  depth?: number;
  pendingPageIds?: ReadonlySet<string>;
}

function buildPageHref(
  workspaceSlug: string,
  spaceSlug: string,
  filePath: string
): string {
  const pagePath = filePath
    .replace(new RegExp(`^${spaceSlug}/`), '')
    .replace(/\.md$/, '');
  return `/${workspaceSlug}/${spaceSlug}/${pagePath}`;
}

export const PageTree = memo(function PageTree({
  pages,
  workspaceSlug,
  workspaceId,
  spaceSlug,
  spaceId,
  canEdit = true,
  parentId = null,
  depth = 0,
  pendingPageIds,
}: PageTreeProps) {
  const children = pages
    .filter((p) => p.parentPageId === parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (children.length === 0) return null;

  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {children.map((page) => (
        <PageTreeNode
          key={page.id}
          page={page}
          pages={pages}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          spaceSlug={spaceSlug}
          spaceId={spaceId}
          canEdit={canEdit}
          depth={depth}
          pendingPageIds={pendingPageIds}
        />
      ))}
    </ul>
  );
});

const PageTreeNode = memo(function PageTreeNode({
  page,
  pages,
  workspaceSlug,
  workspaceId,
  spaceSlug,
  spaceId,
  canEdit,
  depth,
  pendingPageIds,
}: {
  page: Page;
  pages: Page[];
  workspaceSlug: string;
  workspaceId: string;
  spaceSlug: string;
  spaceId: string;
  canEdit: boolean;
  depth: number;
  pendingPageIds?: ReadonlySet<string>;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [expanded, setExpanded] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(page.title);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    isDragging,
  } = useDraggable({
    id: page.id,
    disabled: !canEdit,
    data: {
      type: 'page',
      spaceId,
      parentPageId: page.parentPageId,
      title: page.title,
    },
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: page.id,
    disabled: !canEdit,
    data: { type: 'page', pageId: page.id },
  });

  const {
    role: _dndRole,
    tabIndex: _dndTabIndex,
    ...liDndAttributes
  } = attributes;

  // Combine drag and drop refs with a stable callback so @dnd-kit does not
  // detach and re-register every page node on every sidebar render.
  const combinedRef = useCallback(
    (el: HTMLLIElement | null) => {
      setDragRef(el);
      setDropRef(el);
    },
    [setDragRef, setDropRef]
  );

  const utils = trpc.useUtils();

  const href = buildPageHref(workspaceSlug, spaceSlug, page.filePath);
  const isActive = pathname === href;

  const updatePage = trpc.page.update.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: (updated) => {
      if (updated) {
        utils.page.list.setData({ workspaceId, spaceId }, (prev) =>
          prev?.map((item) =>
            item.id === updated.id
              ? {
                  ...item,
                  title: updated.title,
                  filePath: updated.filePath,
                  lastModifiedAt: updated.lastModifiedAt ?? item.lastModifiedAt,
                }
              : item
          )
        );
      }
      utils.page.list.invalidate({ workspaceId, spaceId });
      utils.page.getByPath.invalidate({ workspaceId });
      if (isActive && updated?.filePath) {
        const nextHref = buildPageHref(
          workspaceSlug,
          spaceSlug,
          updated.filePath
        );
        if (nextHref !== pathname) {
          router.replace(nextHref);
        }
      }
    },
    onError: () => {
      setRenameError('Failed to rename page');
    },
  });

  const deletePage = trpc.page.delete.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => {
      utils.page.list.invalidate();
      if (isActive) {
        const parent = page.parentPageId
          ? pages.find((p) => p.id === page.parentPageId)
          : null;
        if (parent) {
          router.replace(
            buildPageHref(workspaceSlug, spaceSlug, parent.filePath)
          );
        } else {
          router.replace(`/${workspaceSlug}/${spaceSlug}`);
        }
      }
    },
    onError: (error, variables) => {
      toast.error({
        title: 'Could not delete page',
        description: formatTrpcError(
          error,
          `${page.title} could not be deleted. Check your connection and try again.`
        ),
        action: {
          label: 'Retry',
          onClick: () => deletePage.mutate(variables),
        },
      });
    },
  });

  const createChildPage = trpc.page.create.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: (newPage) => {
      setExpanded(true);
      utils.page.list.invalidate();
      router.push(buildPageHref(workspaceSlug, spaceSlug, newPage.filePath));
    },
    onError: (error, variables) => {
      toast.error({
        title: 'Could not create child page',
        description: formatTrpcError(
          error,
          `A child page under ${page.title} could not be created. Check your connection and try again.`
        ),
        action: {
          label: 'Retry',
          onClick: () => createChildPage.mutate(variables),
        },
      });
    },
  });

  const movePage = trpc.page.move.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => {
      utils.page.list.invalidate();
      utils.page.getByPath.invalidate();
    },
    onError: (error, variables) => {
      toast.error({
        title: 'Could not move page',
        description: formatTrpcError(
          error,
          `${page.title} could not be moved. Check your connection and try again.`
        ),
        action: {
          label: 'Retry',
          onClick: () => movePage.mutate(variables),
        },
      });
    },
  });

  // Focus the rename input when entering rename mode
  useEffect(() => {
    if (renaming && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renaming]);

  // Reset delete confirmation when menu closes
  useEffect(() => {
    if (!menuOpen) {
      setConfirmingDelete(false);
    }
  }, [menuOpen]);

  const handleRenameSubmit = useCallback(async () => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === page.title) {
      setRenaming(false);
      setRenameValue(page.title);
      return;
    }

    setRenameError(null);
    let fullPageContent: string;
    try {
      const fullPage = await utils.page.get.fetch({
        workspaceId,
        pageId: page.id,
      });
      fullPageContent = fullPage.content;
    } catch {
      setRenameError('Could not load page content to rename');
      setRenaming(false);
      setRenameValue(page.title);
      return;
    }

    updatePage.mutate({
      workspaceId,
      pageId: page.id,
      title: trimmed,
      content: fullPageContent,
    });
    setRenaming(false);
  }, [
    renameValue,
    page.title,
    page.id,
    workspaceId,
    utils.page.get,
    updatePage,
  ]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleRenameSubmit();
      } else if (e.key === 'Escape') {
        setRenaming(false);
        setRenameValue(page.title);
      }
    },
    [handleRenameSubmit, page.title]
  );

  const handleDelete = useCallback(() => {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    deletePage.mutate({ workspaceId, pageId: page.id });
    setMenuOpen(false);
    setConfirmingDelete(false);
  }, [confirmingDelete, deletePage, workspaceId, page.id]);

  const handleCreateChildPage = useCallback(async () => {
    await flushPendingPageSaves();
    createChildPage.mutate({
      workspaceId,
      spaceId,
      parentPageId: page.id,
      title: 'Untitled',
      content: '',
    });
  }, [createChildPage, workspaceId, spaceId, page.id]);

  const hasChildren = pages.some((p) => p.parentPageId === page.id);
  const isMoving = Boolean(pendingPageIds?.has(page.id)) || movePage.isPending;
  const isDeleting = deletePage.isPending;
  const isCreatingChild = createChildPage.isPending;
  const isItemPending = isMoving || isDeleting || isCreatingChild;
  const pendingLabel = isDeleting
    ? `Deleting ${page.title}`
    : isCreatingChild
      ? `Creating child page under ${page.title}`
      : `Moving ${page.title}`;

  // Depth-based padding: depth 0 = 6px, depth 1 = 18px, depth 2 = 32px, etc.
  const paddingLeft =
    depth === 0 ? 6 : depth === 1 ? 18 : 32 + (depth - 2) * 14;

  return (
    <li
      ref={combinedRef}
      {...(canEdit ? liDndAttributes : {})}
      tabIndex={-1}
      style={{
        opacity: isDragging ? 0.3 : 1,
        background: isOver ? 'var(--accent-light)' : 'transparent',
        borderLeft: isOver
          ? '2px solid var(--accent-text)'
          : '2px solid transparent',
        borderRadius: 'var(--radius-sm)',
      }}
    >
      <div
        className="group flex items-center"
        aria-busy={isItemPending || undefined}
        {...(canEdit ? listeners : {})}
        style={{
          padding: `5px 6px 5px ${paddingLeft}px`,
          borderRadius: 'var(--radius-sm)',
          fontSize: 13,
          color: isItemPending
            ? 'var(--text-tertiary)'
            : isActive
              ? 'var(--text-primary)'
              : 'var(--text-secondary)',
          fontWeight: isActive ? 500 : 400,
          background: isActive ? 'var(--bg-primary)' : 'transparent',
          transition: 'background 120ms, color 120ms',
          cursor: 'default',
        }}
        onMouseEnter={(e) => {
          if (!isActive) {
            e.currentTarget.style.background = 'var(--bg-primary)';
            e.currentTarget.style.color = 'var(--text-primary)';
          }
        }}
        onMouseLeave={(e) => {
          if (!isActive) {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-secondary)';
          }
        }}
      >
        {/* Toggle indicator or leaf dot */}
        {hasChildren ? (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={
              expanded
                ? `Collapse ${page.title} subpages`
                : `Expand ${page.title} subpages`
            }
            aria-expanded={expanded}
            style={{
              width: 14,
              height: 14,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: 'pointer',
              color: 'var(--text-tertiary)',
              marginRight: 4,
            }}
            tabIndex={0}
          >
            {expanded ? (
              <ChevronDown className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: 4,
              height: 4,
              borderRadius: '50%',
              background: 'var(--border-mid)',
              flexShrink: 0,
              margin: '0 4px',
            }}
          />
        )}

        {renaming ? (
          <input
            ref={renameInputRef}
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={handleRenameKeyDown}
            onBlur={handleRenameSubmit}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label="Page title"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 13,
              fontWeight: 'inherit',
              color: 'inherit',
              background: 'transparent',
              border: '1px solid var(--border-mid)',
              borderRadius: 'var(--radius-sm)',
              padding: '0 4px',
              outline: 'none',
              lineHeight: 'inherit',
            }}
          />
        ) : (
          <Link
            href={href}
            style={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              color: 'inherit',
              textDecoration: 'none',
            }}
          >
            {page.title}
          </Link>
        )}

        {/* Per-item pending spinner */}
        {isItemPending && !renaming && (
          <Loader2
            aria-label={pendingLabel}
            className="h-3.5 w-3.5 shrink-0 animate-spin"
            style={{ color: 'var(--text-tertiary)', marginLeft: 4 }}
          />
        )}

        {/* Three-dots context menu (editors/admins only) */}
        {canEdit && !renaming && !isItemPending && (
          <DropdownMenu.Root open={menuOpen} onOpenChange={setMenuOpen}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={`Page actions for ${page.title}`}
                title="Page actions"
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100"
                style={{
                  width: 20,
                  height: 20,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  background: 'transparent',
                  border: 'none',
                  borderRadius: 'var(--radius-sm)',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'var(--text-tertiary)',
                  transition: 'background 120ms, opacity 150ms',
                  marginLeft: 4,
                  ...(menuOpen ? { opacity: 1 } : {}),
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = 'var(--bg-tertiary)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = 'transparent';
                }}
              >
                <MoreHorizontal style={{ width: 14, height: 14 }} />
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                style={{
                  width: 192,
                  background: 'var(--bg-primary)',
                  border: '0.5px solid var(--border-mid)',
                  borderRadius: 'var(--radius-lg)',
                  boxShadow:
                    '0 4px 12px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04)',
                  padding: 4,
                  zIndex: 50,
                }}
              >
                <DropdownMenu.Item
                  onSelect={() => {
                    setRenameError(null);
                    setRenameValue(page.title);
                    setRenaming(true);
                  }}
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'var(--bg-secondary)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  Rename
                </DropdownMenu.Item>

                <DropdownMenu.Item
                  disabled={isCreatingChild}
                  onSelect={() => {
                    if (isCreatingChild) return;
                    void handleCreateChildPage();
                  }}
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: isCreatingChild ? 'not-allowed' : 'pointer',
                    opacity: isCreatingChild ? 0.5 : 1,
                    outline: 'none',
                  }}
                  onMouseEnter={(e) => {
                    if (!isCreatingChild) {
                      e.currentTarget.style.background = 'var(--bg-secondary)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  {isCreatingChild
                    ? 'Creating child page...'
                    : '+ New child page'}
                </DropdownMenu.Item>

                <DropdownMenu.Item
                  onSelect={() => {
                    openCommandPalette({
                      mode: 'move',
                      context: {
                        pageId: page.id,
                        pageTitle: page.title,
                        currentSpaceId: spaceId,
                      },
                    });
                  }}
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = 'var(--bg-secondary)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  Move to space&hellip;
                </DropdownMenu.Item>

                {page.parentPageId && (
                  <DropdownMenu.Item
                    disabled={isMoving}
                    onSelect={() => {
                      if (isMoving) return;
                      movePage.mutate({
                        workspaceId,
                        pageId: page.id,
                        parentPageId: null,
                      });
                    }}
                    style={{
                      fontSize: 13,
                      padding: '6px 12px',
                      color: 'var(--text-secondary)',
                      borderRadius: 'var(--radius-sm)',
                      cursor: isMoving ? 'not-allowed' : 'pointer',
                      opacity: isMoving ? 0.5 : 1,
                      outline: 'none',
                    }}
                    onMouseEnter={(e) => {
                      if (!isMoving) {
                        e.currentTarget.style.background =
                          'var(--bg-secondary)';
                      }
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.background = 'transparent';
                    }}
                  >
                    {isMoving ? 'Moving to root...' : 'Move to root'}
                  </DropdownMenu.Item>
                )}

                <DropdownMenu.Separator
                  style={{
                    height: 0.5,
                    background: 'var(--border-mid)',
                    margin: '4px 8px',
                  }}
                />

                <DropdownMenu.Item
                  disabled={isDeleting}
                  onSelect={(e) => {
                    if (isDeleting) return;
                    // Prevent menu from closing on first click (confirmation step)
                    if (!confirmingDelete) {
                      e.preventDefault();
                    }
                    handleDelete();
                  }}
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--danger-text)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: isDeleting ? 'not-allowed' : 'pointer',
                    opacity: isDeleting ? 0.5 : 1,
                    outline: 'none',
                  }}
                  onMouseEnter={(e) => {
                    if (!isDeleting) {
                      e.currentTarget.style.background =
                        'var(--danger-bg-subtle)';
                    }
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                  }}
                >
                  {isDeleting
                    ? 'Deleting...'
                    : confirmingDelete
                      ? 'Confirm delete?'
                      : 'Delete'}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>

      {renameError && (
        <p
          role="alert"
          className="px-2 py-0.5 text-[11px] text-[var(--error-text)]"
          style={{ paddingLeft: `${paddingLeft + 16}px` }}
        >
          {renameError}
        </p>
      )}

      {/* Nested children */}
      {hasChildren && expanded && (
        <PageTree
          pages={pages}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          spaceSlug={spaceSlug}
          spaceId={spaceId}
          canEdit={canEdit}
          parentId={page.id}
          depth={depth + 1}
          pendingPageIds={pendingPageIds}
        />
      )}
    </li>
  );
});
