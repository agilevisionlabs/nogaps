'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { trpc } from '@/lib/trpc';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';
import { formatTrpcError } from '@/lib/format-error';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { toast } from '@/lib/toast-store';
import type {
  SidebarPageItem,
  SidebarWorkspaceSummary,
} from '@/server/sidebar-bootstrap';
import { spaceColor } from '@/lib/space-color';
import { useToggleStar } from '@/lib/use-star-toggle';
import { PageTree, buildPageHref } from './page-tree';
import {
  Plus,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  TextSearch,
  Download,
  Settings,
  LogOut,
  Lock,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  Check,
  LayoutGrid,
  AlertCircle,
  X,
  MoreHorizontal,
  Pencil,
  SlidersHorizontal,
  Trash2,
  Star,
} from 'lucide-react';
import { signOut } from 'next-auth/react';
import { SearchDialog, openCommandPalette } from '@/components/search-dialog';
import {
  DndContext,
  DragOverlay,
  KeyboardCode,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragStartEvent,
  type DragEndEvent,
  type DragOverEvent,
  type KeyboardCoordinateGetter,
  type ScreenReaderInstructions,
  useDroppable,
} from '@dnd-kit/core';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'nogaps:sidebar-collapsed';
const SIDEBAR_STARRED_COLLAPSED_STORAGE_KEY =
  'nogaps:sidebar-starred-collapsed';

const DND_SCREEN_READER_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable:
    'To pick up a page, press Space or Enter. While dragging, use the up and down arrow keys to choose a destination space or parent page. Press Space or Enter again to drop the page, or press Escape to cancel.',
};

const treeKeyboardCoordinateGetter: KeyboardCoordinateGetter = (
  event,
  { context: { active, collisionRect, droppableRects, droppableContainers } }
) => {
  if (event.code !== KeyboardCode.Down && event.code !== KeyboardCode.Up) {
    return undefined;
  }

  event.preventDefault();

  if (!active || !collisionRect) {
    return undefined;
  }

  const candidates: Array<{ id: string | number; top: number; left: number }> =
    [];
  for (const container of droppableContainers.getEnabled()) {
    if (!container || container.disabled) continue;
    const rect = droppableRects.get(container.id);
    if (!rect) continue;
    candidates.push({ id: container.id, top: rect.top, left: rect.left });
  }

  candidates.sort((a, b) => a.top - b.top || a.left - b.left);

  if (event.code === KeyboardCode.Down) {
    const next = candidates.find((c) => c.top > collisionRect.top + 1);
    return next ? { x: next.left, y: next.top } : undefined;
  }

  for (let i = candidates.length - 1; i >= 0; i--) {
    const candidate = candidates[i]!;
    if (candidate.top < collisionRect.top - 1) {
      return { x: candidate.left, y: candidate.top };
    }
  }

  return undefined;
};

function getDragItemLabel(active: {
  data: { current?: Record<string, unknown> };
}): string {
  const title = active.data.current?.title;
  return typeof title === 'string' && title.trim() ? title : 'page';
}

function getDropTargetLabel(
  over: { data: { current?: Record<string, unknown> } } | null
): string | null {
  if (!over) return null;
  const data = over.data.current;
  const title =
    typeof data?.title === 'string' && data.title.trim() ? data.title : null;
  if (data?.type === 'space') {
    return title ? `space ${title}` : 'space root';
  }
  return title ? `page ${title}` : 'target page';
}

const EMPTY_PAGES: SidebarPageItem[] = [];
const EMPTY_STARRED_IDS: string[] = [];

