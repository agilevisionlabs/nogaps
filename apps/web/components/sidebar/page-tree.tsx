'use client';

import { memo, useMemo, useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Loader2,
  MoreHorizontal,
  Star,
} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';
import { openCommandPalette } from '@/components/search-dialog';

export interface Page {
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
  starredPageIds?: ReadonlySet<string>;
  onToggleStar?: (pageId: string) => void;
}

export interface PageTreeIndex {
  childrenByParentId: Map<string | null, Page[]>;
  pageById: Map<string, Page>;
}

export function buildPageHref(
  workspaceSlug: string,
  spaceSlug: string,
  filePath: string
): string {
  const prefix = `${spaceSlug}/`;
  let pagePath = filePath.startsWith(prefix)
    ? filePath.slice(prefix.length)
    : filePath;
  if (pagePath.endsWith('.md')) {
    pagePath = pagePath.slice(0, -3);
  }
  return `/${workspaceSlug}/${spaceSlug}/${pagePath}`;
}

export function indexPages(pages: Page[]): PageTreeIndex {
  const pageById = new Map<string, Page>();
  const childrenByParentId = new Map<string | null, Page[]>();

  for (const page of pages) {
    pageById.set(page.id, page);
    const siblings = childrenByParentId.get(page.parentPageId);
    if (siblings) {
      siblings.push(page);
    } else {
      childrenByParentId.set(page.parentPageId, [page]);
    }
  }

  for (const siblings of childrenByParentId.values()) {
    if (siblings.length > 1) {
      siblings.sort((a, b) => a.sortOrder - b.sortOrder);
    }
  }

  return { childrenByParentId, pageById };
}

export function buildPageIdByHref(
  pages: Page[],
  workspaceSlug: string,
  spaceSlug: string
): Map<string, string> {
  const pageIdByHref = new Map<string, string>();
  for (const page of pages) {
    pageIdByHref.set(
      buildPageHref(workspaceSlug, spaceSlug, page.filePath),
      page.id
    );
  }
  return pageIdByHref;
}

export function computeActiveAncestorIds(
  activePageId: string | null,
  pageById: Map<string, Page>
): Set<string> | null {
  if (!activePageId) return null;
  const activePage = pageById.get(activePageId);
  if (!activePage?.parentPageId) return null;

  const ancestors = new Set<string>();
  let currentParentId: string | null = activePage.parentPageId;
  while (currentParentId && !ancestors.has(currentParentId)) {
    ancestors.add(currentParentId);
    const parent = pageById.get(currentParentId);
    if (!parent) break;
    currentParentId = parent.parentPageId;
  }

  return ancestors.size > 0 ? ancestors : null;
}

export function getPageTreeNodeActiveProps(
  pageId: string,
  activePageId: string | null,
  activeAncestorIds: Set<string> | null
): {
  isActive: boolean;
  branchActivePageId: string | null;
  branchActiveAncestorIds: Set<string> | null;
} {
  const isActive = pageId === activePageId;
  const isInActiveBranch =
    activeAncestorIds !== null && activeAncestorIds.has(pageId);
  return {
    isActive,
    branchActivePageId: isInActiveBranch ? activePageId : null,
    branchActiveAncestorIds: isInActiveBranch ? activeAncestorIds : null,
  };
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
  starredPageIds,
  onToggleStar,
}: PageTreeProps) {
  const pathname = usePathname();

  const { childrenByParentId, pageById } = useMemo(
    () => indexPages(pages),
    [pages]
  );

  const pageIdByHref = useMemo(
    () => buildPageIdByHref(pages, workspaceSlug, spaceSlug),
    [pages, workspaceSlug, spaceSlug]
  );

  const activePageId = pathname ? (pageIdByHref.get(pathname) ?? null) : null;

  const activeAncestorIds = useMemo(
    () => computeActiveAncestorIds(activePageId, pageById),
    [activePageId, pageById]
  );

  const rootPages = childrenByParentId.get(parentId);
  if (!rootPages || rootPages.length === 0) return null;

  return (
    <PageTreeBranch
      pages={rootPages}
      childrenByParentId={childrenByParentId}
      pageById={pageById}
      workspaceSlug={workspaceSlug}
      workspaceId={workspaceId}
      spaceSlug={spaceSlug}
      spaceId={spaceId}
      canEdit={canEdit}
      depth={depth}
      pendingPageIds={pendingPageIds}
      starredPageIds={starredPageIds}
      onToggleStar={onToggleStar}
      activePageId={activePageId}
      activeAncestorIds={activeAncestorIds}
    />
  );
});

