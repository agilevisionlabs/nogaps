'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter } from 'next/navigation';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { trpc } from '@/lib/trpc';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';
import { formatTrpcError } from '@/lib/format-error';
import type {
  SidebarPageItem,
  SidebarWorkspaceSummary,
} from '@/server/sidebar-bootstrap';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { toast } from '@/lib/toast-store';
import { PageTree } from './page-tree';
import {
  Plus,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Download,
  Settings,
  LogOut,
  Lock,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  Check,
  LayoutGrid,
} from 'lucide-react';
import { signOut } from 'next-auth/react';
import { SearchDialog, openCommandPalette } from '@/components/search-dialog';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  DragStartEvent,
  DragEndEvent,
  DragOverEvent,
  useDroppable,
} from '@dnd-kit/core';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'nogaps:sidebar-collapsed';

/** Deterministic palette for space dots (when no icon/emoji is set). */
const SPACE_COLORS = [
  '#7f77dd',
  '#e06c75',
  '#e5c07b',
  '#61afef',
  '#56b6c2',
  '#c678dd',
  '#98c379',
  '#d19a66',
];

function spaceColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return SPACE_COLORS[Math.abs(hash) % SPACE_COLORS.length];
}

const EMPTY_PAGES: SidebarPageItem[] = [];

export function Sidebar({
  initialWorkspace,
  forceExpanded = false,
  renderSearchDialog = true,
}: {
  initialWorkspace?: SidebarWorkspaceSummary;
  forceExpanded?: boolean;
  renderSearchDialog?: boolean;
} = {}) {
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  /* ── Persist collapsed state across reloads ── */
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (saved === 'true') {
        setCollapsed(true);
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

  /* ── DnD state ── */
  const [activeId, setActiveId] = useState<string | null>(null);
  const [activePageTitle, setActivePageTitle] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [pendingMovePageIds, setPendingMovePageIds] = useState<Set<string>>(
    () => new Set()
  );
  const pendingMoveTitlesRef = useRef<Map<string, string>>(new Map());

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const {
    data: fetchedWorkspace,
    isLoading: fetchedWsLoading,
    error: fetchedWsError,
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
  const wsError = initialWorkspace ? null : fetchedWsError;
  const spaces = bootstrapData?.spaces;
  const pagesBySpaceId = bootstrapData?.pagesBySpaceId;
  const spacesLoading = bootstrapLoading && !bootstrapData;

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
    onSuccess: () => {
      utils.page.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      utils.page.getByPath.invalidate();
    },
    onError: (error, variables) => {
      const movedTitle = pendingMoveTitlesRef.current.get(variables.pageId);
      const fallback = movedTitle
        ? `${movedTitle} could not be moved. Check your connection and try again.`
        : 'The page could not be moved. Check your connection and try again.';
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
    const id = String(event.active.id);
    setActiveId(id);
    const data = event.active.data.current;
    setActivePageTitle(data?.title ?? null);
  }

  function handleDragOver(event: DragOverEvent) {
    setOverId(event.over ? String(event.over.id) : null);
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
      movePage.mutate({ workspaceId, pageId, parentPageId: droppedOverId });
    }
  }

  /* SearchDialog — always mounted once (portal-based, works even when collapsed) */
  const searchDialog =
    renderSearchDialog && workspace ? (
      <SearchDialog workspaceId={workspace.id} workspaceSlug={workspaceSlug} />
    ) : null;

  const isCollapsed = forceExpanded ? false : collapsed;
  const isGuest = workspace?.role === 'guest';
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

        {/* ── Quick search button ── */}
        <div style={{ margin: '4px 10px 6px' }}>
          <button
            type="button"
            onClick={() => openCommandPalette({ mode: 'search' })}
            aria-label="Quick search"
            className="flex w-full items-center gap-2 text-left transition-colors hover:border-[var(--border-mid)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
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
        </div>

        {/* ── Scrollable area ── */}
        <div
          className="flex-1 overflow-y-auto"
          style={{ padding: '0 8px 8px' }}
        >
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
              onDragStart={handleDragStart}
              onDragOver={handleDragOver}
              onDragEnd={handleDragEnd}
            >
              <nav aria-label="Spaces">
                {spaces?.map((space) => (
                  <SpaceWithPages
                    key={space.id}
                    space={space}
                    pages={pagesBySpaceId?.[space.id] ?? EMPTY_PAGES}
                    workspaceSlug={workspaceSlug}
                    workspaceId={workspaceId}
                    isGuest={isGuest}
                    pathname={pathname}
                    pendingMovePageIds={pendingMovePageIds}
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

        {/* ── Footer: Signed-in User Identity + Settings (non-guests) + Sign out ── */}
        <div
          style={{
            borderTop: '0.5px solid var(--border-weak)',
            padding: '8px 12px',
          }}
          className="flex items-center justify-between gap-2"
        >
          <div className="min-w-0 flex-1">
            {currentUser && (
              <>
                <p
                  className="truncate text-xs font-medium"
                  style={{ color: 'var(--text-primary)' }}
                  title={currentUser.email}
                >
                  {currentUser.name || currentUser.email}
                </p>
                {currentUser.name && currentUser.email && (
                  <p
                    className="truncate text-[11px]"
                    style={{ color: 'var(--text-tertiary)' }}
                    title={currentUser.email}
                  >
                    {currentUser.email}
                  </p>
                )}
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isGuest && (
              <Link
                href={`/${workspaceSlug}/settings`}
                aria-label="Workspace settings"
                className="flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-tertiary)',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  transition: 'background 120ms',
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.background = 'var(--bg-primary)')
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.background = 'transparent')
                }
                title="Settings"
              >
                <Settings style={{ width: 14, height: 14 }} />
              </Link>
            )}
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: '/login' })}
              aria-label="Sign out"
              className="flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent-text)]"
              style={{
                width: 26,
                height: 26,
                borderRadius: 'var(--radius-sm)',
                color: 'var(--text-tertiary)',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                transition: 'background 120ms',
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = 'var(--bg-primary)')
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = 'transparent')
              }
              title="Sign out"
            >
              <LogOut style={{ width: 14, height: 14 }} />
            </button>
          </div>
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
  pathname,
  pendingMovePageIds,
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
  pathname: string;
  pendingMovePageIds: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState(true);
  const [hovered, setHovered] = useState(false);
  const isActive = pathname.startsWith(`/${workspaceSlug}/${space.slug}`);
  const router = useRouter();
  const utils = trpc.useUtils();
  const canEdit = Boolean(space.canEdit);

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `space:${space.id}`,
    data: { type: 'space', spaceId: space.id },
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
            : hovered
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

        {/* Space color dot */}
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

        {/* Space name as link */}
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

        {/* Export space as ZIP (visible on hover/focus-within/mobile for non-guest editors) */}
        {!isGuest && canEdit && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              window.open(`/api/export/space/${space.id}`, '_blank');
            }}
            aria-label={`Export ${space.name} as ZIP`}
            title="Export as ZIP"
            className="opacity-0 group-hover/space:opacity-100 group-focus-within/space:opacity-100 max-md:opacity-100 transition-opacity"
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
              cursor: 'pointer',
              color: 'var(--text-tertiary)',
              borderRadius: 4,
            }}
            onMouseEnter={(e) =>
              (e.currentTarget.style.background = 'var(--bg-tertiary)')
            }
            onMouseLeave={(e) =>
              (e.currentTarget.style.background = 'transparent')
            }
          >
            <Download style={{ width: 12, height: 12 }} />
          </button>
        )}

        {/* + New page button (visible on hover/focus-within/mobile when user can edit space) */}
        {canEdit && (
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
      </div>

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