function getUserInitials(name?: string | null, email?: string | null): string {
  const trimmedName = name?.trim();
  if (trimmedName) {
    const parts = trimmedName.split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return trimmedName.slice(0, 2).toUpperCase();
  }
  const trimmedEmail = email?.trim();
  if (trimmedEmail) {
    const local = trimmedEmail.split('@')[0] || trimmedEmail;
    return local.slice(0, 2).toUpperCase();
  }
  return '?';
}
export function Sidebar({
  initialWorkspace,
  forceExpanded = false,
  renderSearchDialog = true,
}: {
  initialWorkspace?: SidebarWorkspaceSummary;
  forceExpanded?: boolean;
  renderSearchDialog?: boolean;
} = {}) {
  const params = useParams<{
    workspaceSlug: string;
    spaceSlug?: string;
    pagePath?: string[];
  }>();
  const { workspaceSlug } = params;
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [starredExpanded, setStarredExpanded] = useState(true);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  /* ── Persist collapsed state across reloads ── */
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (saved === 'true') {
        setCollapsed(true);
      }
      const savedStarred = localStorage.getItem(
        SIDEBAR_STARRED_COLLAPSED_STORAGE_KEY
      );
      if (savedStarred === 'true') {
        setStarredExpanded(false);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  function updateCollapsed(next: boolean) {
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage access errors
    }
  }

  function updateStarredExpanded(next: boolean) {
    setStarredExpanded(next);
    try {
      localStorage.setItem(
        SIDEBAR_STARRED_COLLAPSED_STORAGE_KEY,
        String(!next)
      );
    } catch {
      // Ignore storage access errors
    }
  }

  /* ── DnD state ── */
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activePageTitle, setActivePageTitle] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [pendingMovePageIds, setPendingMovePageIds] = useState<Set<string>>(
    () => new Set()
  );
  const pendingMoveTitlesRef = useRef<Map<string, string>>(new Map());
  const [dragError, setDragError] = useState<string | null>(null);
  const hasMovedOverTargetRef = useRef(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: treeKeyboardCoordinateGetter,
    })
  );

  const dndAnnouncements = useMemo<Announcements>(
    () => ({
      onDragStart({ active }) {
        hasMovedOverTargetRef.current = false;
        const label = getDragItemLabel(active);
        return `Picked up page ${label}. Use up and down arrow keys to choose a destination, Space or Enter to drop, or Escape to cancel.`;
      },
      onDragOver({ active, over }) {
        const label = getDragItemLabel(active);
        if (!over) {
          hasMovedOverTargetRef.current = true;
          return `Page ${label} is no longer over a drop target.`;
        }
        if (over.id === active.id) {
          if (!hasMovedOverTargetRef.current) {
            return undefined;
          }
          return `Page ${label} is over its current position.`;
        }
        hasMovedOverTargetRef.current = true;
        const target = getDropTargetLabel(over);
        return `Page ${label} is over ${target}.`;
      },
      onDragEnd({ active, over }) {
        const label = getDragItemLabel(active);
        if (!over || over.id === active.id) {
          return `Page ${label} was dropped without moving.`;
        }
        const target = getDropTargetLabel(over);
        return `Dropped page ${label} onto ${target}.`;
      },
      onDragCancel({ active }) {
        const label = getDragItemLabel(active);
        return `Dragging was cancelled. Page ${label} was not moved.`;
      },
    }),
    []
  );

  const {
    data: fetchedWorkspace,
    isLoading: fetchedWsLoading,
    error: wsError,
    refetch: refetchWorkspace,
    isFetching: wsFetching,
  } = trpc.workspace.getBySlug.useQuery(
    { slug: workspaceSlug },
    { enabled: !!workspaceSlug && !initialWorkspace }
  );

  const resolvedWorkspace = initialWorkspace ?? fetchedWorkspace;
  const workspaceId = resolvedWorkspace?.id ?? '';

  const {
    data: bootstrapData,
    isLoading: bootstrapLoading,
    error: spacesError,
    refetch: refetchSpaces,
    isFetching: spacesFetching,
  } = trpc.workspace.bootstrap.useQuery(
    { workspaceId },
    { enabled: !!workspaceId }
  );

  const workspace = bootstrapData?.workspace ?? resolvedWorkspace;
  const wsLoading = !workspace && fetchedWsLoading;
  const spaces = bootstrapData?.spaces;
  const pagesBySpaceId = bootstrapData?.pagesBySpaceId;
  const starredPageIds = bootstrapData?.starredPageIds ?? EMPTY_STARRED_IDS;
  const spacesLoading = bootstrapLoading && !bootstrapData;

  const { toggleStar } = useToggleStar(workspaceId);

  const starredPageIdSet = useMemo(
    () => new Set(starredPageIds),
    [starredPageIds]
  );

  const starredItems = useMemo(() => {
    if (!spaces || !pagesBySpaceId || starredPageIds.length === 0) {
      return [];
    }
    const pageLookup = new Map<
      string,
      {
        page: SidebarPageItem;
        space: (typeof spaces)[number];
      }
    >();
    for (const space of spaces) {
      const spacePages = pagesBySpaceId[space.id];
      if (!spacePages) continue;
      for (const page of spacePages) {
        pageLookup.set(page.id, { page, space });
      }
    }
    const resolved: Array<{
      page: SidebarPageItem;
      space: (typeof spaces)[number];
      href: string;
    }> = [];
    for (const pageId of starredPageIds) {
      const entry = pageLookup.get(pageId);
      if (!entry) continue;
      resolved.push({
        ...entry,
        href: buildPageHref(
          workspaceSlug,
          entry.space.slug,
          entry.page.filePath
        ),
      });
    }
    return resolved;
  }, [spaces, pagesBySpaceId, starredPageIds, workspaceSlug]);

  const {
    data: userWorkspaces,
    error: userWorkspacesError,
    refetch: refetchUserWorkspaces,
    isFetching: userWorkspacesFetching,
  } = trpc.workspace.list.useQuery(undefined, {
    enabled: switcherOpen,
  });
  const utils = trpc.useUtils();

  const movePage = trpc.page.move.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onMutate: (variables) => {
      setPendingMovePageIds((prev) => {
        const next = new Set(prev);
        next.add(variables.pageId);
        return next;
      });
    },
    onSuccess: (updated, variables) => {
      setDragError(null);
      utils.page.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      utils.page.getByPath.invalidate();

      const currentFilePath =
        params.spaceSlug && params.pagePath
          ? `${params.spaceSlug}/${params.pagePath.join('/')}.md`
          : null;
      const currentCachedPage = currentFilePath
        ? utils.page.getByPath.getData({
            workspaceId,
            filePath: currentFilePath,
          })
        : undefined;

      if (currentCachedPage?.id === variables.pageId && updated?.filePath) {
        const nextHref = `/${workspaceSlug}/${updated.filePath.replace(/\.md$/, '')}`;
        if (nextHref !== pathname) {
          router.replace(nextHref);
        }
      }
    },
    onError: (error, variables) => {
      const movedTitle = pendingMoveTitlesRef.current.get(variables.pageId);
      const fallback = movedTitle
        ? `${movedTitle} could not be moved. Check your connection and try again.`
        : 'The page could not be moved. Check your connection and try again.';
      setDragError(formatTrpcError(error, 'Failed to move page'));
      toast.error({
        title: 'Could not move page',
        description: formatTrpcError(error, fallback),
        action: {
          label: 'Retry',
          onClick: () => movePage.mutate(variables),
        },
      });
    },
    onSettled: (_data, _error, variables) => {
      setPendingMovePageIds((prev) => {
        if (!prev.has(variables.pageId)) return prev;
        const next = new Set(prev);
        next.delete(variables.pageId);
        return next;
      });
    },
  });

  /* ── DnD handlers ── */
  function handleDragStart(event: DragStartEvent) {
    setDragError(null);
    const id = String(event.active.id);
    setActiveId(id);
    const data = event.active.data.current;
    setActivePageTitle(data?.title ?? null);
  }

  function handleDragOver(event: DragOverEvent) {
    setOverId(event.over ? String(event.over.id) : null);
  }

  function handleDragCancel() {
    setActiveId(null);
    setActivePageTitle(null);
    setOverId(null);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    setActivePageTitle(null);
    setOverId(null);

    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const droppedOverId = String(over.id);
    const pageId = String(active.id);
    const draggedTitle = active.data.current?.title;
    if (typeof draggedTitle === 'string' && draggedTitle.trim()) {
      pendingMoveTitlesRef.current.set(pageId, draggedTitle);
    }

    if (droppedOverId.startsWith('space:')) {
      const spaceId = droppedOverId.replace('space:', '');
      movePage.mutate({ workspaceId, pageId, spaceId, parentPageId: null });
    } else {
      const targetSpaceId =
        typeof over.data.current?.spaceId === 'string'
          ? over.data.current.spaceId
          : undefined;
      movePage.mutate({
        workspaceId,
        pageId,
        spaceId: targetSpaceId,
        parentPageId: droppedOverId,
      });
    }
  }

  /* SearchDialog — always mounted once (portal-based, works even when collapsed) */
  const searchDialog =
    renderSearchDialog && workspace ? (
      <SearchDialog workspaceId={workspace.id} workspaceSlug={workspaceSlug} />
    ) : null;

  const isCollapsed = forceExpanded ? false : collapsed;
  const isGuest = workspace?.role === 'guest';
  const isAdmin = workspace?.role === 'owner' || workspace?.role === 'admin';
  const currentUser = workspace?.currentUser;

  /* ---- Collapsed: narrow strip with expand button ---- */
  if (isCollapsed) {
    return (
      <>
        {searchDialog}
        <aside
          style={{
            width: 40,
            minWidth: 40,
            borderRight: '0.5px solid var(--border-weak)',
            background: 'var(--bg-secondary)',
          }}
          className="flex h-full shrink-0 flex-col items-center pt-3 transition-[width] duration-200"
        >
          <button
            type="button"
            onClick={() => updateCollapsed(false)}
            aria-label="Expand sidebar"
            aria-expanded={false}
            className="flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
            style={{
              width: 28,
              height: 28,
              borderRadius: 'var(--radius-sm)',
              color: 'var(--text-tertiary)',
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.background = 'var(--bg-tertiary)')
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.background = 'transparent')
            }
            title="Expand sidebar"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </aside>
      </>
    );
  }

  return (
    <>
      {searchDialog}
      <aside
        style={{
          width: forceExpanded ? '100%' : 224,
          minWidth: forceExpanded ? undefined : 224,
          borderRight: '0.5px solid var(--border-weak)',
          background: 'var(--bg-secondary)',
        }}
        className="flex h-full shrink-0 flex-col transition-[width] duration-200"
      >
        {/* ── Header: Workspace Switcher + Collapse ── */}
        <div
          className="flex items-center justify-between gap-1"
          style={{
            padding: forceExpanded ? '14px 40px 6px 14px' : '14px 14px 6px',
          }}
        >
          <DropdownMenu.Root open={switcherOpen} onOpenChange={setSwitcherOpen}>
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Switch workspace"
                aria-expanded={switcherOpen}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1 text-left transition-colors hover:bg-[var(--bg-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
                style={{
                  background: switcherOpen
                    ? 'var(--bg-primary)'
                    : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo-icon.svg"
                  alt="NoGaps"
                  style={{ width: 24, height: 24, flexShrink: 0 }}
                />
                <span
                  className="truncate flex-1"
                  style={{
                    fontSize: 13,
                    fontWeight: 500,
                    color: 'var(--text-primary)',
                  }}
                >
                  {wsLoading ? '...' : (workspace?.name ?? 'Workspace')}
                </span>
                <ChevronsUpDown
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--text-tertiary)' }}
                />
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={6}
                style={{
                  width: 224,
                  background: 'var(--bg-primary)',
                  border: '0.5px solid var(--border-mid)',
                  borderRadius: 'var(--radius-lg)',
                  boxShadow:
                    '0 6px 18px rgba(0, 0, 0, 0.1), 0 1px 4px rgba(0, 0, 0, 0.05)',
                  padding: 4,
                  zIndex: 60,
                }}
              >
                <div
                  style={{
                    padding: '6px 10px 4px',
                    fontSize: 10,
                    fontWeight: 600,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: 'var(--text-tertiary)',
                  }}
                >
                  Workspaces
                </div>

                {userWorkspacesError && (
                  <div className="px-1.5 py-1">
                    <QueryErrorState
                      variant="inline"
                      error={userWorkspacesError}
                      resource="workspaces"
                      onRetry={refetchUserWorkspaces}
                      isRetrying={userWorkspacesFetching}
                    />
                  </div>
                )}

                {userWorkspaces?.map((ws) => {
                  const isCurrent = ws.slug === workspaceSlug;
                  return (
                    <DropdownMenu.Item key={ws.id} asChild>
                      <Link
                        href={`/${ws.slug}`}
                        onClick={() => setSwitcherOpen(false)}
                        className="flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]"
                        style={{
                          color: isCurrent
                            ? 'var(--text-primary)'
                            : 'var(--text-secondary)',
                          fontWeight: isCurrent ? 500 : 400,
                          textDecoration: 'none',
                        }}
                      >
                        <span className="truncate">{ws.name}</span>
                        {isCurrent && (
                          <Check
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: 'var(--accent-text)' }}
                          />
                        )}
                      </Link>
                    </DropdownMenu.Item>
                  );
                })}

                <DropdownMenu.Separator
                  style={{
                    height: 0.5,
                    background: 'var(--border-weak)',
                    margin: '4px 6px',
                  }}
                />

                <DropdownMenu.Item asChild>
                  <Link
                    href="/dashboard"
                    onClick={() => setSwitcherOpen(false)}
                    className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]"
                    style={{
                      color: 'var(--text-secondary)',
                      textDecoration: 'none',
                    }}
                  >
                    <LayoutGrid
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--text-tertiary)' }}
                    />
                    <span>All workspaces</span>
                  </Link>
                </DropdownMenu.Item>

                <DropdownMenu.Item asChild>
                  <Link
                    href="/dashboard?create=1"
                    onClick={() => setSwitcherOpen(false)}
                    className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]"
                    style={{
                      color: 'var(--text-secondary)',
                      textDecoration: 'none',
                    }}
                  >
                    <Plus
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--text-tertiary)' }}
                    />
                    <span>Create workspace</span>
                  </Link>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          {!forceExpanded && (
            <button
              type="button"
              onClick={() => updateCollapsed(true)}
              aria-label="Collapse sidebar"
              aria-expanded={true}
              className="flex shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
              style={{
                width: 24,
                height: 24,
                borderRadius: 'var(--radius-sm)',
                color: 'var(--text-tertiary)',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = 'var(--bg-tertiary)')
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = 'transparent')
              }
              title="Collapse sidebar"
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* ── Quick search + full search row ── */}
        <div
          className="flex items-center gap-1.5"
          style={{ margin: '4px 10px 6px' }}
        >
          <button
            type="button"
            onClick={() => openCommandPalette({ mode: 'search' })}
            aria-label="Quick search"
            className="flex min-w-0 flex-1 items-center gap-2 text-left transition-colors hover:border-[var(--border-mid)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
            style={{
              background: 'var(--bg-primary)',
              border: '0.5px solid var(--border-weak)',
              borderRadius: 'var(--radius-sm)',
              padding: '5px 8px',
              fontSize: 12,
              color: 'var(--text-tertiary)',
              cursor: 'pointer',
            }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 truncate">Quick search&hellip;</span>
            <kbd
              className="rounded px-1 py-0.5 font-mono text-[10px]"
              style={{
                background: 'var(--bg-secondary)',
                border: '0.5px solid var(--border-weak)',
                color: 'var(--text-tertiary)',
              }}
            >
              ⌘K
            </kbd>
          </button>
          <Link
            href={`/${workspaceSlug}/search`}
            aria-label="Full search"
            aria-current={
              pathname === `/${workspaceSlug}/search` ? 'page' : undefined
            }
            title="Full search"
            className="flex shrink-0 items-center justify-center transition-colors hover:border-[var(--border-mid)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
            style={{
              width: 28,
              height: 28,
              borderRadius: 'var(--radius-sm)',
              background:
                pathname === `/${workspaceSlug}/search`
                  ? 'var(--accent-light)'
                  : 'var(--bg-primary)',
              border:
                pathname === `/${workspaceSlug}/search`
                  ? '0.5px solid var(--accent)'
                  : '0.5px solid var(--border-weak)',
              color:
                pathname === `/${workspaceSlug}/search`
                  ? 'var(--accent)'
                  : 'var(--text-tertiary)',
            }}
          >
            <TextSearch className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* ── Scrollable area ── */}
        <div
          className="flex-1 overflow-y-auto"
          style={{ padding: '0 8px 8px' }}
        >
          {dragError && (
            <div
              role="alert"
              className="mb-2 flex items-start gap-1.5 rounded-md border px-2 py-1.5 text-[11px] text-[var(--error-text)]"
              style={{
                background: 'var(--bg-primary)',
                borderColor: 'var(--border-mid)',
              }}
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="flex-1">{dragError}</span>
              <button
                type="button"
                onClick={() => setDragError(null)}
                aria-label="Dismiss move error"
                className="shrink-0 rounded p-0.5"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-tertiary)',
                  cursor: 'pointer',
                }}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}
          {wsError ? (
            <div className="py-2">
              <QueryErrorState
                variant="inline"
                error={wsError}
                resource="workspace"
                onRetry={refetchWorkspace}
                isRetrying={wsFetching}
              />
            </div>
          ) : spacesError ? (
            <div className="py-2">
              <QueryErrorState
                variant="inline"
                error={spacesError}
                resource="spaces"
                onRetry={refetchSpaces}
                isRetrying={spacesFetching}
              />
            </div>
          ) : spacesLoading ? (
            <div className="flex justify-center py-4">
              <Loader2
                className="h-4 w-4 animate-spin"
                style={{ color: 'var(--text-tertiary)' }}
              />
            </div>
          ) : (
            <DndContext
              sensors={sensors}
              accessibility={{
                announcements: dndAnnouncements,
                screenReaderInstructions: DND_SCREEN_READER_INSTRUCTIONS,
              }}
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
              onDragCancel={handleDragCancel}
            >
              {starredItems.length > 0 && (
                <nav
                  aria-label="Starred pages"
                  style={{
                    marginBottom: 8,
                    paddingBottom: 6,
                    borderBottom: '0.5px solid var(--border-weak)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => updateStarredExpanded(!starredExpanded)}
                    aria-expanded={starredExpanded}
                    className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      fontSize: 11,
                      fontWeight: 600,
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    {starredExpanded ? (
                      <ChevronDown
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <Star
                      className="h-3 w-3 shrink-0"
                      style={{ color: 'var(--amber-text)' }}
                      fill="currentColor"
                      aria-hidden="true"
                    />
                    <span className="truncate">Starred</span>
                  </button>

                  {starredExpanded && (
                    <ul
                      style={{
                        listStyle: 'none',
                        margin: '2px 0 0',
                        padding: 0,
                      }}
                    >
                      {starredItems.map(({ page, space, href }) => {
                        const isActive = pathname === href;
                        return (
                          <li key={page.id}>
                            <div
                              className="group flex items-center"
                              style={{
                                padding: '5px 8px 5px 10px',
                                borderRadius: 'var(--radius-sm)',
                                fontSize: 13,
                                color: isActive
                                  ? 'var(--text-primary)'
                                  : 'var(--text-secondary)',
                                fontWeight: isActive ? 500 : 400,
                                background: isActive
                                  ? 'var(--bg-primary)'
                                  : 'transparent',
                                transition: 'background 120ms, color 120ms',
                              }}
                              onMouseEnter={(e) => {
                                if (!isActive) {
                                  e.currentTarget.style.background =
                                    'var(--bg-primary)';
                                  e.currentTarget.style.color =
                                    'var(--text-primary)';
                                }
                              }}
                              onMouseLeave={(e) => {
                                if (!isActive) {
                                  e.currentTarget.style.background =
                                    'transparent';
                                  e.currentTarget.style.color =
                                    'var(--text-secondary)';
                                }
                              }}
                            >
                              {space.icon ? (
                                <span
                                  aria-hidden="true"
                                  style={{
                                    width: 14,
                                    height: 14,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    fontSize: 11,
                                    lineHeight: 1,
                                    flexShrink: 0,
                                    marginRight: 6,
                                  }}
                                >
                                  {space.icon}
                                </span>
                              ) : (
                                <span
                                  aria-hidden="true"
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 2,
                                    background: spaceColor(space.id),
                                    flexShrink: 0,
                                    marginRight: 8,
                                  }}
                                />
                              )}
                              <Link
                                href={href}
                                aria-current={isActive ? 'page' : undefined}
                                title={`${page.title} (${space.name})`}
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
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleStar(page.id);
                                }}
                                aria-label={`Unstar ${page.title}`}
                                aria-pressed={true}
                                title="Unstar page"
                                className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 max-md:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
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
                                  color: 'var(--amber-text)',
                                  transition: 'background 120ms, opacity 150ms',
                                  marginLeft: 4,
                                }}
                                onMouseEnter={(e) => {
                                  e.currentTarget.style.background =
                                    'var(--bg-tertiary)';
                                }}
                                onMouseLeave={(e) => {
                                  e.currentTarget.style.background =
                                    'transparent';
                                }}
                              >
                                <Star
                                  style={{ width: 13, height: 13 }}
                                  fill="currentColor"
                                  aria-hidden="true"
                                />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </nav>
              )}

              <nav aria-label="Spaces">
                {spaces?.map((space) => (
                  <SpaceWithPages
                    key={space.id}
                    space={space}
                    pages={pagesBySpaceId?.[space.id] ?? EMPTY_PAGES}
                    workspaceSlug={workspaceSlug}
                    workspaceId={workspaceId}
                    isGuest={isGuest}
                    isAdmin={isAdmin}
                    pathname={pathname}
                    pendingMovePageIds={pendingMovePageIds}
                    starredPageIds={starredPageIdSet}
                    onToggleStar={toggleStar}
                  />
                ))}
              </nav>

              <DragOverlay>
                {activeId && activePageTitle ? (
                  <div
                    style={{
                      padding: '5px 12px',
                      fontSize: 13,
                      fontWeight: 500,
                      color: 'var(--text-primary)',
                      background: 'var(--bg-primary)',
                      border: '0.5px solid var(--border-mid)',
                      borderRadius: 'var(--radius-sm)',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {activePageTitle}
                  </div>
                ) : null}
              </DragOverlay>
            </DndContext>
          )}

          <div style={{ marginTop: 4 }}>
            {/* + New space (owners and admins only) */}
            {workspace &&
              (workspace.role === 'owner' || workspace.role === 'admin') && (
                <CreateSpaceButton workspaceId={workspace.id} />
              )}
          </div>
        </div>

        {/* ── Footer: Account Menu (with Sign out) + Settings (non-guests) ── */}
        <div
          style={{
            borderTop: '0.5px solid var(--border-weak)',
            padding: '8px 10px',
          }}
          className="flex items-center justify-between gap-1.5"
        >
          <DropdownMenu.Root
            open={accountMenuOpen}
            onOpenChange={setAccountMenuOpen}
          >
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Account menu"
                aria-expanded={accountMenuOpen}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-[var(--bg-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
                style={{
                  background: accountMenuOpen
                    ? 'var(--bg-primary)'
                    : 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-medium"
                  style={{
                    background: 'var(--bg-tertiary)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {getUserInitials(currentUser?.name, currentUser?.email)}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className="block truncate text-xs font-medium"
                    style={{ color: 'var(--text-primary)' }}
                    title={currentUser?.email ?? undefined}
                  >
                    {currentUser?.name || currentUser?.email || 'Account'}
                  </span>
                  {currentUser?.name && currentUser?.email && (
                    <span
                      className="block truncate text-[11px]"
                      style={{ color: 'var(--text-tertiary)' }}
                      title={currentUser.email}
                    >
                      {currentUser.email}
                    </span>
                  )}
                </span>
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                side="top"
                align="start"
                sideOffset={8}
                className="z-50 min-w-[200px] rounded-lg border p-1.5 shadow-md"
                style={{
                  background: 'var(--bg-primary)',
                  borderColor: 'var(--border-mid)',
                }}
              >
                {(currentUser?.email || currentUser?.name) && (
                  <>
                    <div
                      className="truncate px-2.5 py-1.5 text-xs"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Signed in as{' '}
                      <span
                        className="font-medium"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {currentUser.email || currentUser.name}
                      </span>
                    </div>
                    <DropdownMenu.Separator
                      className="my-1"
                      style={{
                        height: 1,
                        background: 'var(--border-weak)',
                      }}
                    />
                  </>
                )}
                <DropdownMenu.Item
                  onSelect={() => signOut({ callbackUrl: '/login' })}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium outline-none transition-colors data-[highlighted]:bg-[var(--bg-secondary)]"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <LogOut
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--text-secondary)' }}
                  />
                  <span>Sign out</span>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>

          {!isGuest && (
            <Link
              href={`/${workspaceSlug}/settings`}
              aria-label="Workspace settings"
              className="flex shrink-0 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
              style={{
                width: 28,
                height: 28,
                color: pathname?.startsWith(`/${workspaceSlug}/settings`)
                  ? 'var(--text-primary)'
                  : 'var(--text-tertiary)',
                background: pathname?.startsWith(`/${workspaceSlug}/settings`)
                  ? 'var(--bg-primary)'
                  : 'transparent',
              }}
              title="Settings"
            >
              <Settings style={{ width: 15, height: 15 }} />
            </Link>
          )}
        </div>
      </aside>
    </>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   SpaceWithPages -- space header + collapsible page tree underneath
   ────────────────────────────────────────────────────────────────────────── */

function SpaceWithPages({
  space,
  pages,
  workspaceSlug,
  workspaceId,
  isGuest,
  isAdmin,
  pathname,
  pendingMovePageIds,
  starredPageIds,
  onToggleStar,
}: {
  space: {
    id: string;
    slug: string;
    name: string;
    icon: string | null;
    visibility?: string;
    canEdit?: boolean;
  };
  pages: SidebarPageItem[];
  workspaceSlug: string;
  workspaceId: string;
  isGuest: boolean;
  isAdmin: boolean;
  pathname: string;
  pendingMovePageIds: ReadonlySet<string>;
  starredPageIds: ReadonlySet<string>;
  onToggleStar: (pageId: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState(space.name);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const isActive = pathname.startsWith(`/${workspaceSlug}/${space.slug}`);
  const router = useRouter();
  const utils = trpc.useUtils();
  const canEdit = Boolean(space.canEdit);
  const showOverflowMenu = isAdmin || (!isGuest && canEdit);

  useEffect(() => {
    if (renaming) {
      const id = window.requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
      return () => window.cancelAnimationFrame(id);
    }
  }, [renaming]);

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `space:${space.id}`,
    data: { type: 'space', spaceId: space.id, title: space.name },
    disabled: !canEdit,
  });

  const createPage = trpc.page.create.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: (newPage) => {
      utils.page.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      const pagePath = newPage.filePath
        .replace(`${space.slug}/`, '')
        .replace(/\.md$/, '');
      router.push(`/${workspaceSlug}/${space.slug}/${pagePath}`);
    },
    onError: (error, variables) => {
      toast.error({
        title: 'Could not create page',
        description: formatTrpcError(
          error,
          `A new page could not be created in ${space.name}. Check your connection and try again.`
        ),
        action: {
          label: 'Retry',
          onClick: () => createPage.mutate(variables),
        },
      });
    },
  });

  const updateSpace = trpc.space.update.useMutation({
    onSuccess: () => {
      setActionError(null);
      setRenaming(false);
      utils.space.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      utils.space.getBySlug.invalidate({ workspaceId, slug: space.slug });
    },
    onError: (err) => {
      setActionError(formatTrpcError(err, 'Failed to rename space'));
      setRenaming(false);
    },
  });

  const deleteSpace = trpc.space.delete.useMutation({
    onSuccess: () => {
      setActionError(null);
      setConfirmingDelete(false);
      setMenuOpen(false);
      utils.space.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      if (isActive) {
        router.push(`/${workspaceSlug}`);
      }
    },
    onError: (err) => {
      setActionError(formatTrpcError(err, 'Failed to delete space'));
      setConfirmingDelete(false);
      setMenuOpen(false);
    },
  });

  async function handleCreatePage(e: React.MouseEvent) {
    e.stopPropagation();
    await flushPendingPageSaves();
    createPage.mutate({
      workspaceId,
      spaceId: space.id,
      title: 'Untitled',
      content: '',
    });
  }

  function handleRenameSubmit() {
    if (!renaming) return;
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === space.name) {
      setRenaming(false);
      setRenameValue(space.name);
      return;
    }
    setActionError(null);
    updateSpace.mutate({
      workspaceId,
      spaceId: space.id,
      name: trimmed,
    });
  }

  function handleRenameKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRenameSubmit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setRenaming(false);
      setRenameValue(space.name);
    }
  }

  function handleDeleteSelect(e: Event) {
    if (!confirmingDelete) {
      e.preventDefault();
      setConfirmingDelete(true);
      return;
    }
    e.preventDefault();
    if (deleteSpace.isPending) return;
    deleteSpace.mutate({ workspaceId, spaceId: space.id });
  }

  const hasPages = Boolean(pages && pages.length > 0);

  return (
    <div style={{ marginTop: 4 }}>
      {/* Space header row — droppable target */}
      <div
        ref={setDropRef}
        className="group/space flex items-center"
        style={{
          padding: '5px 6px',
          borderRadius: 'var(--radius-sm)',
          cursor: 'default',
          transition: 'background 120ms',
          background: isOver
            ? 'var(--accent-light)'
            : hovered || menuOpen
              ? 'var(--bg-primary)'
              : 'transparent',
          outline: isOver ? '2px solid var(--accent-text)' : 'none',
          outlineOffset: -2,
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        {/* Expand/collapse toggle */}
        {hasPages ? (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-label={
              expanded ? `Collapse ${space.name}` : `Expand ${space.name}`
            }
            aria-expanded={expanded}
            style={{
              width: 16,
              height: 16,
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
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: 16,
              height: 16,
              flexShrink: 0,
              marginRight: 4,
            }}
          />
        )}

        {/* Space icon or deterministic color dot */}
        {space.icon ? (
          <span
            aria-hidden="true"
            style={{
              width: 14,
              height: 14,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 12,
              lineHeight: 1,
              flexShrink: 0,
              marginRight: 6,
            }}
          >
            {space.icon}
          </span>
        ) : (
          <span
            aria-hidden="true"
            style={{
              width: 12,
              height: 12,
              borderRadius: 3,
              background: spaceColor(space.id),
              flexShrink: 0,
              marginRight: 8,
            }}
          />
        )}

        {/* Space name (inline rename input or link) */}
        {renaming ? (
          <input
            ref={renameInputRef}
            type="text"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={handleRenameKeyDown}
            onBlur={handleRenameSubmit}
            disabled={updateSpace.isPending}
            aria-label="Space name"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 13,
              fontWeight: isActive ? 500 : 400,
              color: 'var(--text-primary)',
              background: 'var(--bg-primary)',
              border: '1px solid var(--accent)',
              borderRadius: 'var(--radius-sm)',
              padding: '0 4px',
              outline: 'none',
              lineHeight: 1.4,
            }}
          />
        ) : (
          <Link
            href={`/${workspaceSlug}/${space.slug}`}
            className="flex items-center gap-1"
            style={{
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              fontSize: 13,
              fontWeight: isActive ? 500 : 400,
              color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
              textDecoration: 'none',
            }}
          >
            <span className="truncate">{space.name}</span>
            {space.visibility === 'private' && (
              <span title="Private space" className="inline-flex shrink-0">
                <Lock
                  aria-label="Private space"
                  style={{
                    width: 11,
                    height: 11,
                    color: 'var(--text-tertiary)',
                  }}
                />
              </span>
            )}
          </Link>
        )}

        {/* + New page button (visible on hover/focus-within/mobile when user can edit space) */}
        {canEdit && !renaming && (
          <button
            type="button"
            onClick={handleCreatePage}
            disabled={createPage.isPending}
            aria-label={`New page in ${space.name}`}
            title="New page"
            className={`${createPage.isPending ? 'opacity-100' : 'opacity-0 group-hover/space:opacity-100 group-focus-within/space:opacity-100 max-md:opacity-100'} transition-opacity`}
            style={{
              width: 20,
              height: 20,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              background: 'transparent',
              border: 'none',
              padding: 0,
              cursor: createPage.isPending ? 'default' : 'pointer',
              color: 'var(--text-tertiary)',
              borderRadius: 4,
              ...(menuOpen ? { opacity: 1 } : {}),
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.background = 'var(--bg-tertiary)')
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.background = 'transparent')
            }
          >
            {createPage.isPending ? (
              <Loader2
                style={{ width: 12, height: 12 }}
                className="animate-spin"
              />
            ) : (
              <Plus style={{ width: 14, height: 14 }} />
            )}
          </button>
        )}

        {/* Space overflow menu (admins: manage + export; non-admin editors: export only) */}
        {showOverflowMenu && !renaming && (
          <DropdownMenu.Root
            open={menuOpen}
            onOpenChange={(open) => {
              setMenuOpen(open);
              if (!open) {
                setConfirmingDelete(false);
              }
            }}
          >
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                onClick={(e) => e.stopPropagation()}
                aria-label={`Space actions for ${space.name}`}
                title="Space actions"
                className="opacity-0 group-hover/space:opacity-100 group-focus-within/space:opacity-100 max-md:opacity-100 transition-opacity"
                style={{
                  width: 20,
                  height: 20,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  background: menuOpen ? 'var(--bg-tertiary)' : 'transparent',
                  border: 'none',
                  padding: 0,
                  cursor: 'pointer',
                  color: menuOpen
                    ? 'var(--text-primary)'
                    : 'var(--text-tertiary)',
                  borderRadius: 4,
                  marginLeft: 2,
                  ...(menuOpen ? { opacity: 1 } : {}),
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--bg-tertiary)')
                }
                onMouseLeave={(e) => {
                  if (!menuOpen) {
                    e.currentTarget.style.background = 'transparent';
                  }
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
                  width: 184,
                  background: 'var(--bg-primary)',
                  border: '0.5px solid var(--border-mid)',
                  borderRadius: 'var(--radius-lg)',
                  boxShadow:
                    '0 4px 12px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04)',
                  padding: 4,
                  zIndex: 50,
                }}
              >
                {isAdmin && (
                  <>
                    <DropdownMenu.Item
                      onSelect={() => {
                        setActionError(null);
                        setRenameValue(space.name);
                        setRenaming(true);
                      }}
                      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]"
                      style={{
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      <Pencil
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--text-tertiary)' }}
                      />
                      <span>Rename space</span>
                    </DropdownMenu.Item>

                    <DropdownMenu.Item
                      onSelect={() => {
                        router.push(
                          `/${workspaceSlug}/settings/spaces?space=${space.id}`
                        );
                      }}
                      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]"
                      style={{
                        color: 'var(--text-secondary)',
                        cursor: 'pointer',
                      }}
                    >
                      <SlidersHorizontal
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--text-tertiary)' }}
                      />
                      <span>Space settings</span>
                    </DropdownMenu.Item>
                  </>
                )}

                <DropdownMenu.Item
                  onSelect={() => {
                    window.open(`/api/export/space/${space.id}`, '_blank');
                  }}
                  className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none transition-colors hover:bg-[var(--bg-secondary)] focus:bg-[var(--bg-secondary)]"
                  style={{
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                  }}
                >
                  <Download
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: 'var(--text-tertiary)' }}
                  />
                  <span>Export as ZIP</span>
                </DropdownMenu.Item>

                {isAdmin && (
                  <>
                    <DropdownMenu.Separator
                      style={{
                        height: 0.5,
                        background: 'var(--border-mid)',
                        margin: '4px 6px',
                      }}
                    />

                    <DropdownMenu.Item
                      onSelect={handleDeleteSelect}
                      className="flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] text-[var(--danger-text)] outline-none transition-colors hover:bg-[var(--danger-bg-subtle)] focus:bg-[var(--danger-bg-subtle)]"
                      style={{ cursor: 'pointer' }}
                    >
                      {deleteSpace.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      )}
                      <span>
                        {confirmingDelete ? 'Confirm delete?' : 'Delete space'}
                      </span>
                    </DropdownMenu.Item>
                  </>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </div>

      {actionError && (
        <p
          role="alert"
          className="px-2 py-0.5 text-[11px] text-[var(--error-text)]"
        >
          {actionError}
        </p>
      )}

      {/* Pages underneath */}
      {expanded && hasPages && pages && (
        <div style={{ marginLeft: 4 }}>
          <PageTree
            pages={pages}
            workspaceSlug={workspaceSlug}
            workspaceId={workspaceId}
            spaceSlug={space.slug}
            spaceId={space.id}
            canEdit={canEdit}
            pendingPageIds={pendingMovePageIds}
            starredPageIds={starredPageIds}
            onToggleStar={onToggleStar}
          />
        </div>
      )}
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────
   CreateSpaceButton -- restyled with dashed-border dot
   ────────────────────────────────────────────────────────────────────────── */

function CreateSpaceButton({ workspaceId }: { workspaceId: string }) {
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  useEffect(() => {
    if (showForm) {
      nameInputRef.current?.focus();
    }
  }, [showForm]);

  const createSpace = trpc.space.create.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => {
      utils.space.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      setName('');
      setIsPrivate(false);
      setShowForm(false);
    },
  });

  function slugify(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    createSpace.mutate({
      workspaceId,
      name: name.trim(),
      slug: slugify(name.trim()),
      visibility: isPrivate ? 'private' : 'open',
    });
  }

  if (!showForm) {
    return (
      <button
        type="button"
        onClick={() => setShowForm(true)}
        className="flex w-full items-center gap-2"
        style={{
          padding: '5px 6px',
          borderRadius: 'var(--radius-sm)',
          fontSize: 13,
          color: 'var(--text-tertiary)',
          background: 'transparent',
          border: 'none',
          cursor: 'pointer',
          transition: 'background 120ms',
        }}
        onMouseEnter={(e) =>
          (e.currentTarget.style.background = 'var(--bg-primary)')
        }
        onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
      >
        <span
          style={{
            width: 14,
            height: 14,
            borderRadius: 4,
            border: '1.5px dashed var(--border-mid)',
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Plus style={{ width: 8, height: 8 }} />
        </span>
        <span>New space</span>
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} style={{ padding: '4px 6px' }}>
      <input
        ref={nameInputRef}
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Space name"
        aria-label="Space name"
        style={{
          display: 'block',
          width: '100%',
          background: 'var(--bg-primary)',
          border: '0.5px solid var(--border-weak)',
          borderRadius: 'var(--radius-sm)',
          padding: '4px 8px',
          fontSize: 12,
          color: 'var(--text-primary)',
          outline: 'none',
        }}
      />
      <label
        className="mt-1.5 flex cursor-pointer items-center gap-1.5 select-none"
        style={{ fontSize: 11, color: 'var(--text-secondary)' }}
      >
        <input
          type="checkbox"
          checked={isPrivate}
          onChange={(e) => setIsPrivate(e.target.checked)}
        />
        <Lock style={{ width: 10, height: 10 }} />
        <span>Private space</span>
      </label>
      <div className="mt-1.5 flex gap-1.5">
        <button
          type="submit"
          disabled={createSpace.isPending || !name.trim()}
          title={!name.trim() ? 'Enter a space name to create' : undefined}
          className="transition-colors hover:bg-[var(--accent-hover)]"
          style={{
            borderRadius: 'var(--radius-sm)',
            background: 'var(--accent)',
            color: '#ffffff',
            padding: '2px 8px',
            fontSize: 11,
            fontWeight: 500,
            border: 'none',
            cursor: 'pointer',
            opacity: createSpace.isPending || !name.trim() ? 0.5 : 1,
          }}
        >
          {createSpace.isPending ? 'Creating...' : 'Create'}
        </button>
        <button
          type="button"
          onClick={() => {
            setShowForm(false);
            setName('');
          }}
          style={{
            borderRadius: 'var(--radius-sm)',
            background: 'transparent',
            border: 'none',
            padding: '2px 8px',
            fontSize: 11,
            color: 'var(--text-tertiary)',
            cursor: 'pointer',
          }}
        >
          Cancel
        </button>
      </div>
      {createSpace.error && (
        <p className="mt-1 text-xs text-[var(--error-text)]">
          {formatTrpcError(createSpace.error)}
        </p>
      )}
    </form>
  );
}