interface PageTreeBranchProps {
  pages: Page[];
  childrenByParentId: Map<string | null, Page[]>;
  pageById: Map<string, Page>;
  workspaceSlug: string;
  workspaceId: string;
  spaceSlug: string;
  spaceId: string;
  canEdit: boolean;
  depth: number;
  pendingPageIds?: ReadonlySet<string>;
  starredPageIds?: ReadonlySet<string>;
  onToggleStar?: (pageId: string) => void;
  activePageId: string | null;
  activeAncestorIds: Set<string> | null;
}

const PageTreeBranch = memo(function PageTreeBranch({
  pages,
  childrenByParentId,
  pageById,
  workspaceSlug,
  workspaceId,
  spaceSlug,
  spaceId,
  canEdit,
  depth,
  pendingPageIds,
  starredPageIds,
  onToggleStar,
  activePageId,
  activeAncestorIds,
}: PageTreeBranchProps) {
  if (pages.length === 0) return null;

  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {pages.map((page) => {
        const { isActive, branchActivePageId, branchActiveAncestorIds } =
          getPageTreeNodeActiveProps(page.id, activePageId, activeAncestorIds);
        return (
          <PageTreeNode
            key={page.id}
            page={page}
            childrenByParentId={childrenByParentId}
            pageById={pageById}
            workspaceSlug={workspaceSlug}
            workspaceId={workspaceId}
            spaceSlug={spaceSlug}
            spaceId={spaceId}
            canEdit={canEdit}
            depth={depth}
            pendingPageIds={pendingPageIds}
            starredPageIds={starredPageIds}
            isStarred={starredPageIds?.has(page.id) ?? false}
            onToggleStar={onToggleStar}
            isActive={isActive}
            branchActivePageId={branchActivePageId}
            branchActiveAncestorIds={branchActiveAncestorIds}
          />
        );
      })}
    </ul>
  );
});

const PageTreeNode = memo(function PageTreeNode({
  page,
  childrenByParentId,
  pageById,
  workspaceSlug,
  workspaceId,
  spaceSlug,
  spaceId,
  canEdit,
  depth,
  pendingPageIds,
  starredPageIds,
  isStarred,
  onToggleStar,
  isActive,
  branchActivePageId,
  branchActiveAncestorIds,
}: {
  page: Page;
  childrenByParentId: Map<string | null, Page[]>;
  pageById: Map<string, Page>;
  workspaceSlug: string;
  workspaceId: string;
  spaceSlug: string;
  spaceId: string;
  canEdit: boolean;
  depth: number;
  pendingPageIds?: ReadonlySet<string>;
  starredPageIds?: ReadonlySet<string>;
  isStarred: boolean;
  onToggleStar?: (pageId: string) => void;
  isActive: boolean;
  branchActivePageId: string | null;
  branchActiveAncestorIds: Set<string> | null;
}) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(page.title);
  const [optimisticTitle, setOptimisticTitle] = useState<string | null>(null);
  const [isFlushingRename, setIsFlushingRename] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [failedRenameTitle, setFailedRenameTitle] = useState<string | null>(
    null
  );
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const renameInFlightRef = useRef(false);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);

  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const href = buildPageHref(workspaceSlug, spaceSlug, page.filePath);

  const renamePage = useMutation(
    trpc.page.rename.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: (updated) => {
        setOptimisticTitle(null);
        setFailedRenameTitle(null);
        setRenameError(null);
        setRenaming(false);
        if (updated) {
          queryClient.setQueryData(
            trpc.page.list.queryKey({ workspaceId, spaceId }),
            (prev) =>
              prev?.map((item) =>
                item.id === updated.id
                  ? {
                      ...item,
                      title: updated.title,
                      filePath: updated.filePath,
                      lastModifiedAt:
                        updated.lastModifiedAt ?? item.lastModifiedAt,
                    }
                  : item
              )
          );
          queryClient.setQueryData(
            trpc.workspace.bootstrap.queryKey({ workspaceId }),
            (prev) => {
              if (!prev) return prev;
              const spacePages = prev.pagesBySpaceId[spaceId];
              if (!spacePages) return prev;
              return {
                ...prev,
                pagesBySpaceId: {
                  ...prev.pagesBySpaceId,
                  [spaceId]: spacePages.map((item) =>
                    item.id === updated.id
                      ? {
                          ...item,
                          title: updated.title,
                          filePath: updated.filePath,
                          lastModifiedAt:
                            updated.lastModifiedAt ?? item.lastModifiedAt,
                        }
                      : item
                  ),
                },
              };
            }
          );
          if (isActive) {
            const existingPage = queryClient.getQueryData(
              trpc.page.getByPath.queryKey({
                workspaceId,
                filePath: page.filePath,
              })
            );
            const patchPage = (
              prev: typeof existingPage | undefined
            ): typeof existingPage | undefined => {
              const base = prev ?? existingPage;
              if (!base) return prev;
              return {
                ...base,
                title: updated.title,
                filePath: updated.filePath,
                canonicalFilePath: updated.filePath,
                lastModifiedAt: updated.lastModifiedAt ?? base.lastModifiedAt,
              };
            };
            queryClient.setQueryData(
              trpc.page.getByPath.queryKey({
                workspaceId,
                filePath: updated.filePath,
              }),
              patchPage
            );
            if (page.filePath !== updated.filePath) {
              queryClient.setQueryData(
                trpc.page.getByPath.queryKey({
                  workspaceId,
                  filePath: page.filePath,
                }),
                patchPage
              );
            }
          }
        }
        queryClient.invalidateQueries(
          trpc.page.list.queryFilter({ workspaceId, spaceId })
        );
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        queryClient.invalidateQueries(
          trpc.page.getByPath.queryFilter({ workspaceId })
        );
        queryClient.invalidateQueries(
          trpc.page.get.queryFilter({ workspaceId, pageId: page.id })
        );
        if (isActive && updated?.filePath) {
          const nextHref = buildPageHref(
            workspaceSlug,
            spaceSlug,
            updated.filePath
          );
          if (nextHref !== href) {
            router.replace(nextHref);
          }
        }
      },
      onError: (error, variables) => {
        setOptimisticTitle(null);
        setRenaming(false);
        setFailedRenameTitle(variables.title);
        setRenameError(formatTrpcError(error, 'Failed to rename page'));
      },
      onSettled: () => {
        renameInFlightRef.current = false;
      },
    })
  );

  const deletePage = useMutation(
    trpc.page.delete.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        setDeleteDialogOpen(false);
        queryClient.invalidateQueries(trpc.page.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        queryClient.invalidateQueries(trpc.space.list.pathFilter());
        if (isActive) {
          const parent = page.parentPageId
            ? pageById.get(page.parentPageId)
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
    })
  );

  const createChildPage = useMutation(
    trpc.page.create.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: (newPage) => {
        setExpanded(true);
        queryClient.invalidateQueries(trpc.page.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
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
    })
  );

  const movePage = useMutation(
    trpc.page.move.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: (updated) => {
        queryClient.invalidateQueries(trpc.page.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        queryClient.invalidateQueries(trpc.page.getByPath.pathFilter());
        if (isActive && updated?.filePath) {
          const nextHref = buildPageHref(
            workspaceSlug,
            spaceSlug,
            updated.filePath
          );
          if (nextHref !== href) {
            router.replace(nextHref);
          }
        }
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
    })
  );

  const isMoving = Boolean(pendingPageIds?.has(page.id)) || movePage.isPending;
  const isDeleting = deletePage.isPending;
  const isCreatingChild = createChildPage.isPending;
  const isRenaming = isFlushingRename || renamePage.isPending;
  const isItemPending = isMoving || isDeleting || isCreatingChild || isRenaming;

  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    setActivatorNodeRef,
    isDragging,
  } = useDraggable({
    id: page.id,
    disabled: !canEdit || isItemPending,
    data: {
      type: 'page',
      spaceId,
      parentPageId: page.parentPageId,
      title: page.title,
    },
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: page.id,
    disabled: !canEdit || isItemPending,
    data: { type: 'page', pageId: page.id, spaceId, title: page.title },
  });

  // Combine drag and drop refs with a stable callback on the row container so
  // each draggable/droppable rect represents a single non-overlapping row.
  const combinedRef = useCallback(
    (el: HTMLDivElement | null) => {
      setDragRef(el);
      setDropRef(el);
    },
    [setDragRef, setDropRef]
  );

  // Focus the rename input when entering rename mode
  useEffect(() => {
    if (renaming && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renaming]);

  const submitRename = useCallback(
    async (rawTitle: string) => {
      if (renameInFlightRef.current) {
        setRenaming(false);
        return;
      }

      const trimmed = rawTitle.trim();
      if (!trimmed || trimmed === page.title) {
        setRenaming(false);
        setRenameValue(page.title);
        setRenameError(null);
        setFailedRenameTitle(null);
        return;
      }

      renameInFlightRef.current = true;
      setRenameError(null);
      setFailedRenameTitle(null);
      setOptimisticTitle(trimmed);
      setIsFlushingRename(true);
      setRenaming(false);

      try {
        await flushPendingPageSaves();
      } catch {
        // flushPendingPageSaves uses Promise.allSettled; guard defensively.
      } finally {
        setIsFlushingRename(false);
      }

      renamePage.mutate({
        workspaceId,
        pageId: page.id,
        title: trimmed,
      });
    },
    [page.id, page.title, renamePage, workspaceId]
  );

  const handleRenameSubmit = useCallback(async () => {
    await submitRename(renameValue);
  }, [renameValue, submitRename]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        void handleRenameSubmit();
      } else if (e.key === 'Escape') {
        setRenaming(false);
        setRenameValue(page.title);
      }
    },
    [handleRenameSubmit, page.title]
  );

  const handleConfirmDelete = useCallback(() => {
    if (deletePage.isPending || isItemPending) return;
    deletePage.mutate({ workspaceId, pageId: page.id });
  }, [deletePage, isItemPending, workspaceId, page.id]);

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

  const childPages = childrenByParentId.get(page.id);
  const childCount = childPages?.length ?? 0;
  const hasChildren = childCount > 0;
  const displayedTitle =
    isRenaming && optimisticTitle ? optimisticTitle : page.title;
  const pendingLabel = isDeleting
    ? `Deleting ${page.title}`
    : isCreatingChild
      ? `Creating child page under ${page.title}`
      : isRenaming
        ? `Renaming ${page.title}`
        : `Moving ${page.title}`;

  // Depth-based padding: depth 0 = 6px, depth 1 = 18px, depth 2 = 32px, etc.
  const paddingLeft =
    depth === 0 ? 6 : depth === 1 ? 18 : 32 + (depth - 2) * 14;

  return (
    <li
      style={{
        opacity: isDragging ? 0.3 : 1,
      }}
    >
      <div
        ref={combinedRef}
        className="group flex items-center"
        aria-busy={isItemPending || undefined}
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
          background: isOver
            ? 'var(--accent-light)'
            : isActive
              ? 'var(--bg-primary)'
              : 'transparent',
          borderLeft: isOver
            ? '2px solid var(--accent-text)'
            : '2px solid transparent',
          transition: 'background 120ms, color 120ms',
          cursor: 'default',
        }}
        onMouseEnter={(e) => {
          if (!isActive && !isOver && !isItemPending) {
            e.currentTarget.style.background = 'var(--bg-primary)';
            e.currentTarget.style.color = 'var(--text-primary)';
          }
        }}
        onMouseLeave={(e) => {
          if (!isActive && !isOver && !isItemPending) {
            e.currentTarget.style.background = 'transparent';
            e.currentTarget.style.color = 'var(--text-secondary)';
          }
        }}
      >
        {/* Keyboard-focusable drag handle (editors/admins only) */}
        {canEdit && !renaming && !isItemPending && (
          <button
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            {...listeners}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Drag ${page.title} to move`}
            title="Drag to move"
            className="touch-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 max-md:opacity-100 touch:opacity-100"
            style={{
              width: 24,
              height: 24,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              background: 'transparent',
              border: 'none',
              borderRadius: 'var(--radius-sm)',
              padding: 0,
              cursor: isDragging ? 'grabbing' : 'grab',
              color: 'var(--text-tertiary)',
              marginRight: 2,
              transition: 'opacity 150ms, background 120ms',
              ...(isDragging ? { opacity: 1 } : {}),
            }}
          >
            <GripVertical style={{ width: 12, height: 12 }} />
          </button>
        )}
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
            disabled={isRenaming}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={handleRenameKeyDown}
            onBlur={() => {
              void handleRenameSubmit();
            }}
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
              lineHeight: 'inherit',
            }}
          />
        ) : (
          <Link
            href={href}
            draggable={canEdit ? false : undefined}
            onMouseDown={
              canEdit
                ? (e) => {
                    listeners?.onMouseDown?.(e);
                  }
                : undefined
            }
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
            {displayedTitle}
          </Link>
        )}

        {/* Per-item pending spinner */}
        {isItemPending && !renaming && (
          <Loader2
            aria-label={pendingLabel}
            className="h-3.5 w-3.5 shrink-0 animate-spin"
            style={{
              color: isRenaming ? 'var(--accent-text)' : 'var(--text-tertiary)',
              marginLeft: 4,
            }}
          />
        )}

        {/* Star / unstar toggle (available to all roles including viewers and guests) */}
        {!renaming && !isItemPending && onToggleStar && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleStar(page.id);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={
              isStarred ? `Unstar ${page.title}` : `Star ${page.title}`
            }
            aria-pressed={isStarred}
            title={isStarred ? 'Unstar page' : 'Star page'}
            className={`${isStarred ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 max-md:opacity-100 touch:opacity-100'} focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]`}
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
              color: isStarred ? 'var(--amber-text)' : 'var(--text-tertiary)',
              transition: 'background 120ms, opacity 150ms, color 120ms',
              marginLeft: 2,
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--bg-tertiary)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent';
            }}
          >
            <Star
              style={{ width: 13, height: 13 }}
              fill={isStarred ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
          </button>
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
                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 max-md:opacity-100 touch:opacity-100"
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
                {onToggleStar && (
                  <DropdownMenu.Item
                    onSelect={() => {
                      onToggleStar(page.id);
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
                    {isStarred ? 'Unstar' : 'Star'}
                  </DropdownMenu.Item>
                )}

                <DropdownMenu.Item
                  disabled={isItemPending}
                  onSelect={() => {
                    if (isItemPending) return;
                    setRenameError(null);
                    setFailedRenameTitle(null);
                    setRenameValue(page.title);
                    setRenaming(true);
                  }}
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]"
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: isItemPending ? 'not-allowed' : 'pointer',
                    opacity: isItemPending ? 0.5 : 1,
                    outline: 'none',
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
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]"
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: isCreatingChild ? 'not-allowed' : 'pointer',
                    opacity: isCreatingChild ? 0.5 : 1,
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
                        currentParentPageId: page.parentPageId,
                        sourceHref: href,
                      },
                    });
                  }}
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]"
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                  }}
                >
                  Move&hellip;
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
                    className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]"
                    style={{
                      fontSize: 13,
                      padding: '6px 12px',
                      color: 'var(--text-secondary)',
                      borderRadius: 'var(--radius-sm)',
                      cursor: isMoving ? 'not-allowed' : 'pointer',
                      opacity: isMoving ? 0.5 : 1,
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
                  onSelect={() => {
                    if (isDeleting) return;
                    deletePage.reset();
                    setDeleteDialogOpen(true);
                  }}
                  className="data-[highlighted]:bg-[var(--danger-bg-subtle)] data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]"
                  style={{
                    fontSize: 13,
                    padding: '6px 12px',
                    color: 'var(--danger-text)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: isDeleting ? 'not-allowed' : 'pointer',
                    opacity: isDeleting ? 0.5 : 1,
                  }}
                >
                  Delete
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>

      <Dialog.Root
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          if (!open && !deletePage.isPending) {
            setDeleteDialogOpen(false);
            deletePage.reset();
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-black/30" />
          <Dialog.Content
            aria-modal="true"
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              cancelDeleteRef.current?.focus();
            }}
            className="fixed left-1/2 top-1/2 z-50 w-full max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border-mid)] bg-[var(--bg-primary)] p-6 shadow-xl focus:outline-none sm:max-w-md"
          >
            <Dialog.Title className="text-base font-semibold text-[var(--text-primary)]">
              Delete &ldquo;{page.title}&rdquo;?
            </Dialog.Title>

            <Dialog.Description className="mt-2 text-sm text-[var(--text-secondary)]">
              This will delete &ldquo;{page.title}&rdquo; from this space.
            </Dialog.Description>

            {hasChildren && (
              <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/50 p-3 dark:border-amber-900/60 dark:bg-amber-950/20">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs leading-5 text-[var(--text-primary)]">
                  This page has{' '}
                  {childCount === 1
                    ? '1 direct subpage'
                    : `${childCount} direct subpages`}
                  . Deleting it will move{' '}
                  {childCount === 1 ? 'that subpage' : 'those subpages'} up one
                  level so {childCount === 1 ? 'it remains' : 'they remain'}{' '}
                  visible in the sidebar.
                </p>
              </div>
            )}

            {deletePage.error && (
              <p role="alert" className="mt-3 text-xs text-[var(--error-text)]">
                {formatTrpcError(deletePage.error)}
              </p>
            )}

            <div className="mt-6 flex items-center justify-end gap-3">
              <Dialog.Close asChild>
                <button
                  ref={cancelDeleteRef}
                  type="button"
                  disabled={deletePage.isPending}
                  className="rounded-md border border-[var(--border-mid)] bg-[var(--bg-primary)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] disabled:opacity-50"
                >
                  Cancel
                </button>
              </Dialog.Close>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletePage.isPending}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deletePage.isPending && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                Delete page
              </button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {renameError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 py-0.5 pr-2 text-[11px] text-[var(--error-text)]"
          style={{ paddingLeft: `${paddingLeft + 16}px` }}
        >
          <span className="min-w-0 break-words">{renameError}</span>
          {failedRenameTitle && (
            <button
              type="button"
              disabled={isRenaming}
              onClick={() => {
                void submitRename(failedRenameTitle);
              }}
              className="shrink-0 font-medium text-[var(--accent-text)] underline underline-offset-2 hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Retry
            </button>
          )}
        </div>
      )}

      {/* Nested children */}
      {hasChildren && expanded && childPages && (
        <PageTreeBranch
          pages={childPages}
          childrenByParentId={childrenByParentId}
          pageById={pageById}
          workspaceSlug={workspaceSlug}
          workspaceId={workspaceId}
          spaceSlug={spaceSlug}
          spaceId={spaceId}
          canEdit={canEdit}
          depth={depth + 1}
          pendingPageIds={pendingPageIds}
          starredPageIds={starredPageIds}
          onToggleStar={onToggleStar}
          activePageId={branchActivePageId}
          activeAncestorIds={branchActiveAncestorIds}
        />
      )}
    </li>
  );
});
