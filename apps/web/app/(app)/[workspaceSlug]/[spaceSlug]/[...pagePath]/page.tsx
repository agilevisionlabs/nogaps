'use client';

import {
  Suspense,
  memo,
  useId,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useParams, useSearchParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { copyTextToClipboard } from '@/lib/clipboard';
import { formatTrpcError } from '@/lib/format-error';
import { useCollabUrl } from '@/components/runtime-config';
import { useWorkspace } from '@/components/workspace-shell';
import { useDocumentTitle } from '@/lib/use-document-title';
import {
  MOBILE_NAV_DRAWER_ID,
  openMobileNav,
  subscribeMobileNav,
} from '@/lib/mobile-nav';
import { registerPendingSaveFlusher } from '@/lib/pending-save-coordinator';
import { useToggleStar } from '@/lib/use-star-toggle';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import {
  MilkdownEditor,
  type MilkdownEditorHandle,
} from '@/components/editor/milkdown-editor';
import { charCount, wordCount } from '@/components/editor/text-metrics';
import {
  subscribeLiveContentUpdates,
  type LiveContentSource,
} from '@/components/editor/live-content-source';
import {
  DEFAULT_EDITOR_FORMATTING_STATE,
  areFormattingStatesEqual,
  findTableCellSelection,
  type ActiveBlockType,
  type EditorFormattingState,
} from '@/components/editor/formatting-state';
import {
  buildMarkdownImageTitle,
  DEFAULT_MARKDOWN_IMAGE_PRESENTATION,
  parseMarkdownImageTitle,
  type MarkdownImageAlignment,
  type MarkdownImageSize,
} from '@nogaps/markdown/src/image-presentation';
import type {
  CollabConnectionStatus,
  CollabPeer,
} from '@/components/editor/collab-provider';
import { sanitizeLinkHref } from '@/components/editor/markdown-input-rules';
import { resolveFromPage, stripPageLinkQuery } from '@/lib/portable-paths';
import { FormField } from '@/components/ui/form-field';
import { ErrorBoundary } from '@/components/ui/error-boundary';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { DocumentSkeleton } from '@/components/ui/route-skeletons';
import {
  Loader2,
  RotateCcw,
  List,
  ListOrdered,
  Link2,
  Unlink,
  ExternalLink,
  Code,
  Braces,
  Table2,
  Image as ImageIcon,
  FileText,
  Quote,
  ChevronDown,
  Check,
  Menu,
  X,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  Star,
} from 'lucide-react';
import {
  buildCollapsedDiffSegments,
  buildDiffRows,
  type DiffRow,
} from '@/components/editor/revision-diff-hunks';
import { CommentSection } from '@/components/comments/comment-section';
import { ShareDialog } from '@/components/sharing/share-dialog';
import type { WorkspaceRole } from '@nogaps/shared';
import {
  type CmdKey,
  commandsCtx,
  editorViewCtx,
  type Editor,
} from '@milkdown/core';
import {
  toggleStrongCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  wrapInHeadingCommand,
  wrapInBulletListCommand,
  wrapInOrderedListCommand,
  liftListItemCommand,
  createCodeBlockCommand,
  wrapInBlockquoteCommand,
  insertHrCommand,
  toggleLinkCommand,
  updateLinkCommand,
  turnIntoTextCommand,
} from '@milkdown/preset-commonmark';
import {
  addColAfterCommand,
  addColBeforeCommand,
  addRowAfterCommand,
  addRowBeforeCommand,
  deleteSelectedCellsCommand,
  insertTableCommand,
  selectColCommand,
  selectRowCommand,
  toggleStrikethroughCommand,
} from '@milkdown/preset-gfm';
import { lift } from '@milkdown/prose/commands';
import { NodeSelection } from '@milkdown/prose/state';

/* ─── helpers ────────────────────────────────────────────────────────────── */

function relativeDate(date: Date | string | null | undefined): string {
  if (!date) return '';
  const d = new Date(date);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Updated just now';
  if (diffMin < 60) return `Updated ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Updated ${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Updated yesterday';
  if (diffDay < 7) return `Updated ${diffDay}d ago`;
  return `Updated ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function callCmd<P>(editor: Editor, command: { key: CmdKey<P> }, payload?: P) {
  editor.action((ctx) => {
    ctx.get(commandsCtx).call(command.key, payload);
    try {
      ctx.get(editorViewCtx).focus();
    } catch {
      // Ignore if editor view is not mounted
    }
  });
}

/* ─── styles (inline objects for elements that need CSS vars) ────────── */

const topBarStyle: React.CSSProperties = {
  minHeight: 44,
  borderBottom: '0.5px solid var(--border-weak)',
  background: 'var(--bg-primary)',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  padding: '6px 16px',
  gap: 8,
};

const fmtBarStyle: React.CSSProperties = {
  borderBottom: '0.5px solid var(--border-weak)',
  background: 'var(--bg-primary)',
  zIndex: 9,
  display: 'flex',
  flexWrap: 'nowrap',
  alignItems: 'center',
  gap: 2,
  padding: '5px 16px',
  minHeight: 38,
  overflowX: 'auto',
  scrollbarWidth: 'none',
};

const tabBarStyle: React.CSSProperties = {
  borderBottom: '0.5px solid var(--border-weak)',
  background: 'var(--bg-primary)',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 4,
  padding: '4px 16px',
  minHeight: 38,
};

const statusBarStyle: React.CSSProperties = {
  minHeight: 36,
  borderTop: '0.5px solid var(--border-weak)',
  background: 'var(--bg-primary)',
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '6px 16px',
  gap: 12,
  fontSize: 12,
  lineHeight: '16px',
  color: 'var(--text-tertiary)',
  position: 'sticky',
  bottom: 0,
  zIndex: 10,
};

/* ─── Main page component ──────────────────────────────────────────────── */

function PageLoadingFallback({
  workspaceName,
  spaceName,
}: {
  workspaceName?: string;
  spaceName?: string;
} = {}) {
  return (
    <DocumentSkeleton
      showMobileTopBar
      workspaceName={workspaceName}
      spaceName={spaceName}
    />
  );
}

function DocumentMobileFallbackHeader({
  workspaceSlug,
  workspaceName,
}: {
  workspaceSlug: string;
  workspaceName: string;
}) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => subscribeMobileNav(setMobileNavOpen), []);

  return (
    <header
      className="flex h-11 shrink-0 items-center gap-2.5 px-3 md:hidden"
      style={{
        borderBottom: '0.5px solid var(--border-weak)',
        background: 'var(--bg-primary)',
      }}
    >
      <button
        type="button"
        aria-label="Open navigation"
        aria-expanded={mobileNavOpen}
        aria-controls={MOBILE_NAV_DRAWER_ID}
        onClick={(e) => openMobileNav(e.currentTarget)}
        className="flex h-8 w-8 items-center justify-center rounded-md"
        style={{
          color: 'var(--text-secondary)',
          background: 'transparent',
        }}
      >
        <Menu className="h-4 w-4" />
      </button>
      <Link
        href={`/${workspaceSlug}`}
        className="flex min-w-0 items-center gap-2 text-sm font-medium"
        style={{ color: 'var(--text-primary)' }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logo-icon.svg"
          alt=""
          style={{ width: 20, height: 20, flexShrink: 0 }}
        />
        <span className="truncate">{workspaceName}</span>
      </Link>
    </header>
  );
}

export default function PageViewPage() {
  return (
    <Suspense fallback={<PageLoadingFallback />}>
      <PageViewContent />
    </Suspense>
  );
}

function PageViewContent() {
  const params = useParams<{
    workspaceSlug: string;
    spaceSlug: string;
    pagePath: string[];
  }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const { workspaceSlug, spaceSlug, pagePath } = params;
  const pagePathStr = pagePath.join('/');
  const rawView = searchParams.get('view');
  const view = rawView === 'history' || rawView === 'comments' ? rawView : null;
  const isRestoredParam = searchParams.get('restored') === '1';

  const workspace = useWorkspace();

  const filePath = `${spaceSlug}/${pagePathStr}.md`;

  const {
    data: page,
    isLoading: pageLoading,
    error: pageError,
    refetch: refetchPage,
    isFetching: pageFetching,
  } = useQuery(
    trpc.page.getByPath.queryOptions({
      workspaceId: workspace.id,
      filePath,
    })
  );

  // Lift title & live path state keyed to the current route filePath so
  // navigating to another page resets them without an effect.
  const [liveTitleState, setLiveTitleState] = useState<{
    forPath: string;
    title: string;
  } | null>(null);
  const [liveFilePathState, setLiveFilePathState] = useState<{
    forPath: string;
    filePath: string;
  } | null>(null);
  const [restoreNonce, setRestoreNonce] = useState(0);
  const [historyResetNonce, setHistoryResetNonce] = useState(0);
  const [restoredDismissed, setRestoredDismissed] = useState(false);
  const [localRestoredNotice, setLocalRestoredNotice] = useState(false);
  const liveContentSourceRef = useRef<LiveContentSource | null>(null);

  const liveTitle =
    liveTitleState?.forPath === filePath ? liveTitleState.title : null;
  const liveFilePath =
    liveFilePathState?.forPath === filePath ? liveFilePathState.filePath : null;
  const showRestoredNotice =
    (isRestoredParam && !restoredDismissed) || localRestoredNotice;
  const editorKey = `${page?.id ?? ''}:${restoreNonce}`;

  const setLiveTitle = useCallback(
    (nextTitle: string) => {
      setLiveTitleState({ forPath: filePath, title: nextTitle });
    },
    [filePath]
  );

  const setLiveFilePath = useCallback(
    (nextFilePath: string) => {
      setLiveFilePathState({ forPath: filePath, filePath: nextFilePath });
    },
    [filePath]
  );

  const canonicalFilePath = page?.canonicalFilePath ?? page?.filePath ?? null;
  const needsCanonicalRedirect = Boolean(
    canonicalFilePath && canonicalFilePath !== filePath
  );
  const hasInvalidView =
    rawView !== null && rawView !== 'history' && rawView !== 'comments';

  useEffect(() => {
    if (!page && !hasInvalidView) return;
    if (!needsCanonicalRedirect && !hasInvalidView) return;

    const targetFilePath = canonicalFilePath ?? filePath;
    const targetPagePath = targetFilePath.replace(/\.md$/, '');
    const nextParams = new URLSearchParams(searchParams.toString());
    if (hasInvalidView) {
      nextParams.delete('view');
    }
    const qs = nextParams.toString();
    const targetBase = `/${workspaceSlug}/${targetPagePath}`;
    router.replace(qs ? `${targetBase}?${qs}` : targetBase);
  }, [
    page,
    needsCanonicalRedirect,
    hasInvalidView,
    canonicalFilePath,
    filePath,
    searchParams,
    workspaceSlug,
    router,
  ]);

  const handleDismissRestoredNotice = useCallback(() => {
    setRestoredDismissed(true);
    setLocalRestoredNotice(false);
  }, []);

  const handleRestored = useCallback(() => {
    setRestoreNonce((n) => n + 1);
    setLocalRestoredNotice(true);
  }, []);

  const isPanelOpen = view === 'history' || view === 'comments';
  const effectiveFilePathForClose = liveFilePath ?? page?.filePath ?? filePath;
  const effectiveSpaceSlugForClose =
    effectiveFilePathForClose.split('/')[0] ?? spaceSlug;
  const effectivePagePathForClose = effectiveFilePathForClose
    .replace(`${effectiveSpaceSlugForClose}/`, '')
    .replace(/\.md$/, '');
  const basePathForClose = `/${workspaceSlug}/${effectiveSpaceSlugForClose}/${effectivePagePathForClose}`;

  const handleClosePanel = useCallback(() => {
    router.push(basePathForClose, { scroll: false });
  }, [router, basePathForClose]);

  useEffect(() => {
    if (!isPanelOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'TEXTAREA' ||
          target.tagName === 'INPUT' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'
        )
      ) {
        return;
      }
      handleClosePanel();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isPanelOpen, handleClosePanel]);

  const workspaceId = workspace.id;
  const handleDocReset = useCallback(async () => {
    const targetFilePath = liveFilePath ?? filePath;
    await queryClient.invalidateQueries(
      trpc.page.getByPath.queryFilter({ workspaceId, filePath })
    );
    if (targetFilePath !== filePath) {
      await queryClient.invalidateQueries(
        trpc.page.getByPath.queryFilter({
          workspaceId,
          filePath: targetFilePath,
        })
      );
    }
    try {
      const fresh = await queryClient.fetchQuery(
        trpc.page.getByPath.queryOptions(
          { workspaceId, filePath: targetFilePath },
          { staleTime: 0 }
        )
      );
      queryClient.setQueryData(
        trpc.page.getByPath.queryKey({ workspaceId, filePath }),
        fresh
      );
      if (targetFilePath !== filePath) {
        queryClient.setQueryData(
          trpc.page.getByPath.queryKey({
            workspaceId,
            filePath: targetFilePath,
          }),
          fresh
        );
      }
    } catch {
      // Fallback: invalidation above already marked queries stale
    }
    await queryClient.invalidateQueries(trpc.page.history.pathFilter());
    setRestoreNonce((n) => n + 1);
    setLocalRestoredNotice(true);
  }, [queryClient, trpc, workspaceId, filePath, liveFilePath]);

  useDocumentTitle([liveTitle ?? page?.title, page?.spaceName]);

  // 1. Loading & terminal error states
  if (pageLoading && !pageError) {
    return (
      <PageLoadingFallback
        workspaceName={workspace.name}
        spaceName={spaceSlug}
      />
    );
  }

  if (pageError) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <DocumentMobileFallbackHeader
          workspaceSlug={workspaceSlug}
          workspaceName={workspace.name}
        />
        <div className="flex-1">
          <QueryErrorState
            error={pageError}
            resource="page"
            onRetry={() => {
              void refetchPage();
            }}
            isRetrying={pageFetching}
            actionHref={`/${workspaceSlug}`}
            actionLabel="Return to workspace"
          />
        </div>
      </div>
    );
  }

  if (!page) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <DocumentMobileFallbackHeader
          workspaceSlug={workspaceSlug}
          workspaceName={workspace.name}
        />
        <div className="flex-1">
          <QueryErrorState
            error={{ data: { code: 'NOT_FOUND' } }}
            resource="page"
            actionHref={`/${workspaceSlug}`}
            actionLabel="Return to workspace"
          />
        </div>
      </div>
    );
  }

  if (needsCanonicalRedirect) {
    return (
      <PageLoadingFallback
        workspaceName={workspace.name}
        spaceName={page.spaceName ?? spaceSlug}
      />
    );
  }

  const effectiveFilePath = liveFilePath ?? page.filePath;
  const effectiveSpaceSlug = effectiveFilePath.split('/')[0] ?? spaceSlug;
  const effectivePagePath = effectiveFilePath
    .replace(`${effectiveSpaceSlug}/`, '')
    .replace(/\.md$/, '');
  const basePath = `/${workspaceSlug}/${effectiveSpaceSlug}/${effectivePagePath}`;
  const displayTitle = liveTitle ?? page.title;
  const spaceDisplayName = page.spaceName ?? spaceSlug;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <header
        className="z-20 shrink-0"
        style={{ background: 'var(--bg-primary)' }}
      >
        {/* ── Top bar ─────────────────────────────────────────────────── */}
        <TopBar
          workspaceSlug={workspaceSlug}
          workspaceName={workspace.name}
          spaceSlug={effectiveSpaceSlug}
          spaceName={spaceDisplayName}
          ancestors={page.ancestors ?? []}
          pageTitle={displayTitle}
          workspaceId={workspace.id}
          pageId={page.id}
          pagePath={effectivePagePath}
          canManageSharing={page.canManageSharing}
          canPublish={page.canPublish}
          currentUserRole={workspace.role}
        />

        {/* ── Tab bar (always rendered on document views) ──────────────── */}
        <ViewTabBar
          basePath={basePath}
          view={view}
          commentCount={page.commentCount ?? 0}
          canEdit={page.canEdit}
        />
      </header>

      {/* ── Split content area: live editor + optional docked panel ──── */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Primary editor column — always mounted across Edit/History/Comments */}
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          style={{ background: 'var(--editor-bg)' }}
        >
          <PageEditor
            key={editorKey}
            restoreNonce={restoreNonce}
            workspaceId={workspace.id}
            workspaceSlug={workspaceSlug}
            spaceId={page.spaceId}
            spaceSlug={effectiveSpaceSlug}
            pageId={page.id}
            initialTitle={page.title}
            initialContent={page.content}
            initialFilePath={effectiveFilePath}
            requestedFilePath={filePath}
            lastModifiedAt={page.lastModifiedAt}
            authors={page.frontmatter?.authors}
            tags={page.frontmatter?.tags}
            canEdit={page.canEdit}
            showRestoredNotice={showRestoredNotice}
            onDismissRestoredNotice={handleDismissRestoredNotice}
            onDocReset={handleDocReset}
            onTitleChange={setLiveTitle}
            onFilePathChange={setLiveFilePath}
            liveContentSourceRef={liveContentSourceRef}
          />
        </div>

        {/* Docked right-hand panel on wide desktop (>=1280px), slide-over drawer below 1280px */}
        {isPanelOpen && (
          <>
            <div
              className="fixed inset-0 z-30 bg-black/40 xl:hidden"
              aria-hidden="true"
              onClick={handleClosePanel}
            />
            <aside
              aria-label={
                view === 'comments' ? 'Comments panel' : 'Version history panel'
              }
              className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[420px] flex-col overflow-hidden shadow-xl xl:static xl:inset-auto xl:z-auto xl:h-full xl:w-[400px] xl:max-w-[420px] xl:shrink-0 xl:border-l xl:shadow-none"
              style={{
                background: 'var(--bg-primary)',
                borderColor: 'var(--border-weak)',
              }}
            >
              {view === 'comments' ? (
                <CommentSection
                  workspaceId={workspace.id}
                  pageId={page.id}
                  currentUserId={workspace.currentUserId}
                  docked
                  onClose={handleClosePanel}
                />
              ) : (
                <ErrorBoundary
                  title="Unable to display version history"
                  description="An unexpected error interrupted version history. Your sidebar and document are still available."
                  resetLabel="Reload history"
                  resetKeys={[page.id, view]}
                  onReset={() => setHistoryResetNonce((n) => n + 1)}
                  secondaryAction={{
                    label: 'Return to document',
                    href: basePath,
                  }}
                >
                  <PageHistory
                    key={`${page.id}:${historyResetNonce}`}
                    workspaceId={workspace.id}
                    pageId={page.id}
                    pageFilePath={effectiveFilePath}
                    requestedFilePath={filePath}
                    basePath={basePath}
                    canEdit={page.canEdit}
                    initialContent={page.content}
                    editorKey={editorKey}
                    liveContentSourceRef={liveContentSourceRef}
                    onRestored={handleRestored}
                    onClose={handleClosePanel}
                  />
                </ErrorBoundary>
              )}
            </aside>
          </>
        )}
      </div>
    </div>
  );
}

/* ─── Top bar ──────────────────────────────────────────────────────────── */

const TopBar = memo(function TopBar({
  workspaceSlug,
  workspaceName,
  spaceSlug,
  spaceName,
  ancestors,
  pageTitle,
  workspaceId,
  pageId,
  pagePath,
  canManageSharing,
  canPublish,
  currentUserRole,
}: {
  workspaceSlug: string;
  workspaceName: string;
  spaceSlug: string;
  spaceName: string;
  ancestors: Array<{ id: string; title: string; filePath: string }>;
  pageTitle: string;
  workspaceId: string;
  pageId: string;
  pagePath: string;
  canManageSharing: boolean;
  canPublish: boolean;
  currentUserRole: WorkspaceRole;
}) {
  const [copied, setCopied] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const trpc = useTRPC();
  const { data: isStarred = false } = useQuery(
    trpc.workspace.bootstrap.queryOptions(
      { workspaceId },
      {
        enabled: !!workspaceId,
        select: (data) => data.starredPageIds.includes(pageId),
      }
    )
  );
  const { toggleStar } = useToggleStar(workspaceId);

  useEffect(() => subscribeMobileNav(setMobileNavOpen), []);

  const handleCopyLink = useCallback(async () => {
    // Read pathname directly so a slug rename via history.replaceState is reflected
    const url = `${window.location.origin}${window.location.pathname}`;
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }, []);

  return (
    <div style={topBarStyle}>
      {/* Mobile drawer trigger */}
      <button
        type="button"
        aria-label="Open navigation"
        aria-expanded={mobileNavOpen}
        aria-controls={MOBILE_NAV_DRAWER_ID}
        onClick={(e) => openMobileNav(e.currentTarget)}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border md:hidden hover:bg-[var(--bg-secondary)]"
        style={{
          borderColor: 'var(--border-mid)',
          color: 'var(--text-secondary)',
        }}
      >
        <Menu className="h-4 w-4" />
      </button>

      {/* Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs"
      >
        <Link
          href={`/${workspaceSlug}`}
          style={{
            color: 'var(--text-secondary)',
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
          className="hover:!text-[var(--text-primary)]"
        >
          {workspaceName}
        </Link>
        <span
          aria-hidden="true"
          style={{
            color: 'var(--text-tertiary)',
            opacity: 0.4,
            userSelect: 'none',
          }}
        >
          /
        </span>
        <Link
          href={`/${workspaceSlug}/${spaceSlug}`}
          style={{
            color: 'var(--text-secondary)',
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
          className="hover:!text-[var(--text-primary)]"
        >
          {spaceName}
        </Link>
        {ancestors.map((anc) => (
          <span
            key={anc.id}
            className="inline-flex items-center gap-1.5 min-w-0"
          >
            <span
              aria-hidden="true"
              style={{
                color: 'var(--text-tertiary)',
                opacity: 0.4,
                userSelect: 'none',
              }}
            >
              /
            </span>
            <Link
              href={`/${workspaceSlug}/${anc.filePath.replace(/\.md$/, '')}`}
              style={{
                color: 'var(--text-secondary)',
                textDecoration: 'none',
              }}
              className="max-w-[160px] truncate hover:!text-[var(--text-primary)]"
            >
              {anc.title}
            </Link>
          </span>
        ))}
        <span
          aria-hidden="true"
          style={{
            color: 'var(--text-tertiary)',
            opacity: 0.4,
            userSelect: 'none',
          }}
        >
          /
        </span>
        <span
          className="truncate"
          style={{
            color: 'var(--text-primary)',
            fontWeight: 500,
          }}
        >
          {pageTitle}
        </span>
      </nav>

      {/* Actions */}
      <div className="flex shrink-0 items-center gap-1.5">
        {/* Star / Unstar */}
        <button
          type="button"
          onClick={() => toggleStar(pageId)}
          aria-label={isStarred ? 'Unstar page' : 'Star page'}
          aria-pressed={isStarred}
          title={isStarred ? 'Unstar page' : 'Star page'}
          style={{
            color: isStarred ? 'var(--amber-text)' : 'var(--text-secondary)',
            background: isStarred ? 'var(--amber-bg)' : 'transparent',
            border: isStarred
              ? '0.5px solid transparent'
              : '0.5px solid var(--border-mid)',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer',
          }}
          className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
        >
          <Star
            className="h-3.5 w-3.5"
            fill={isStarred ? 'currentColor' : 'none'}
            aria-hidden="true"
          />
          <span className="hidden sm:inline">
            {isStarred ? 'Starred' : 'Star'}
          </span>
        </button>

        {/* Copy link */}
        <button
          type="button"
          onClick={() => void handleCopyLink()}
          style={{
            color: copied ? 'var(--teal-text)' : 'var(--text-secondary)',
            background: copied ? 'var(--teal-bg)' : 'transparent',
            border: copied
              ? '0.5px solid transparent'
              : '0.5px solid var(--border-mid)',
            borderRadius: 'var(--radius-md)',
            cursor: 'pointer',
          }}
          className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Link2 className="h-3.5 w-3.5" />
          )}
          {copied ? 'Copied' : 'Copy link'}
        </button>

        {/* Share */}
        {canManageSharing && (
          <ShareDialog
            workspaceId={workspaceId}
            pageId={pageId}
            pagePath={pagePath}
            spaceSlug={spaceSlug}
            workspaceSlug={workspaceSlug}
            canPublish={canPublish}
            currentUserRole={currentUserRole}
          />
        )}
      </div>
    </div>
  );
});

/* ─── Format toolbar ───────────────────────────────────────────────────── */

function FmtSep() {
  return (
    <div
      style={{
        width: 0.5,
        height: 16,
        background: 'var(--border-weak)',
        margin: '0 4px',
        flexShrink: 0,
      }}
    />
  );
}

function FmtBtn({
  ref,
  children,
  title,
  ariaLabel,
  active,
  style: extraStyle,
  className,
  onClick,
  onMouseDown,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: React.Ref<HTMLButtonElement>;
  ariaLabel?: string;
  active?: boolean;
}) {
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      onMouseDown={(e) => {
        e.preventDefault();
        onMouseDown?.(e);
      }}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={active}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        minWidth: 28,
        padding: '4px 7px',
        fontSize: 13,
        color: active ? 'var(--purple-text)' : 'var(--text-secondary)',
        background: active ? 'var(--accent-light)' : 'none',
        border: 'none',
        borderRadius: 5,
        cursor: 'pointer',
        transition: 'background 120ms, color 120ms',
        ...extraStyle,
      }}
      className={[
        active
          ? 'hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-info)]'
          : 'hover:bg-[var(--bg-secondary)] hover:!text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-info)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </button>
  );
}

const BLOCK_TYPE_LABELS: Record<ActiveBlockType, string> = {
  body: 'Body',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  code_block: 'Code block',
};

const BLOCK_TYPE_ITEMS: Array<{
  value: 'body' | 'h1' | 'h2' | 'h3';
  label: string;
  macShortcut: string;
  winShortcut: string;
  run: (editor: Editor) => void;
}> = [
  {
    value: 'body',
    label: 'Body',
    macShortcut: '⌘⌥0',
    winShortcut: 'Ctrl+Alt+0',
    run: (editor) => callCmd(editor, turnIntoTextCommand),
  },
  {
    value: 'h1',
    label: 'Heading 1',
    macShortcut: '⌘⌥1',
    winShortcut: 'Ctrl+Alt+1',
    run: (editor) => callCmd(editor, wrapInHeadingCommand, 1),
  },
  {
    value: 'h2',
    label: 'Heading 2',
    macShortcut: '⌘⌥2',
    winShortcut: 'Ctrl+Alt+2',
    run: (editor) => callCmd(editor, wrapInHeadingCommand, 2),
  },
  {
    value: 'h3',
    label: 'Heading 3',
    macShortcut: '⌘⌥3',
    winShortcut: 'Ctrl+Alt+3',
    run: (editor) => callCmd(editor, wrapInHeadingCommand, 3),
  },
];

const TOOLBAR_IMAGE_SIZE_OPTIONS: Array<{
  label: string;
  value: MarkdownImageSize;
}> = [
  { label: 'Small', value: 'small' },
  { label: 'Medium', value: 'medium' },
  { label: 'Large', value: 'large' },
];

const TOOLBAR_IMAGE_ALIGNMENT_OPTIONS: Array<{
  label: string;
  value: MarkdownImageAlignment;
}> = [
  { label: 'Left', value: 'left' },
  { label: 'Center', value: 'center' },
  { label: 'Right', value: 'right' },
];

function toggleListType(
  editor: Editor,
  listTypeName: 'bullet_list' | 'ordered_list'
) {
  editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    const { $from } = view.state.selection;
    let activeListName: 'bullet_list' | 'ordered_list' | null = null;
    let activeListDepth = -1;

    for (let d = $from.depth; d > 0; d -= 1) {
      const name = $from.node(d).type.name;
      if (name === 'bullet_list' || name === 'ordered_list') {
        activeListName = name;
        activeListDepth = d;
        break;
      }
    }

    if (activeListName === listTypeName) {
      const lifted = ctx.get(commandsCtx).call(liftListItemCommand.key);
      if (!lifted) {
        lift(view.state, view.dispatch);
      }
    } else if (activeListName !== null && activeListDepth > 0) {
      const targetType = view.state.schema.nodes[listTypeName];
      if (targetType) {
        const listPos = $from.before(activeListDepth);
        view.dispatch(view.state.tr.setNodeMarkup(listPos, targetType));
      }
    } else {
      ctx
        .get(commandsCtx)
        .call(
          listTypeName === 'bullet_list'
            ? wrapInBulletListCommand.key
            : wrapInOrderedListCommand.key
        );
    }
    view.focus();
  });
}

function removeActiveLink(editor: Editor) {
  editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    const { state } = view;
    const linkType = state.schema.marks.link;
    if (!linkType) {
      view.focus();
      return;
    }

    const { selection } = state;
    let tr = state.tr;

    if (selection.empty) {
      const { $from } = selection;
      const parent = $from.parent;
      const parentStart = $from.start();
      const offset = $from.parentOffset;

      let targetHref: string | null = null;
      let childIndex = -1;
      let runningOffset = 0;

      for (let i = 0; i < parent.childCount; i += 1) {
        const child = parent.child(i);
        const childEnd = runningOffset + child.nodeSize;
        const containsOffset =
          (offset >= runningOffset && offset < childEnd) ||
          (offset === childEnd && offset > 0);
        if (containsOffset) {
          const mark = linkType.isInSet(child.marks);
          if (mark) {
            targetHref =
              typeof mark.attrs?.href === 'string' ? mark.attrs.href : '';
            childIndex = i;
            if (offset < childEnd) break;
          }
        }
        runningOffset = childEnd;
      }

      if (childIndex >= 0 && targetHref !== null) {
        let startIndex = childIndex;
        while (startIndex > 0) {
          const prevMark = linkType.isInSet(parent.child(startIndex - 1).marks);
          if (!prevMark || (prevMark.attrs?.href ?? '') !== targetHref) break;
          startIndex -= 1;
        }
        let endIndex = childIndex;
        while (endIndex + 1 < parent.childCount) {
          const nextMark = linkType.isInSet(parent.child(endIndex + 1).marks);
          if (!nextMark || (nextMark.attrs?.href ?? '') !== targetHref) break;
          endIndex += 1;
        }

        let rangeStart = parentStart;
        for (let i = 0; i < startIndex; i += 1) {
          rangeStart += parent.child(i).nodeSize;
        }
        let rangeEnd = rangeStart;
        for (let i = startIndex; i <= endIndex; i += 1) {
          rangeEnd += parent.child(i).nodeSize;
        }
        tr = tr.removeMark(rangeStart, rangeEnd, linkType);
      }
      tr = tr.removeStoredMark(linkType);
    } else {
      tr = tr
        .removeMark(selection.from, selection.to, linkType)
        .removeStoredMark(linkType);
    }

    view.dispatch(tr);
    view.focus();
  });
}

const FormatToolbar = memo(function FormatToolbar({
  formattingState,
  onCommand,
  onOpenLink,
  onInsertImage,
  onInsertPageLink,
  openLinkPopoverNonce,
}: {
  formattingState: EditorFormattingState;
  onCommand: (fn: (editor: Editor) => void) => void;
  onOpenLink: (href: string) => void;
  onInsertImage: () => void;
  onInsertPageLink: () => void;
  openLinkPopoverNonce: number;
}) {
  const [isMac, setIsMac] = useState(false);
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);
  const [tableMenuOpen, setTableMenuOpen] = useState(false);
  const [insertMenuOpen, setInsertMenuOpen] = useState(false);
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const restoreEditorFocusRef = useRef(false);
  const restoreTableFocusRef = useRef(false);
  const restoreEditorFocusOnLinkRef = useRef(false);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const lastLinkPopoverNonceRef = useRef(openLinkPopoverNonce);
  const imageAltInputId = useId();
  const activeBlockLabel = BLOCK_TYPE_LABELS[formattingState.blockType];
  const isEditingLink = formattingState.link;
  const selectedImage = formattingState.selectedImage;
  const [imageAltDraft, setImageAltDraft] = useState(selectedImage?.alt ?? '');
  const skipNextAltBlurCommitRef = useRef(false);

  useEffect(() => {
    setImageAltDraft(selectedImage?.alt ?? '');
  }, [selectedImage?.pos, selectedImage?.alt]);

  const runTableDelete = useCallback(
    (axis: 'row' | 'col') => {
      onCommand((editor) => {
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const commands = ctx.get(commandsCtx);
          const cellInfo = findTableCellSelection(view.state);
          if (!cellInfo) return;
          if (axis === 'row') {
            commands.call(selectRowCommand.key, {
              index: cellInfo.rowIndex,
              pos: cellInfo.pos,
            });
          } else {
            commands.call(selectColCommand.key, {
              index: cellInfo.colIndex,
              pos: cellInfo.pos,
            });
          }
          commands.call(deleteSelectedCellsCommand.key);
          view.focus();
        });
      });
    },
    [onCommand]
  );

  const updateSelectedImage = useCallback(
    (updates: {
      size?: MarkdownImageSize;
      align?: MarkdownImageAlignment;
      alt?: string;
    }) => {
      if (!selectedImage) return;
      const targetPos = selectedImage.pos;
      onCommand((editor) => {
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          const node = view.state.doc.nodeAt(targetPos);
          if (!node || node.type.name !== 'image') return;

          const nextAttrs = { ...node.attrs };
          if (updates.size !== undefined || updates.align !== undefined) {
            const parsed = parseMarkdownImageTitle(node.attrs.title);
            const currentPresentation =
              parsed.presentation ?? DEFAULT_MARKDOWN_IMAGE_PRESENTATION;
            nextAttrs.title = buildMarkdownImageTitle(parsed.title, {
              size: updates.size ?? currentPresentation.size,
              align: updates.align ?? currentPresentation.align,
            });
          }
          if (updates.alt !== undefined) {
            nextAttrs.alt = updates.alt;
          }

          const tr = view.state.tr.setNodeMarkup(
            targetPos,
            undefined,
            nextAttrs
          );
          if (
            view.state.selection instanceof NodeSelection &&
            view.state.selection.from === targetPos
          ) {
            tr.setSelection(NodeSelection.create(tr.doc, targetPos));
          }
          view.dispatch(tr);
        });
      });
    },
    [onCommand, selectedImage]
  );

  const commitImageAlt = useCallback(
    (nextAlt: string) => {
      if (!selectedImage || nextAlt === selectedImage.alt) return;
      updateSelectedImage({ alt: nextAlt });
    },
    [selectedImage, updateSelectedImage]
  );

  useEffect(() => {
    setIsMac(
      /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
    );
  }, []);

  const tip = useCallback(
    (label: string, macShortcut?: string, winShortcut?: string) => {
      if (!macShortcut || !winShortcut) return label;
      return `${label} (${isMac ? macShortcut : winShortcut})`;
    },
    [isMac]
  );

  const openLinkPopover = useCallback(() => {
    setLinkError(null);
    setLinkUrl(formattingState.link ? (formattingState.linkHref ?? '') : '');
    setLinkPopoverOpen(true);
  }, [formattingState.link, formattingState.linkHref]);

  useEffect(() => {
    if (openLinkPopoverNonce === lastLinkPopoverNonceRef.current) return;
    lastLinkPopoverNonceRef.current = openLinkPopoverNonce;
    openLinkPopover();
  }, [openLinkPopoverNonce, openLinkPopover]);
  const handleLinkSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const safeHref = sanitizeLinkHref(linkUrl);
    if (!safeHref) {
      setLinkError('Enter a valid http(s), mailto, or relative URL');
      return;
    }
    restoreEditorFocusOnLinkRef.current = true;
    onCommand((editor) => {
      editor.action((ctx) => {
        const commands = ctx.get(commandsCtx);
        const updated = isEditingLink
          ? commands.call(updateLinkCommand.key, { href: safeHref })
          : false;
        if (!updated) {
          commands.call(toggleLinkCommand.key, { href: safeHref });
        }
      });
    });
    setLinkUrl('');
    setLinkError(null);
    setLinkPopoverOpen(false);
  };

  const handleLinkRemove = () => {
    onCommand((editor) => removeActiveLink(editor));
    setLinkUrl('');
    setLinkError(null);
    setLinkPopoverOpen(false);
  };

  const handleLinkOpen = () => {
    const candidate = linkUrl.trim() || formattingState.linkHref || '';
    const safeHref = sanitizeLinkHref(candidate);
    if (!safeHref) {
      setLinkError('Enter a valid http(s), mailto, or relative URL');
      return;
    }
    setLinkError(null);
    setLinkPopoverOpen(false);
    onOpenLink(safeHref);
  };

  return (
    <div
      style={fmtBarStyle}
      role="toolbar"
      aria-label="Formatting toolbar"
      data-editor-toolbar="true"
    >
      {/* Block type dropdown */}
      <DropdownMenu.Root open={blockMenuOpen} onOpenChange={setBlockMenuOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="Block type"
            title="Block type"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              background: 'var(--bg-secondary)',
              border: 'none',
              fontSize: 13,
              fontWeight: 500,
              color: 'var(--text-primary)',
              padding: '4px 8px',
              borderRadius: 5,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              transition: 'background 120ms',
            }}
            className="hover:bg-[var(--bg-tertiary)]"
          >
            <span>{activeBlockLabel}</span>
            <ChevronDown
              aria-hidden="true"
              style={{
                width: 14,
                height: 14,
                color: 'var(--text-secondary)',
                flexShrink: 0,
              }}
            />
          </button>
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={4}
            onCloseAutoFocus={(event) => {
              if (restoreEditorFocusRef.current) {
                restoreEditorFocusRef.current = false;
                event.preventDefault();
                onCommand((editor) => {
                  try {
                    editor.action((ctx) => ctx.get(editorViewCtx).focus());
                  } catch {
                    // Ignore
                  }
                });
              }
            }}
            style={{
              minWidth: 180,
              background: 'var(--bg-primary)',
              border: '0.5px solid var(--border-mid)',
              borderRadius: 'var(--radius-lg)',
              boxShadow:
                '0 4px 12px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.04)',
              padding: 4,
              zIndex: 50,
            }}
          >
            {BLOCK_TYPE_ITEMS.map((item) => {
              const isSelected = formattingState.blockType === item.value;
              return (
                <DropdownMenu.Item
                  key={item.value}
                  onSelect={() => {
                    restoreEditorFocusRef.current = true;
                    onCommand((editor) => item.run(editor));
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    fontSize: 13,
                    fontWeight: isSelected ? 500 : 400,
                    padding: '6px 10px',
                    color: isSelected
                      ? 'var(--purple-text)'
                      : 'var(--text-secondary)',
                    background: isSelected
                      ? 'var(--accent-light)'
                      : 'transparent',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                  }}
                  className={
                    isSelected
                      ? 'data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]'
                      : 'data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)] data-[highlighted]:outline-2 data-[highlighted]:outline-[var(--accent-text)]'
                  }
                >
                  <span>{item.label}</span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 11,
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      {isMac ? item.macShortcut : item.winShortcut}
                    </span>
                    {isSelected && (
                      <Check
                        aria-hidden="true"
                        style={{ width: 13, height: 13, flexShrink: 0 }}
                      />
                    )}
                  </span>
                </DropdownMenu.Item>
              );
            })}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      <FmtSep />

      <FmtBtn
        title={tip('Bold', '⌘B', 'Ctrl+B')}
        ariaLabel="Bold"
        active={formattingState.strong}
        style={{ fontWeight: 'bold', flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => callCmd(editor, toggleStrongCommand))
        }
      >
        B
      </FmtBtn>
      <FmtBtn
        title={tip('Italic', '⌘I', 'Ctrl+I')}
        ariaLabel="Italic"
        active={formattingState.emphasis}
        style={{ fontStyle: 'italic', flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => callCmd(editor, toggleEmphasisCommand))
        }
      >
        I
      </FmtBtn>
      <FmtBtn
        title={tip('Strikethrough', '⌘⌥X', 'Ctrl+Alt+X')}
        ariaLabel="Strikethrough"
        active={formattingState.strike_through}
        style={{ textDecoration: 'line-through', flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => callCmd(editor, toggleStrikethroughCommand))
        }
      >
        S
      </FmtBtn>
      <FmtBtn
        title={tip('Inline code', '⌘E', 'Ctrl+E')}
        ariaLabel="Inline code"
        active={formattingState.inline_code}
        style={{ flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => callCmd(editor, toggleInlineCodeCommand))
        }
      >
        <Code style={{ width: 15, height: 15 }} />
      </FmtBtn>

      <FmtSep />

      <FmtBtn
        title={tip('Bullet list', '⌘⌥8', 'Ctrl+Alt+8')}
        ariaLabel="Bullet list"
        active={formattingState.bullet_list}
        style={{ flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => toggleListType(editor, 'bullet_list'))
        }
      >
        <List style={{ width: 15, height: 15 }} />
      </FmtBtn>
      <FmtBtn
        title={tip('Numbered list', '⌘⌥7', 'Ctrl+Alt+7')}
        ariaLabel="Numbered list"
        active={formattingState.ordered_list}
        style={{ flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => toggleListType(editor, 'ordered_list'))
        }
      >
        <ListOrdered style={{ width: 15, height: 15 }} />
      </FmtBtn>

      <FmtSep />

      <FmtBtn
        title={tip('Blockquote', '⌘⇧B', 'Ctrl+Shift+B')}
        ariaLabel="Blockquote"
        active={formattingState.blockquote}
        style={{ flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => {
            editor.action((ctx) => {
              const view = ctx.get(editorViewCtx);
              const { $from } = view.state.selection;
              let inBlockquote = false;
              for (let d = $from.depth; d > 0; d -= 1) {
                if ($from.node(d).type.name === 'blockquote') {
                  inBlockquote = true;
                  break;
                }
              }
              if (inBlockquote) {
                lift(view.state, view.dispatch);
              } else {
                ctx.get(commandsCtx).call(wrapInBlockquoteCommand.key);
              }
              view.focus();
            });
          })
        }
      >
        <Quote style={{ width: 15, height: 15 }} />
      </FmtBtn>
      <FmtBtn
        title={tip('Code block', '⌘⌥C', 'Ctrl+Alt+C')}
        ariaLabel="Code block"
        active={formattingState.blockType === 'code_block'}
        style={{ flexShrink: 0 }}
        onClick={() =>
          onCommand((editor) => callCmd(editor, createCodeBlockCommand, ''))
        }
      >
        <Braces style={{ width: 15, height: 15 }} />
      </FmtBtn>
      <FmtBtn
        title="Divider"
        ariaLabel="Divider"
        style={{ flexShrink: 0 }}
        onClick={() => onCommand((editor) => callCmd(editor, insertHrCommand))}
      >
        &mdash;
      </FmtBtn>

      <FmtSep />

      <Popover.Root
        open={linkPopoverOpen}
        onOpenChange={(open) => {
          if (open) {
            openLinkPopover();
          } else {
            setLinkPopoverOpen(false);
            setLinkError(null);
          }
        }}
      >
        <Popover.Trigger asChild>
          <FmtBtn
            title={tip(isEditingLink ? 'Edit link' : 'Link', '⌘K', 'Ctrl+K')}
            ariaLabel="Link"
            active={formattingState.link}
          >
            <Link2 style={{ width: 15, height: 15 }} />
          </FmtBtn>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            align="start"
            sideOffset={6}
            aria-label={isEditingLink ? 'Edit link' : 'Insert link'}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              linkInputRef.current?.focus();
              linkInputRef.current?.select();
            }}
            onCloseAutoFocus={(event) => {
              if (restoreEditorFocusOnLinkRef.current) {
                restoreEditorFocusOnLinkRef.current = false;
                event.preventDefault();
                onCommand((editor) => {
                  try {
                    editor.action((ctx) => ctx.get(editorViewCtx).focus());
                  } catch {
                    // Ignore
                  }
                });
              }
            }}
            className="z-50 w-80 max-w-[calc(100vw-2rem)] rounded-xl border p-3.5 shadow-lg"
            style={{
              backgroundColor: 'var(--bg-primary)',
              borderColor: 'var(--border-mid)',
            }}
          >
            <form onSubmit={handleLinkSubmit}>
              <FormField label="Link URL" layout="compact" error={linkError}>
                {(controlProps) => (
                  <input
                    {...controlProps}
                    ref={linkInputRef}
                    type="text"
                    value={linkUrl}
                    onChange={(e) => {
                      setLinkUrl(e.target.value);
                      if (linkError) setLinkError(null);
                    }}
                    placeholder="https://example.com or ./page.md"
                    className="w-full rounded-md border px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1"
                    style={{
                      borderColor: 'var(--border-mid)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                    }}
                  />
                )}
              </FormField>
              <div className="mt-3 flex items-center justify-between gap-2">
                {isEditingLink ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        restoreEditorFocusOnLinkRef.current = true;
                        handleLinkRemove();
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--danger-bg-subtle)]"
                      style={{ color: 'var(--text-danger)' }}
                    >
                      <Unlink
                        aria-hidden="true"
                        style={{ width: 13, height: 13 }}
                      />
                      <span>Remove</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLinkOpen}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <ExternalLink
                        aria-hidden="true"
                        style={{ width: 13, height: 13 }}
                      />
                      <span>Open</span>
                    </button>
                  </div>
                ) : (
                  <div />
                )}
                <div className="flex items-center gap-1.5">
                  <Popover.Close asChild>
                    <button
                      type="button"
                      className="rounded-md px-2.5 py-1 text-xs transition-colors hover:bg-[var(--bg-secondary)]"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      Cancel
                    </button>
                  </Popover.Close>
                  <button
                    type="submit"
                    className="rounded-md px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    Apply
                  </button>
                </div>
              </div>
            </form>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {/* Insert dropdown (Table, Image, Page link) */}
      <DropdownMenu.Root open={insertMenuOpen} onOpenChange={setInsertMenuOpen}>
        <DropdownMenu.Trigger asChild>
          <button
            type="button"
            aria-label="Insert"
            title="Insert table, image, or page link"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              background: 'transparent',
              border: 'none',
              fontSize: 13,
              fontWeight: 500,
              color: 'var(--text-secondary)',
              padding: '4px 8px',
              borderRadius: 5,
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
              transition: 'background 120ms, color 120ms',
            }}
            className="hover:bg-[var(--bg-secondary)] hover:!text-[var(--text-primary)]"
          >
            <span>Insert</span>
            <ChevronDown
              aria-hidden="true"
              style={{
                width: 14,
                height: 14,
                color: 'var(--text-secondary)',
                flexShrink: 0,
              }}
            />
          </button>
        </DropdownMenu.Trigger>

        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="start"
            sideOffset={4}
            style={{
              minWidth: 164,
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
                onCommand((editor) => {
                  callCmd(editor, insertTableCommand, { row: 3, col: 3 });
                  try {
                    editor.action((ctx) => ctx.get(editorViewCtx).focus());
                  } catch {
                    // Ignore
                  }
                });
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                padding: '6px 10px',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
                outline: 'none',
              }}
              className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
            >
              <Table2
                aria-hidden="true"
                style={{ width: 14, height: 14, flexShrink: 0 }}
              />
              <span>Table</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => {
                onInsertImage();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                padding: '6px 10px',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
                outline: 'none',
              }}
              className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
            >
              <ImageIcon
                aria-hidden="true"
                style={{ width: 14, height: 14, flexShrink: 0 }}
              />
              <span>Image</span>
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={() => {
                onInsertPageLink();
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 13,
                padding: '6px 10px',
                color: 'var(--text-secondary)',
                borderRadius: 'var(--radius-sm)',
                cursor: 'pointer',
                outline: 'none',
              }}
              className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
            >
              <FileText
                aria-hidden="true"
                style={{ width: 14, height: 14, flexShrink: 0 }}
              />
              <span>Page link</span>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>

      {formattingState.inTable && (
        <>
          <FmtSep />
          <DropdownMenu.Root
            open={tableMenuOpen}
            onOpenChange={setTableMenuOpen}
          >
            <DropdownMenu.Trigger asChild>
              <button
                type="button"
                aria-label="Table options"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  background: 'var(--bg-secondary)',
                  border: 'none',
                  fontSize: 13,
                  fontWeight: 500,
                  color: 'var(--text-primary)',
                  padding: '4px 8px',
                  borderRadius: 5,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: 'background 120ms',
                }}
                className="hover:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-info)]"
              >
                <span>Table</span>
                <ChevronDown
                  aria-hidden="true"
                  style={{
                    width: 14,
                    height: 14,
                    color: 'var(--text-secondary)',
                    flexShrink: 0,
                  }}
                />
              </button>
            </DropdownMenu.Trigger>

            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={4}
                onCloseAutoFocus={(event) => {
                  if (restoreTableFocusRef.current) {
                    restoreTableFocusRef.current = false;
                    event.preventDefault();
                    onCommand((editor) => {
                      try {
                        editor.action((ctx) => ctx.get(editorViewCtx).focus());
                      } catch {
                        // Ignore
                      }
                    });
                  }
                }}
                style={{
                  minWidth: 176,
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
                    restoreTableFocusRef.current = true;
                    onCommand((editor) => callCmd(editor, addRowBeforeCommand));
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '6px 10px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
                >
                  Insert row above
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => {
                    restoreTableFocusRef.current = true;
                    onCommand((editor) => callCmd(editor, addRowAfterCommand));
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '6px 10px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
                >
                  Insert row below
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => {
                    restoreTableFocusRef.current = true;
                    onCommand((editor) => callCmd(editor, addColBeforeCommand));
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '6px 10px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
                >
                  Insert column left
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => {
                    restoreTableFocusRef.current = true;
                    onCommand((editor) => callCmd(editor, addColAfterCommand));
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '6px 10px',
                    color: 'var(--text-secondary)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  className="data-[highlighted]:bg-[var(--bg-secondary)] data-[highlighted]:text-[var(--text-primary)]"
                >
                  Insert column right
                </DropdownMenu.Item>
                <DropdownMenu.Separator
                  style={{
                    height: 1,
                    background: 'var(--border-weak)',
                    margin: '4px 0',
                  }}
                />
                <DropdownMenu.Item
                  onSelect={() => {
                    restoreTableFocusRef.current = true;
                    runTableDelete('row');
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '6px 10px',
                    color: 'var(--danger-text)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  className="data-[highlighted]:bg-[var(--danger-bg-subtle)]"
                >
                  Delete row
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => {
                    restoreTableFocusRef.current = true;
                    runTableDelete('col');
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    fontSize: 13,
                    padding: '6px 10px',
                    color: 'var(--danger-text)',
                    borderRadius: 'var(--radius-sm)',
                    cursor: 'pointer',
                    outline: 'none',
                  }}
                  className="data-[highlighted]:bg-[var(--danger-bg-subtle)]"
                >
                  Delete column
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </>
      )}

      {selectedImage && (
        <>
          <FmtSep />
          <div
            role="group"
            aria-label="Image size"
            className="inline-flex items-center gap-0.5"
          >
            {TOOLBAR_IMAGE_SIZE_OPTIONS.map((option) => (
              <FmtBtn
                key={option.value}
                title={`Image size: ${option.label}`}
                ariaLabel={`Image size ${option.label}`}
                active={selectedImage.size === option.value}
                style={{ fontSize: 12, padding: '4px 8px' }}
                onClick={() =>
                  updateSelectedImage({
                    size: option.value,
                    ...(imageAltDraft !== selectedImage.alt
                      ? { alt: imageAltDraft }
                      : {}),
                  })
                }
              >
                {option.label}
              </FmtBtn>
            ))}
          </div>

          <FmtSep />
          <div
            role="group"
            aria-label="Image alignment"
            className="inline-flex items-center gap-0.5"
          >
            {TOOLBAR_IMAGE_ALIGNMENT_OPTIONS.map((option) => (
              <FmtBtn
                key={option.value}
                title={`Image alignment: ${option.label}`}
                ariaLabel={`Image alignment ${option.label}`}
                active={selectedImage.align === option.value}
                style={{ fontSize: 12, padding: '4px 8px' }}
                onClick={() =>
                  updateSelectedImage({
                    align: option.value,
                    ...(imageAltDraft !== selectedImage.alt
                      ? { alt: imageAltDraft }
                      : {}),
                  })
                }
              >
                {option.label}
              </FmtBtn>
            ))}
          </div>

          <FmtSep />
          <div className="inline-flex items-center gap-1.5">
            <label
              htmlFor={imageAltInputId}
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: 'var(--text-secondary)',
                whiteSpace: 'nowrap',
              }}
            >
              Alt text
            </label>
            <input
              id={imageAltInputId}
              type="text"
              value={imageAltDraft}
              placeholder="Describe image"
              onChange={(event) => setImageAltDraft(event.target.value)}
              onBlur={() => {
                if (skipNextAltBlurCommitRef.current) {
                  skipNextAltBlurCommitRef.current = false;
                  return;
                }
                commitImageAlt(imageAltDraft);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  skipNextAltBlurCommitRef.current = true;
                  commitImageAlt(imageAltDraft);
                  onCommand((editor) => {
                    try {
                      editor.action((ctx) => ctx.get(editorViewCtx).focus());
                    } catch {
                      // Ignore
                    }
                  });
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  skipNextAltBlurCommitRef.current = true;
                  setImageAltDraft(selectedImage.alt);
                  onCommand((editor) => {
                    try {
                      editor.action((ctx) => ctx.get(editorViewCtx).focus());
                    } catch {
                      // Ignore
                    }
                  });
                }
              }}
              className="w-40 rounded border px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-info)]"
              style={{
                borderColor: 'var(--border-mid)',
                backgroundColor: 'var(--bg-primary)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </>
      )}

      {/* Spacer */}
      <div style={{ flex: 1 }} />
    </div>
  );
});

/* ─── View tab bar (edit / history / comments) ───────────────────────── */

const ViewTabBar = memo(function ViewTabBar({
  basePath,
  view,
  commentCount,
  canEdit,
}: {
  basePath: string;
  view: string | null;
  commentCount: number;
  canEdit: boolean;
}) {
  const tabs = [
    { label: canEdit ? 'Edit' : 'View', href: basePath, active: !view },
    {
      label: 'History',
      href: `${basePath}?view=history`,
      active: view === 'history',
    },
    {
      label: `Comments (${commentCount})`,
      href: `${basePath}?view=comments`,
      active: view === 'comments',
    },
  ];

  return (
    <div style={tabBarStyle} role="tablist" aria-label="Document view">
      {tabs.map((tab) => (
        <Link
          key={tab.href}
          href={tab.href}
          scroll={false}
          role="tab"
          aria-selected={tab.active}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            padding: '4px 12px',
            fontSize: 13,
            fontWeight: tab.active ? 600 : 400,
            color: tab.active ? 'var(--accent-text)' : 'var(--text-secondary)',
            background: tab.active ? 'var(--accent-light)' : 'transparent',
            borderRadius: 999,
            textDecoration: 'none',
            transition: 'all 120ms',
          }}
          className={tab.active ? '' : 'hover:!text-[var(--text-primary)]'}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
});

/* ─── Isolated unified save & sync status ticker ─────────────────────── */

const EditorStatusIndicator = memo(function EditorStatusIndicator({
  canEdit,
  collabEnabled,
  collabStatus,
  isOnline,
  isSaving,
  saveError,
  hasPendingSave,
  savedAt,
  retryCount,
  onRetrySave,
  onReconnect,
}: {
  canEdit: boolean;
  collabEnabled: boolean;
  collabStatus: CollabConnectionStatus;
  isOnline: boolean;
  isSaving: boolean;
  saveError: boolean;
  hasPendingSave: boolean;
  savedAt: Date | null;
  retryCount: number;
  onRetrySave: () => void;
  onReconnect: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!savedAt) return;
    const interval = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(interval);
  }, [savedAt]);

  const hasUnsaved = isSaving || saveError || hasPendingSave;

  let savedRelativeText: string | null = null;
  if (savedAt) {
    const sec = Math.max(0, Math.floor((now - savedAt.getTime()) / 1000));
    if (sec < 5) savedRelativeText = 'Saved just now';
    else if (sec < 60) savedRelativeText = `Saved ${sec}s ago`;
    else savedRelativeText = `Saved ${Math.floor(sec / 60)}m ago`;
  }

  let statusText: string | null = null;
  let statusColor = 'var(--text-secondary)';
  let dotColor: string | null = null;
  let showRetrySave = false;
  let showReconnect = false;

  if (collabEnabled) {
    if (collabStatus === 'auth_error') {
      dotColor = '#d97706';
      statusColor = 'var(--amber-text)';
      if (canEdit && (saveError || hasPendingSave || !isOnline)) {
        statusText = 'Live sync paused · Local edits unsaved';
        showRetrySave = true;
      } else if (canEdit && isSaving) {
        statusText = 'Live sync paused · Saving…';
      } else if (canEdit && savedRelativeText) {
        statusText = `Live sync paused · ${savedRelativeText}`;
      } else {
        statusText = 'Live sync paused';
      }
      showReconnect = true;
    } else if (collabStatus === 'reconnecting') {
      dotColor = '#f59e0b';
      statusColor = 'var(--amber-text)';
      if (canEdit && saveError) {
        statusText =
          retryCount < 3
            ? `Reconnecting… · Retrying save (${retryCount}/3)`
            : 'Reconnecting… · Local edits unsaved';
        showRetrySave = true;
      } else if (canEdit && !isOnline && hasPendingSave) {
        statusText = 'Reconnecting… · Local edits unsaved';
        showRetrySave = true;
      } else if (canEdit && isSaving) {
        statusText = 'Reconnecting… · Saving…';
      } else if (canEdit && savedRelativeText) {
        statusText = `Reconnecting… · ${savedRelativeText}`;
      } else {
        statusText = 'Reconnecting…';
      }
      showReconnect = true;
    } else if (!isOnline || collabStatus === 'offline') {
      dotColor = 'var(--text-danger)';
      statusColor = 'var(--text-danger)';
      if (canEdit && hasUnsaved) {
        statusText = 'Offline · Local edits unsaved';
        showRetrySave = true;
      } else {
        statusText = 'Offline';
      }
      showReconnect = true;
    } else if (collabStatus === 'connecting') {
      dotColor = '#f59e0b';
      statusColor = 'var(--text-secondary)';
      if (canEdit && saveError) {
        statusColor = 'var(--text-danger)';
        statusText =
          retryCount < 3
            ? `Connecting… · Retrying save (${retryCount}/3)`
            : 'Connecting… · Failed to save';
        showRetrySave = true;
      } else if (canEdit && isSaving) {
        statusText = 'Connecting… · Saving…';
      } else if (canEdit && savedRelativeText) {
        statusText = `Connecting… · ${savedRelativeText}`;
      } else {
        statusText = 'Connecting…';
      }
    } else {
      // collabStatus === 'live' and online
      dotColor = '#10b981';
      if (canEdit && saveError) {
        statusColor = 'var(--text-danger)';
        statusText =
          retryCount < 3
            ? `Live · Retrying… (${retryCount}/3)`
            : 'Live · Failed to save';
        showRetrySave = true;
      } else if (canEdit && isSaving) {
        statusColor = 'var(--text-secondary)';
        statusText = 'Live · Saving…';
      } else if (canEdit && savedRelativeText) {
        statusColor = 'var(--teal-text)';
        statusText = `Live · ${savedRelativeText}`;
      } else {
        statusColor = 'var(--teal-text)';
        statusText = 'Live';
      }
    }
  } else if (canEdit) {
    if (!isOnline && hasUnsaved) {
      statusColor = 'var(--text-danger)';
      statusText = 'Offline · Local edits unsaved';
      showRetrySave = true;
    } else if (!isOnline) {
      statusColor = 'var(--text-danger)';
      statusText = 'Offline';
    } else if (isSaving) {
      statusColor = 'var(--text-secondary)';
      statusText = 'Saving…';
    } else if (saveError) {
      statusColor = 'var(--text-danger)';
      statusText =
        retryCount < 3 ? `Retrying… (${retryCount}/3)` : 'Failed to save';
      showRetrySave = true;
    } else if (savedRelativeText) {
      statusColor = 'var(--teal-text)';
      statusText = savedRelativeText;
    }
  }

  if (!statusText) return null;

  return (
    <div className="flex flex-wrap items-center gap-3 text-xs">
      <span
        className="inline-flex items-center gap-1.5 font-medium"
        style={{ color: statusColor }}
        title={collabEnabled ? `Realtime sync: ${collabStatus}` : undefined}
      >
        {dotColor && (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
        )}
        <span>{statusText}</span>
      </span>

      {(showRetrySave || showReconnect) && (
        <div className="flex items-center gap-2.5">
          {showRetrySave && (
            <button
              type="button"
              onClick={onRetrySave}
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              Retry save
            </button>
          )}
          {showReconnect && (
            <button
              type="button"
              onClick={onReconnect}
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--accent-text)' }}
            >
              Reconnect
            </button>
          )}
        </div>
      )}
    </div>
  );
});

/* ─── Document Stats (isolated from PageEditor render cycle) ───────────── */

const DocumentStats = memo(function DocumentStats({
  initialText,
  subscribe,
  getText,
  debounceMs = 300,
}: {
  initialText: string;
  subscribe: (listener: () => void) => () => void;
  getText: () => string;
  debounceMs?: number;
}) {
  const [counts, setCounts] = useState(() => ({
    words: wordCount(initialText),
    chars: charCount(initialText),
  }));

  useEffect(() => {
    setCounts({
      words: wordCount(initialText),
      chars: charCount(initialText),
    });
  }, [initialText]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribe(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const text = getText();
        const nextWords = wordCount(text);
        const nextChars = charCount(text);
        setCounts((prev) =>
          prev.words === nextWords && prev.chars === nextChars
            ? prev
            : { words: nextWords, chars: nextChars }
        );
      }, debounceMs);
    });
    return () => {
      unsubscribe();
      if (timer !== null) clearTimeout(timer);
    };
  }, [subscribe, getText, debounceMs]);

  return (
    <>
      <span>{counts.words} words</span>
      <span style={{ opacity: 0.4 }}>&middot;</span>
      <span>{counts.chars} chars</span>
    </>
  );
});

/* ─── Editor ───────────────────────────────────────────────────────────── */

function PageEditor({
  restoreNonce,
  workspaceId,
  workspaceSlug,
  spaceId,
  spaceSlug,
  pageId,
  initialTitle,
  initialContent,
  lastModifiedAt,
  authors,
  tags,
  initialFilePath,
  requestedFilePath,
  canEdit,
  showRestoredNotice,
  onDismissRestoredNotice,
  onDocReset,
  onTitleChange,
  onFilePathChange,
  liveContentSourceRef,
}: {
  restoreNonce: number;
  workspaceId: string;
  workspaceSlug: string;
  spaceId: string;
  spaceSlug: string;
  pageId: string;
  initialTitle: string;
  initialContent: string;
  initialFilePath: string;
  requestedFilePath: string;
  lastModifiedAt?: Date | string | null;
  authors?: string[];
  tags?: string[];
  canEdit: boolean;
  showRestoredNotice: boolean;
  onDismissRestoredNotice: () => void;
  onDocReset: () => void;
  onTitleChange?: (title: string) => void;
  onFilePathChange?: (filePath: string) => void;
  liveContentSourceRef?: RefObject<LiveContentSource | null>;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [isSaving, setIsSaving] = useState(false);
  const [hasPendingSave, setHasPendingSave] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [collabStatus, setCollabStatus] =
    useState<CollabConnectionStatus>('connecting');
  const [collabAuthError, setCollabAuthError] = useState<string | null>(null);
  const [copiedContent, setCopiedContent] = useState(false);
  const [collabPeers, setCollabPeers] = useState<CollabPeer[]>([]);
  const [editorResetNonce, setEditorResetNonce] = useState(0);
  const [formattingState, setFormattingState] = useState<EditorFormattingState>(
    DEFAULT_EDITOR_FORMATTING_STATE
  );

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const retryCountRef = useRef(0);
  const saveErrorRef = useRef(false);
  const isOnlineRef = useRef(isOnline);
  const collabReconnectRef = useRef<(() => void) | null>(null);
  const pendingSaveRef = useRef<{ title: string; content: string } | null>(
    null
  );
  const inFlightPromiseRef = useRef<Promise<void> | null>(null);
  const inFlightPayloadRef = useRef<{ title: string; content: string } | null>(
    null
  );
  const queuedSaveRef = useRef<{ title: string; content: string } | null>(null);
  const doSaveRef = useRef<
    ((newTitle: string, newContent: string) => void) | null
  >(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  // Tracks the last title/content persisted to the server so the title input's
  // onBlur can skip a save when the title hasn't actually changed since the last save.
  const savedTitleRef = useRef(initialTitle);
  const savedContentRef = useRef(initialContent);
  // Keep refs current synchronously and across renders so beforeunload &
  // pendingSaveCoordinator always read the latest edited values.
  const titleRef = useRef(title);
  const contentRef = useRef(initialContent);
  const isContentCacheStaleRef = useRef(false);
  const hasPendingSaveRef = useRef(false);
  const statsListenersRef = useRef<Set<() => void>>(new Set());

  const getEditor = useRef<(() => Editor | undefined) | null>(null);
  const editorHandleRef = useRef<MilkdownEditorHandle | null>(null);
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const getLatestContent = useCallback((): string => {
    if (isContentCacheStaleRef.current) {
      const liveMarkdown = editorHandleRef.current?.getMarkdown();
      if (typeof liveMarkdown === 'string') {
        contentRef.current = liveMarkdown;
        isContentCacheStaleRef.current = false;
      }
    }
    return contentRef.current;
  }, []);

  const subscribeStats = useCallback((listener: () => void) => {
    statsListenersRef.current.add(listener);
    return () => {
      statsListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!liveContentSourceRef) return;
    const source: LiveContentSource = {
      getLatestContent,
      subscribe: subscribeStats,
    };
    liveContentSourceRef.current = source;
    return () => {
      if (liveContentSourceRef.current === source) {
        liveContentSourceRef.current = null;
      }
    };
  }, [liveContentSourceRef, getLatestContent, subscribeStats]);

  const collabUrl = useCollabUrl();
  const collabEnabled = canEdit && Boolean(collabUrl);

  const handleEditorReady = useCallback((getter: () => Editor | undefined) => {
    getEditor.current = getter;
  }, []);

  const execCommand = useCallback((fn: (editor: Editor) => void) => {
    const editor = getEditor.current?.();
    if (editor) fn(editor);
  }, []);

  const handleFormattingStateChange = useCallback(
    (next: EditorFormattingState) => {
      setFormattingState((prev) =>
        areFormattingStatesEqual(prev, next) ? prev : next
      );
    },
    []
  );

  const router = useRouter();
  const [openLinkPopoverNonce, setOpenLinkPopoverNonce] = useState(0);
  const handleOpenLinkPopover = useCallback(() => {
    setOpenLinkPopoverNonce((n) => n + 1);
  }, []);

  const handleInsertImage = useCallback(() => {
    editorHandleRef.current?.openImagePicker();
  }, []);

  const handleInsertPageLink = useCallback(() => {
    editorHandleRef.current?.openPageLinkPicker();
  }, []);

  const currentFilePathRef = useRef(initialFilePath);
  const [currentFilePath, setCurrentFilePath] = useState(initialFilePath);

  // Sync title & filePath when the active page is renamed externally (e.g. from
  // the sidebar) while PageEditor stays mounted under the same page.id key.
  useEffect(() => {
    const prevSavedTitle = savedTitleRef.current;
    if (initialTitle !== prevSavedTitle) {
      savedTitleRef.current = initialTitle;
      if (titleRef.current === prevSavedTitle) {
        titleRef.current = initialTitle;
        setTitle(initialTitle);
        onTitleChange?.(initialTitle);
      }
    }
  }, [initialTitle, onTitleChange]);

  useEffect(() => {
    if (initialFilePath !== currentFilePathRef.current) {
      currentFilePathRef.current = initialFilePath;
      setCurrentFilePath(initialFilePath);
    }
  }, [initialFilePath]);

  const handleOpenToolbarLink = useCallback(
    async (rawHref: string) => {
      const safeHref = sanitizeLinkHref(rawHref);
      if (!safeHref) return;

      if (
        safeHref.startsWith('http://') ||
        safeHref.startsWith('https://') ||
        safeHref.startsWith('mailto:') ||
        safeHref.startsWith('/api/')
      ) {
        window.open(safeHref, '_blank', 'noopener,noreferrer');
        return;
      }

      if (safeHref.startsWith('#')) {
        window.location.hash = safeHref;
        return;
      }

      const { path, id } = stripPageLinkQuery(safeHref);
      if (path.endsWith('.md')) {
        let targetFilePath: string | null = null;
        if (id) {
          try {
            const row = await queryClient.fetchQuery(
              trpc.page.getFilePathById.queryOptions({
                workspaceId,
                pageId: id,
              })
            );
            targetFilePath = row?.filePath ?? null;
          } catch {
            targetFilePath = null;
          }
        }
        if (!targetFilePath) {
          targetFilePath = resolveFromPage(currentFilePathRef.current, path);
        }
        if (targetFilePath) {
          const inAppPath = targetFilePath.replace(/\.md$/, '');
          router.push(`/${workspaceSlug}/${inAppPath}`);
          return;
        }
      }

      window.open(safeHref, '_blank', 'noopener,noreferrer');
    },
    [queryClient, router, trpc, workspaceId, workspaceSlug]
  );

  // Autofocus and select Title on new blank pages (Untitled, empty body)
  useEffect(() => {
    if (canEdit && initialTitle === 'Untitled' && initialContent === '') {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [canEdit, initialTitle, initialContent]);

  const applySaveSuccess = useCallback(
    (
      data:
        | {
            title?: string;
            filePath?: string;
            lastModifiedAt?: Date | null;
            lastRevisionId?: string | null;
          }
        | undefined,
      savedContent: string
    ) => {
      const prevSavedTitle = savedTitleRef.current;
      const prevFilePath = currentFilePathRef.current;
      const newFilePath = data?.filePath ?? prevFilePath;
      const nextTitle = data?.title ?? prevSavedTitle;
      const titleChanged = nextTitle !== prevSavedTitle;
      const filePathChanged = newFilePath !== prevFilePath;

      setIsSaving(false);
      saveErrorRef.current = false;
      setSaveError(false);
      retryCountRef.current = 0;
      setRetryCount(0);
      setSavedAt(new Date());
      if (!queuedSaveRef.current && !saveTimerRef.current) {
        pendingSaveRef.current = null;
        hasPendingSaveRef.current = false;
        setHasPendingSave(false);
      }
      if (data?.title) savedTitleRef.current = data.title;
      savedContentRef.current = savedContent;

      // Seed the new path's getByPath cache BEFORE calling history.replaceState.
      // Next.js App Router syncs useParams()/usePathname() on replaceState; if
      // the new key is missing from React Query's cache, PageViewContent falls
      // back to the loading spinner and unmounts the entire editor + collab WS.
      const existingPage =
        queryClient.getQueryData(
          trpc.page.getByPath.queryKey({ workspaceId, filePath: prevFilePath })
        ) ??
        queryClient.getQueryData(
          trpc.page.getByPath.queryKey({
            workspaceId,
            filePath: requestedFilePath,
          })
        );

      const buildPatchedPage = (
        prev: typeof existingPage | undefined
      ): typeof existingPage | undefined => {
        const base = prev ?? existingPage;
        if (!base) return prev;
        return {
          ...base,
          title: data?.title ?? base.title,
          filePath: newFilePath,
          canonicalFilePath: newFilePath,
          lastModifiedAt: data?.lastModifiedAt ?? base.lastModifiedAt,
          lastRevisionId: data?.lastRevisionId ?? base.lastRevisionId,
          content: savedContent ?? base.content,
        };
      };

      queryClient.setQueryData(
        trpc.page.getByPath.queryKey({ workspaceId, filePath: newFilePath }),
        buildPatchedPage
      );
      if (requestedFilePath !== newFilePath) {
        queryClient.setQueryData(
          trpc.page.getByPath.queryKey({
            workspaceId,
            filePath: requestedFilePath,
          }),
          buildPatchedPage
        );
      }
      if (prevFilePath !== newFilePath && prevFilePath !== requestedFilePath) {
        queryClient.setQueryData(
          trpc.page.getByPath.queryKey({ workspaceId, filePath: prevFilePath }),
          buildPatchedPage
        );
      }

      // Only touch sidebar's page.list and workspace.bootstrap caches when title
      // or filePath changed. Patching in place synchronously BEFORE
      // history.replaceState keeps the active sidebar link matched in the same
      // render frame (zero blinking).
      if (titleChanged || filePathChanged) {
        queryClient.setQueryData(
          trpc.page.list.queryKey({ workspaceId, spaceId }),
          (prevList) =>
            prevList?.map((item) =>
              item.id === pageId
                ? {
                    ...item,
                    title: nextTitle,
                    filePath: newFilePath,
                    lastModifiedAt: data?.lastModifiedAt ?? item.lastModifiedAt,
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
                  item.id === pageId
                    ? {
                        ...item,
                        title: nextTitle,
                        filePath: newFilePath,
                        lastModifiedAt:
                          data?.lastModifiedAt ?? item.lastModifiedAt,
                      }
                    : item
                ),
              },
            };
          }
        );
      }

      if (filePathChanged && data?.filePath) {
        currentFilePathRef.current = data.filePath;
        setCurrentFilePath(data.filePath);
        onFilePathChange?.(data.filePath);
        const newSpaceSlug = data.filePath.split('/')[0] ?? spaceSlug;
        const newPagePath = data.filePath
          .replace(`${newSpaceSlug}/`, '')
          .replace(/\.md$/, '');
        window.history.replaceState(
          null,
          '',
          `/${workspaceSlug}/${newSpaceSlug}/${newPagePath}`
        );
      }
    },
    [
      onFilePathChange,
      pageId,
      queryClient,
      requestedFilePath,
      spaceId,
      spaceSlug,
      trpc,
      workspaceId,
      workspaceSlug,
    ]
  );

  const updatePage = useMutation(
    trpc.page.update.mutationOptions({
      onSuccess: (data, variables) => {
        applySaveSuccess(data, variables.content);
      },
      onError: (err) => {
        setIsSaving(false);
        saveErrorRef.current = true;
        setSaveError(true);
        console.error('[autosave] Failed to save:', err.message);
        // Auto-retry up to 3 times with backoff when online
        if (
          retryCountRef.current < 3 &&
          pendingSaveRef.current &&
          (typeof navigator === 'undefined' || navigator.onLine)
        ) {
          const nextRetry = retryCountRef.current + 1;
          const delay = nextRetry * 2000;
          retryCountRef.current = nextRetry;
          setRetryCount(nextRetry);
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
          retryTimerRef.current = setTimeout(() => {
            if (pendingSaveRef.current || hasPendingSaveRef.current) {
              doSaveRef.current?.(titleRef.current, getLatestContent());
            }
          }, delay);
        }
      },
    })
  );

  // Keep mutateAsync behind a ref so doSave / scheduleSave / flushSave stay
  // referentially stable across mutation state transitions (idle -> pending ->
  // success) and never trigger mid-save useEffect cleanups.
  const updatePageMutateRef = useRef(updatePage.mutateAsync);
  useEffect(() => {
    updatePageMutateRef.current = updatePage.mutateAsync;
  }, [updatePage.mutateAsync]);

  const doSave = useCallback(
    (newTitle: string, newContent: string) => {
      if (!canEdit) return;
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      titleRef.current = newTitle;
      contentRef.current = newContent;
      pendingSaveRef.current = { title: newTitle, content: newContent };
      hasPendingSaveRef.current = true;
      setHasPendingSave(true);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        isOnlineRef.current = false;
        setIsOnline(false);
        setIsSaving(false);
        saveErrorRef.current = true;
        setSaveError(true);
        return;
      }

      if (inFlightPromiseRef.current) {
        const activeTarget =
          queuedSaveRef.current ?? inFlightPayloadRef.current;
        if (
          activeTarget &&
          activeTarget.title === newTitle &&
          activeTarget.content === newContent
        ) {
          return;
        }
        queuedSaveRef.current = { title: newTitle, content: newContent };
        return;
      }

      inFlightPayloadRef.current = { title: newTitle, content: newContent };
      setIsSaving(true);
      saveErrorRef.current = false;
      setSaveError(false);
      const promise = updatePageMutateRef
        .current({
          workspaceId,
          pageId,
          ...(newTitle.trim() ? { title: newTitle } : {}),
          content: newContent,
        })
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          if (inFlightPromiseRef.current === promise) {
            inFlightPromiseRef.current = null;
            inFlightPayloadRef.current = null;
          }
          const queued = queuedSaveRef.current;
          if (queued) {
            queuedSaveRef.current = null;
            doSaveRef.current?.(queued.title, queued.content);
          }
        });
      inFlightPromiseRef.current = promise;
    },
    [canEdit, workspaceId, pageId]
  );

  useEffect(() => {
    doSaveRef.current = doSave;
  }, [doSave]);

  const scheduleSave = useCallback(
    (newTitle: string) => {
      if (!canEdit) return;
      titleRef.current = newTitle;
      hasPendingSaveRef.current = true;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setHasPendingSave(true);
      }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        const latestTitle = titleRef.current;
        const latestContent = getLatestContent();
        pendingSaveRef.current = { title: latestTitle, content: latestContent };
        doSave(latestTitle, latestContent);
      }, 1000);
    },
    [canEdit, doSave, getLatestContent]
  );

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  const flushSave = useCallback(async () => {
    if (!canEdit) return;

    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    const isDirty =
      hasPendingSaveRef.current ||
      pendingSaveRef.current !== null ||
      titleRef.current !== savedTitleRef.current;

    if (isDirty) {
      const targetTitle = titleRef.current;
      const targetContent = getLatestContent();
      pendingSaveRef.current = { title: targetTitle, content: targetContent };
      doSave(targetTitle, targetContent);
    }

    while (inFlightPromiseRef.current) {
      await inFlightPromiseRef.current;
    }
  }, [canEdit, doSave, getLatestContent]);

  // Register flusher with pending-save-coordinator and flush on unmount if dirty
  useEffect(() => {
    if (!canEdit) return;
    const unregister = registerPendingSaveFlusher(flushSave);
    return () => {
      unregister();
      if (
        saveTimerRef.current !== null ||
        hasPendingSaveRef.current ||
        pendingSaveRef.current !== null ||
        titleRef.current !== savedTitleRef.current
      ) {
        void flushSave();
      }
    };
  }, [canEdit, flushSave]);

  // Track browser online/offline state and retry pending changes on reconnect
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      isOnlineRef.current = true;
      setIsOnline(true);
      if (canEdit && (pendingSaveRef.current || hasPendingSaveRef.current)) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        doSave(titleRef.current, getLatestContent());
      }
    };
    const handleOffline = () => {
      isOnlineRef.current = false;
      setIsOnline(false);
      if (
        hasPendingSaveRef.current ||
        pendingSaveRef.current !== null ||
        saveTimerRef.current !== null
      ) {
        setHasPendingSave(true);
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [canEdit, doSave, getLatestContent]);

  // Guard against losing unsaved/in-flight/offline edits on page unload
  useEffect(() => {
    if (!canEdit) return;
    function handleBeforeUnload(event: BeforeUnloadEvent) {
      const hasDirtyPayload =
        saveTimerRef.current !== null ||
        hasPendingSaveRef.current ||
        pendingSaveRef.current !== null ||
        inFlightPromiseRef.current !== null ||
        queuedSaveRef.current !== null ||
        saveErrorRef.current ||
        titleRef.current !== savedTitleRef.current;
      const isOffline =
        !isOnlineRef.current ||
        (typeof navigator !== 'undefined' && !navigator.onLine);

      if (!hasDirtyPayload && !isOffline) {
        return;
      }

      event.preventDefault();
      event.returnValue = '';

      if (hasDirtyPayload) {
        if (saveTimerRef.current) {
          clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        const latestContent = getLatestContent();
        try {
          const latest = pendingSaveRef.current ?? {
            title: titleRef.current,
            content: latestContent,
          };
          const payload: Record<string, unknown> = {
            workspaceId,
            pageId,
            content: latestContent,
          };
          if (latest.title.trim()) payload.title = latest.title;
          void fetch('/api/trpc/page.update?batch=1', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify({ '0': { json: payload } }),
          }).catch(() => {
            // Best-effort keepalive save on unload
          });
        } catch {
          // Best-effort
        }
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (titleSyncTimerRef.current) clearTimeout(titleSyncTimerRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (copyFeedbackTimerRef.current) {
        clearTimeout(copyFeedbackTimerRef.current);
      }
    };
  }, [canEdit, workspaceId, pageId, getLatestContent]);

  const handleCollabStatusChange = useCallback(
    (status: CollabConnectionStatus) => {
      setCollabStatus(status);
      if (status === 'live') {
        setCollabAuthError(null);
      }
    },
    []
  );

  const handleCollabAuthError = useCallback((message: string) => {
    setCollabAuthError(message);
  }, []);

  const handleCollabReconnectReady = useCallback(
    (reconnect: (() => void) | null) => {
      collabReconnectRef.current = reconnect;
    },
    []
  );

  const handleCollabReconnect = useCallback(() => {
    setCollabAuthError(null);
    collabReconnectRef.current?.();
  }, []);

  const handleCopyContent = useCallback(async () => {
    const trimmedTitle = titleRef.current.trim();
    const markdownToCopy = trimmedTitle
      ? `# ${trimmedTitle}\n\n${contentRef.current}`
      : contentRef.current;
    const copied = await copyTextToClipboard(markdownToCopy);
    if (copied) {
      setCopiedContent(true);
      if (copyFeedbackTimerRef.current) {
        clearTimeout(copyFeedbackTimerRef.current);
      }
      copyFeedbackTimerRef.current = setTimeout(() => {
        copyFeedbackTimerRef.current = null;
        setCopiedContent(false);
      }, 1500);
    }
  }, []);

  const handleManualRetry = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const targetTitle = titleRef.current;
    const targetContent = getLatestContent();
    retryCountRef.current = 0;
    setRetryCount(0);
    doSave(targetTitle, targetContent);
  }, [doSave, getLatestContent]);

  const editorPageContext = useMemo(
    () => ({
      workspaceId,
      pageId,
      filePath: currentFilePath,
    }),
    [workspaceId, pageId, currentFilePath]
  );

  const handleEditorDirty = useCallback(
    (meta?: { isRemote?: boolean }) => {
      isContentCacheStaleRef.current = true;
      statsListenersRef.current.forEach((listener) => listener());
      if (!meta?.isRemote) {
        scheduleSave(titleRef.current);
      }
    },
    [scheduleSave]
  );

  const authorName = authors?.[0] ?? 'Unknown';
  const remotePeers = useMemo(
    () => collabPeers.filter((p) => !p.isSelf),
    [collabPeers]
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Format toolbar */}
      {canEdit && (
        <div className="shrink-0">
          <FormatToolbar
            formattingState={formattingState}
            onCommand={execCommand}
            onOpenLink={(href) => {
              void handleOpenToolbarLink(href);
            }}
            onInsertImage={handleInsertImage}
            onInsertPageLink={handleInsertPageLink}
            openLinkPopoverNonce={openLinkPopoverNonce}
          />
        </div>
      )}

      {/* Independently scrollable editor canvas */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          style={{
            maxWidth: 768,
            margin: '0 auto',
            padding: '56px 32px 120px',
          }}
          className="max-[700px]:!px-5 max-[700px]:!pt-6 max-[700px]:!pb-20"
        >
          {collabEnabled && collabStatus === 'auth_error' ? (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-2.5"
              style={{
                backgroundColor: 'var(--amber-bg)',
                color: 'var(--amber-text)',
                borderColor:
                  'color-mix(in srgb, var(--amber-text) 28%, transparent)',
              }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle
                  className="h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <p className="text-[13px] leading-[18px]">
                  {collabAuthError &&
                  /permission|forbidden|403/i.test(collabAuthError)
                    ? 'Live sync paused because you no longer have permission to sync this page. Your local edits are still on this page.'
                    : 'Live sync paused because your session expired. Your local edits are still on this page.'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyContent()}
                  className="rounded-lg border px-3 py-1 text-[13px] font-medium transition-colors"
                  style={{
                    backgroundColor: 'var(--bg-primary)',
                    borderColor: 'var(--border-mid)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {copiedContent ? 'Copied' : 'Copy content'}
                </button>
                <button
                  type="button"
                  onClick={handleCollabReconnect}
                  className="rounded-lg px-3 py-1 text-[13px] font-medium text-white transition-colors"
                  style={{
                    backgroundColor: 'var(--accent)',
                  }}
                >
                  Reconnect
                </button>
              </div>
            </div>
          ) : showRestoredNotice ? (
            <div
              role="status"
              className="mb-4 flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--teal-bg)',
                color: 'var(--teal-text)',
                borderColor: 'transparent',
              }}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <Check className="h-3.5 w-3.5" />
                Restored revision
              </span>
              <button
                type="button"
                onClick={onDismissRestoredNotice}
                aria-label="Dismiss notice"
                className="rounded p-0.5 opacity-80 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : null}

          {/* Page title */}
          <input
            ref={titleInputRef}
            type="text"
            value={title}
            readOnly={!canEdit}
            aria-label="Page title"
            onChange={
              canEdit
                ? (e) => {
                    const newTitle = e.target.value;
                    titleRef.current = newTitle;
                    setTitle(newTitle);
                    if (titleSyncTimerRef.current) {
                      clearTimeout(titleSyncTimerRef.current);
                    }
                    titleSyncTimerRef.current = setTimeout(() => {
                      titleSyncTimerRef.current = null;
                      onTitleChange?.(titleRef.current);
                    }, 150);
                  }
                : undefined
            }
            onKeyDown={
              canEdit
                ? (e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (titleSyncTimerRef.current) {
                        clearTimeout(titleSyncTimerRef.current);
                        titleSyncTimerRef.current = null;
                      }
                      onTitleChange?.(titleRef.current);
                      if (saveTimerRef.current) {
                        clearTimeout(saveTimerRef.current);
                        saveTimerRef.current = null;
                      }
                      if (
                        titleRef.current !== savedTitleRef.current ||
                        pendingSaveRef.current !== null
                      ) {
                        doSave(titleRef.current, contentRef.current);
                      }
                      const editor = getEditor.current?.();
                      if (editor) {
                        try {
                          editor.action((ctx) => {
                            ctx.get(editorViewCtx).focus();
                          });
                          return;
                        } catch {
                          // Fall through to DOM focus
                        }
                      }
                      const proseMirror = document.querySelector<HTMLElement>(
                        '.milkdown .ProseMirror'
                      );
                      proseMirror?.focus();
                    }
                  }
                : undefined
            }
            onBlur={
              canEdit
                ? () => {
                    if (titleSyncTimerRef.current) {
                      clearTimeout(titleSyncTimerRef.current);
                      titleSyncTimerRef.current = null;
                    }
                    onTitleChange?.(titleRef.current);
                    if (saveTimerRef.current) {
                      clearTimeout(saveTimerRef.current);
                      saveTimerRef.current = null;
                    }
                    if (
                      titleRef.current !== savedTitleRef.current ||
                      pendingSaveRef.current !== null ||
                      hasPendingSaveRef.current
                    ) {
                      doSave(titleRef.current, getLatestContent());
                    }
                  }
                : undefined
            }
            placeholder="Untitled"
            style={{
              width: '100%',
              fontSize: 30,
              fontWeight: 500,
              lineHeight: 1.25,
              marginBottom: 10,
              border: 'none',
              background: 'transparent',
              color: 'var(--text-primary)',
              caretColor: canEdit ? 'var(--text-primary)' : 'transparent',
              cursor: canEdit ? 'text' : 'default',
            }}
            className="placeholder:text-[var(--text-tertiary)]"
          />

          {/* Page meta */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 12,
              color: 'var(--text-tertiary)',
              marginBottom: 28,
              paddingBottom: 20,
              borderBottom: '0.5px solid var(--border-weak)',
              flexWrap: 'wrap',
            }}
          >
            {/* Avatar */}
            <div
              style={{
                width: 22,
                height: 22,
                borderRadius: '50%',
                background: '#9fe1cb',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 9,
                fontWeight: 600,
                color: '#085041',
                flexShrink: 0,
              }}
            >
              {getInitials(authorName)}
            </div>
            <span>{authorName}</span>
            <span style={{ opacity: 0.4 }}>&middot;</span>

            {/* Last modified timestamp (StatusBar owns live save state & retry UI) */}
            <span>{relativeDate(savedAt ?? lastModifiedAt)}</span>

            {/* Tags */}
            {tags && tags.length > 0 && (
              <>
                <span style={{ opacity: 0.4 }}>&middot;</span>
                {tags.map((tag) => (
                  <span
                    key={tag}
                    style={{
                      display: 'inline-flex',
                      padding: '2px 8px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 500,
                      background: 'var(--purple-bg)',
                      color: 'var(--purple-text)',
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </>
            )}
          </div>

          {/* Milkdown editor — borderless */}
          <ErrorBoundary
            title="Unable to render editor"
            description="An unexpected error interrupted the document editor. Your sidebar and other pages are still available."
            resetLabel="Reload editor"
            resetKeys={[pageId, restoreNonce]}
            onReset={() => setEditorResetNonce((n) => n + 1)}
            secondaryAction={{
              label: 'Return to workspace',
              href: `/${workspaceSlug}`,
            }}
          >
            <MilkdownEditor
              key={`${pageId}:${restoreNonce}:${editorResetNonce}`}
              content={initialContent}
              editable={canEdit}
              onDirty={canEdit ? handleEditorDirty : undefined}
              editorHandleRef={editorHandleRef}
              className="borderless"
              onEditorReady={handleEditorReady}
              onFormattingStateChange={
                canEdit ? handleFormattingStateChange : undefined
              }
              onOpenLinkPopover={canEdit ? handleOpenLinkPopover : undefined}
              onCollabStatusChange={handleCollabStatusChange}
              onCollabPeersChange={setCollabPeers}
              onCollabAuthError={handleCollabAuthError}
              onCollabReconnectReady={handleCollabReconnectReady}
              onDocReset={onDocReset}
              pageContext={editorPageContext}
            />
          </ErrorBoundary>
        </div>
      </div>

      {/* Status bar */}
      <div
        style={{ ...statusBarStyle, position: 'relative' }}
        className="shrink-0"
        aria-live="polite"
      >
        <div className="flex flex-wrap items-center gap-3">
          <DocumentStats
            initialText={initialContent}
            subscribe={subscribeStats}
            getText={getLatestContent}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <EditorStatusIndicator
            canEdit={canEdit}
            collabEnabled={collabEnabled}
            collabStatus={collabStatus}
            isOnline={isOnline}
            isSaving={isSaving}
            saveError={saveError}
            hasPendingSave={hasPendingSave}
            savedAt={savedAt}
            retryCount={retryCount}
            onRetrySave={handleManualRetry}
            onReconnect={handleCollabReconnect}
          />

          {collabEnabled && remotePeers.length > 0 && (
            <span
              className="inline-flex items-center gap-1.5 text-xs"
              title={remotePeers.map((p) => p.name).join(', ')}
            >
              <span className="inline-flex -space-x-1">
                {remotePeers.slice(0, 3).map((peer) => (
                  <span
                    key={peer.clientId}
                    className="inline-flex h-4 w-4 items-center justify-center rounded-full text-[9px] font-semibold text-white ring-1 ring-[var(--bg-primary)]"
                    style={{ backgroundColor: peer.color }}
                  >
                    {getInitials(peer.name)}
                  </span>
                ))}
              </span>
              <span>
                {remotePeers.length}{' '}
                {remotePeers.length === 1 ? 'collaborator' : 'collaborators'}
              </span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── History ──────────────────────────────────────────────────────────── */

function renderDiffRow(row: DiffRow, key: number | string) {
  const bg =
    row.type === 'added'
      ? 'var(--diff-added-bg)'
      : row.type === 'removed'
        ? 'var(--diff-removed-bg)'
        : 'transparent';
  const marker =
    row.type === 'added' ? '+' : row.type === 'removed' ? '-' : ' ';
  const markerColor =
    row.type === 'added'
      ? 'var(--diff-added-text)'
      : row.type === 'removed'
        ? 'var(--diff-removed-text)'
        : 'var(--text-tertiary)';
  const textColor =
    row.type === 'added'
      ? 'var(--diff-added-text)'
      : row.type === 'removed'
        ? 'var(--diff-removed-text)'
        : 'var(--text-primary)';
  return (
    <div
      key={key}
      style={{
        display: 'grid',
        gridTemplateColumns: '28px 28px 14px 1fr',
        background: bg,
        padding: '1px 8px 1px 0',
        alignItems: 'baseline',
      }}
    >
      <span
        style={{
          color: 'var(--text-tertiary)',
          textAlign: 'right',
          paddingRight: 6,
          userSelect: 'none',
          opacity: 0.7,
        }}
      >
        {row.oldLine ?? ''}
      </span>
      <span
        style={{
          color: 'var(--text-tertiary)',
          textAlign: 'right',
          paddingRight: 6,
          userSelect: 'none',
          opacity: 0.7,
        }}
      >
        {row.newLine ?? ''}
      </span>
      <span
        style={{
          color: markerColor,
          fontWeight: 600,
          userSelect: 'none',
          textAlign: 'center',
        }}
      >
        {marker}
      </span>
      <span
        style={{
          color: textColor,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          paddingRight: 8,
        }}
      >
        {row.text || '\u00a0'}
      </span>
    </div>
  );
}

const EMPTY_EXPANDED_HUNKS = new Set<string>();

function RevisionDiff({
  oldContent,
  newContent,
}: {
  oldContent: string;
  newContent: string;
}) {
  const diffKey = `${oldContent}\0${newContent}`;
  const [expandedState, setExpandedState] = useState<{
    key: string;
    ids: Set<string>;
  }>(() => ({ key: diffKey, ids: new Set() }));

  const expandedHunks =
    expandedState.key === diffKey ? expandedState.ids : EMPTY_EXPANDED_HUNKS;

  const rows = useMemo<DiffRow[]>(
    () => buildDiffRows(oldContent, newContent),
    [oldContent, newContent]
  );

  const hasChanges = rows.some((r) => r.type !== 'unchanged');

  const segments = useMemo(
    () => (hasChanges ? buildCollapsedDiffSegments(rows) : []),
    [hasChanges, rows]
  );

  if (!hasChanges) {
    return (
      <div
        style={{
          padding: '32px 24px',
          fontSize: 13,
          color: 'var(--text-tertiary)',
          textAlign: 'center',
          borderRadius: 'var(--radius-lg)',
          border: '1px solid var(--editor-border)',
          background: 'var(--editor-muted)',
        }}
      >
        No content changes between these versions.
      </div>
    );
  }

  return (
    <div
      style={{
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--editor-border)',
        background: 'var(--editor-muted)',
        overflowX: 'auto',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        fontSize: 11.5,
        lineHeight: 1.5,
      }}
    >
      {segments.map((segment) => {
        if (segment.kind === 'row') {
          return renderDiffRow(segment.row, segment.rowIndex);
        }
        if (expandedHunks.has(segment.hunkId)) {
          return segment.rows.map((row, offset) =>
            renderDiffRow(row, segment.startIndex + offset)
          );
        }
        const count = segment.rows.length;
        return (
          <button
            key={`hunk-${segment.hunkId}`}
            type="button"
            onClick={() =>
              setExpandedState((prev) => {
                const next = new Set(
                  prev.key === diffKey ? prev.ids : EMPTY_EXPANDED_HUNKS
                );
                next.add(segment.hunkId);
                return { key: diffKey, ids: next };
              })
            }
            className="block w-full border-y px-3 py-1.5 text-center font-sans text-xs font-medium transition-colors hover:bg-[var(--diff-hunk-hover-bg)]"
            style={{
              background: 'var(--diff-hunk-bg)',
              borderColor: 'var(--editor-border)',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            {count === 1
              ? 'Show 1 unchanged line'
              : `Show ${count} unchanged lines`}
          </button>
        );
      })}
    </div>
  );
}

const LIVE_DOCUMENT_BASE_ID = '__live__';

function formatRevisionLabel(rev: {
  timestamp: Date | string;
  authorName: string;
  message?: string | null;
}) {
  const dateStr = new Date(rev.timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${dateStr} · ${rev.authorName}`;
}

function PageHistory({
  workspaceId,
  pageId,
  pageFilePath,
  requestedFilePath,
  basePath,
  canEdit,
  initialContent,
  editorKey,
  liveContentSourceRef,
  onRestored,
  onClose,
}: {
  workspaceId: string;
  pageId: string;
  pageFilePath: string;
  requestedFilePath: string;
  basePath: string;
  canEdit: boolean;
  initialContent: string;
  editorKey: string;
  liveContentSourceRef: RefObject<LiveContentSource | null>;
  onRestored: () => void;
  onClose?: () => void;
}) {
  const [selectedRevisionState, setSelectedRevisionState] = useState<
    string | null
  >(null);
  const [baseRevisionState, setBaseRevisionState] = useState<{
    forRevision: string;
    baseId: string;
  } | null>(null);
  const [viewMode, setViewMode] = useState<'diff' | 'preview'>('diff');
  const [confirmingRestore, setConfirmingRestore] = useState(false);
  const [previewResetNonce, setPreviewResetNonce] = useState(0);
  const [liveContent, setLiveContent] = useState(initialContent);
  const baseSelectId = useId();
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const {
    data: revisions,
    isLoading,
    error: historyError,
    refetch: refetchHistory,
    isFetching: historyFetching,
  } = useQuery(
    trpc.page.history.queryOptions({
      workspaceId,
      pageId,
    })
  );

  const selectedRevision =
    selectedRevisionState &&
    revisions?.some((r) => r.id === selectedRevisionState)
      ? selectedRevisionState
      : (revisions?.[0]?.id ?? null);

  const selectedIndex = useMemo(() => {
    if (!selectedRevision || !revisions) return -1;
    return revisions.findIndex((r) => r.id === selectedRevision);
  }, [selectedRevision, revisions]);

  const parentRevisionId = useMemo(() => {
    if (selectedIndex < 0 || !revisions) return null;
    return revisions[selectedIndex + 1]?.id ?? null;
  }, [selectedIndex, revisions]);

  const defaultBaseId = parentRevisionId ?? LIVE_DOCUMENT_BASE_ID;
  const effectiveBaseId =
    selectedRevision &&
    baseRevisionState?.forRevision === selectedRevision &&
    baseRevisionState.baseId !== selectedRevision &&
    (baseRevisionState.baseId === LIVE_DOCUMENT_BASE_ID ||
      revisions?.some((r) => r.id === baseRevisionState.baseId))
      ? baseRevisionState.baseId
      : defaultBaseId;

  const isComparingAgainstLive = effectiveBaseId === LIVE_DOCUMENT_BASE_ID;
  const shouldTrackLiveContent =
    (isComparingAgainstLive && viewMode === 'diff') || selectedIndex === 0;

  useEffect(() => {
    if (!shouldTrackLiveContent) {
      return;
    }

    const syncLiveContent = (nextContent: string) => {
      setLiveContent((prev) => (prev === nextContent ? prev : nextContent));
    };

    const source = liveContentSourceRef.current;
    syncLiveContent(source ? source.getLatestContent() : initialContent);

    if (!source) {
      return;
    }

    return subscribeLiveContentUpdates(source, syncLiveContent, 250);
  }, [shouldTrackLiveContent, editorKey, initialContent, liveContentSourceRef]);

  const {
    data: revisionContent,
    error: revisionContentError,
    refetch: refetchRevisionContent,
    isFetching: revisionContentFetching,
  } = useQuery(
    trpc.page.historyContent.queryOptions(
      { workspaceId, pageId, revisionId: selectedRevision! },
      { enabled: !!selectedRevision }
    )
  );

  const {
    data: baseRevisionContent,
    error: baseRevisionContentError,
    refetch: refetchBaseRevisionContent,
    isFetching: baseRevisionContentFetching,
  } = useQuery(
    trpc.page.historyContent.queryOptions(
      { workspaceId, pageId, revisionId: effectiveBaseId },
      {
        enabled: Boolean(
          selectedRevision && effectiveBaseId && !isComparingAgainstLive
        ),
      }
    )
  );

  const restoreMutation = useMutation(
    trpc.page.restore.mutationOptions({
      onSuccess: async (restored) => {
        setConfirmingRestore(false);
        const patchCache = (targetFilePath: string) => {
          queryClient.setQueryData(
            trpc.page.getByPath.queryKey({
              workspaceId,
              filePath: targetFilePath,
            }),
            (prev) =>
              prev
                ? {
                    ...prev,
                    title: restored.title ?? prev.title,
                    lastRevisionId:
                      restored.lastRevisionId ?? prev.lastRevisionId,
                    lastModifiedAt:
                      restored.lastModifiedAt ?? prev.lastModifiedAt,
                    content: restored.content ?? prev.content,
                    frontmatter: restored.frontmatter ?? prev.frontmatter,
                  }
                : prev
          );
        };

        patchCache(pageFilePath);
        if (requestedFilePath !== pageFilePath) {
          patchCache(requestedFilePath);
        }

        await Promise.all([
          queryClient.invalidateQueries(
            trpc.page.getByPath.queryFilter({
              workspaceId,
              filePath: pageFilePath,
            })
          ),
          queryClient.invalidateQueries(trpc.page.list.pathFilter()),
          queryClient.invalidateQueries(
            trpc.workspace.bootstrap.queryFilter({ workspaceId })
          ),
          queryClient.invalidateQueries(
            trpc.page.history.queryFilter({ workspaceId, pageId })
          ),
        ]);

        onRestored();
        router.push(`${basePath}?restored=1`, { scroll: false });
      },
    })
  );

  const baseIndex = useMemo(() => {
    if (isComparingAgainstLive || !revisions) return -1;
    return revisions.findIndex((r) => r.id === effectiveBaseId);
  }, [isComparingAgainstLive, revisions, effectiveBaseId]);

  const diffPair = useMemo(() => {
    if (!revisionContent) return null;
    if (isComparingAgainstLive) {
      return {
        oldContent: revisionContent.content,
        newContent: liveContent,
        caption: 'Comparing selected version → Live document',
      };
    }
    if (!baseRevisionContent) return null;
    // revisions are sorted newest-first, so a smaller index is newer.
    if (baseIndex >= 0 && selectedIndex >= 0 && baseIndex < selectedIndex) {
      return {
        oldContent: revisionContent.content,
        newContent: baseRevisionContent.content,
        caption: 'Comparing selected version → newer version',
      };
    }
    return {
      oldContent: baseRevisionContent.content,
      newContent: revisionContent.content,
      caption:
        effectiveBaseId === parentRevisionId
          ? 'Changes from previous version'
          : 'Changes from selected base version',
    };
  }, [
    revisionContent,
    isComparingAgainstLive,
    liveContent,
    baseRevisionContent,
    baseIndex,
    selectedIndex,
    effectiveBaseId,
    parentRevisionId,
  ]);

  const otherRevisions = useMemo(() => {
    if (!revisions) return [];
    return revisions.filter((r) => r.id !== selectedRevision);
  }, [revisions, selectedRevision]);

  const isCurrentVersion =
    selectedIndex === 0 &&
    revisionContent != null &&
    revisionContent.content.replace(/\r\n/g, '\n').trimEnd() ===
      liveContent.replace(/\r\n/g, '\n').trimEnd();

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Pinned panel header */}
      <div
        className="shrink-0 border-b px-5 py-4"
        style={{ borderColor: 'var(--border-weak)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            className="text-sm font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Version history
          </h2>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close panel"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[var(--bg-secondary)]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
          Compare any two versions or diff against the live document
        </p>
      </div>

      {/* Scrollable panel body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {historyError ? (
          <QueryErrorState
            variant="inline"
            error={historyError}
            resource="history"
            onRetry={refetchHistory}
            isRetrying={historyFetching}
          />
        ) : isLoading ? (
          <div className="mt-8 flex justify-center">
            <Loader2
              className="h-5 w-5 animate-spin"
              style={{ color: 'var(--text-tertiary)' }}
            />
          </div>
        ) : (
          <div className="space-y-5">
            {/* Revision list */}
            <div>
              <h3
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: 'var(--text-secondary)',
                  marginBottom: 8,
                }}
              >
                Versions
              </h3>
              {!revisions || revisions.length === 0 ? (
                <p style={{ fontSize: 13, color: 'var(--text-tertiary)' }}>
                  No history yet
                </p>
              ) : (
                <div
                  className="max-h-52 space-y-1 overflow-y-auto rounded-lg border p-1.5"
                  style={{ borderColor: 'var(--border-weak)' }}
                >
                  {revisions.map((rev, idx) => (
                    <button
                      key={rev.id}
                      type="button"
                      onClick={() => {
                        setSelectedRevisionState(rev.id);
                        setConfirmingRestore(false);
                      }}
                      style={{
                        width: '100%',
                        textAlign: 'left',
                        padding: '8px 10px',
                        fontSize: 13,
                        borderRadius: 'var(--radius-sm)',
                        border: 'none',
                        cursor: 'pointer',
                        background:
                          selectedRevision === rev.id
                            ? 'var(--accent-light)'
                            : 'transparent',
                        color:
                          selectedRevision === rev.id
                            ? 'var(--accent-text)'
                            : 'var(--text-secondary)',
                      }}
                      className={
                        selectedRevision !== rev.id
                          ? 'hover:bg-[var(--bg-secondary)]'
                          : ''
                      }
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span style={{ fontWeight: 500 }}>
                          {new Date(rev.timestamp).toLocaleDateString(
                            undefined,
                            {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            }
                          )}
                        </span>
                        {idx === 0 && (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              background: 'var(--bg-secondary)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            Latest
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 11,
                          color: 'var(--text-tertiary)',
                        }}
                      >
                        {rev.authorName}
                        {rev.message && ` \u2014 ${rev.message}`}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Selected revision controls & diff/preview */}
            {selectedRevision && revisionContent ? (
              <div className="space-y-3">
                {/* Base-revision selector */}
                <div className="space-y-1.5">
                  <label
                    htmlFor={baseSelectId}
                    className="block text-xs font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    Compare against
                  </label>
                  <select
                    id={baseSelectId}
                    aria-label="Compare against"
                    value={effectiveBaseId}
                    onChange={(e) =>
                      setBaseRevisionState({
                        forRevision: selectedRevision,
                        baseId: e.target.value,
                      })
                    }
                    className="block w-full rounded-md border px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[var(--accent-light)]"
                    style={{
                      borderColor: 'var(--border-mid)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <option value={LIVE_DOCUMENT_BASE_ID}>
                      Live document (current)
                    </option>
                    {otherRevisions.map((rev) => (
                      <option key={rev.id} value={rev.id}>
                        {rev.id === parentRevisionId
                          ? `Previous version — ${formatRevisionLabel(rev)}`
                          : formatRevisionLabel(rev)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Mode toggle + Restore action */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    style={{
                      display: 'inline-flex',
                      background: 'var(--bg-secondary)',
                      borderRadius: 'var(--radius-md)',
                      padding: 2,
                      gap: 2,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => setViewMode('diff')}
                      style={{
                        padding: '3px 10px',
                        fontSize: 12,
                        fontWeight: viewMode === 'diff' ? 500 : 400,
                        color:
                          viewMode === 'diff'
                            ? 'var(--text-primary)'
                            : 'var(--text-secondary)',
                        background:
                          viewMode === 'diff'
                            ? 'var(--bg-primary)'
                            : 'transparent',
                        border: 'none',
                        borderRadius: 'var(--radius-sm)',
                        cursor: 'pointer',
                      }}
                    >
                      Diff
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode('preview')}
                      style={{
                        padding: '3px 10px',
                        fontSize: 12,
                        fontWeight: viewMode === 'preview' ? 500 : 400,
                        color:
                          viewMode === 'preview'
                            ? 'var(--text-primary)'
                            : 'var(--text-secondary)',
                        background:
                          viewMode === 'preview'
                            ? 'var(--bg-primary)'
                            : 'transparent',
                        border: 'none',
                        borderRadius: 'var(--radius-sm)',
                        cursor: 'pointer',
                      }}
                    >
                      Preview
                    </button>
                  </div>

                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {isCurrentVersion ? (
                        <button
                          type="button"
                          disabled
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '5px 10px',
                            fontSize: 12,
                            fontWeight: 500,
                            color: 'var(--text-tertiary)',
                            background: 'var(--bg-secondary)',
                            border: '1px solid var(--border-weak)',
                            borderRadius: 'var(--radius-md)',
                            cursor: 'not-allowed',
                          }}
                        >
                          Current version
                        </button>
                      ) : confirmingRestore ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              restoreMutation.mutate({
                                workspaceId,
                                pageId,
                                revisionId: selectedRevision,
                              })
                            }
                            disabled={restoreMutation.isPending}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              padding: '5px 10px',
                              fontSize: 12,
                              fontWeight: 500,
                              color: '#eeedfe',
                              background: 'var(--accent)',
                              border: 'none',
                              borderRadius: 'var(--radius-md)',
                              cursor: 'pointer',
                              opacity: restoreMutation.isPending ? 0.5 : 1,
                            }}
                            className="hover:!bg-[var(--accent-hover)]"
                          >
                            <RotateCcw style={{ width: 13, height: 13 }} />
                            {restoreMutation.isPending
                              ? 'Restoring…'
                              : 'Confirm restore'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingRestore(false)}
                            disabled={restoreMutation.isPending}
                            className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-[var(--bg-secondary)]"
                            style={{
                              borderColor: 'var(--border-mid)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmingRestore(true)}
                          disabled={restoreMutation.isPending}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: '5px 10px',
                            fontSize: 12,
                            fontWeight: 500,
                            color: '#eeedfe',
                            background: 'var(--accent)',
                            border: 'none',
                            borderRadius: 'var(--radius-md)',
                            cursor: 'pointer',
                            opacity: restoreMutation.isPending ? 0.5 : 1,
                          }}
                          className="hover:!bg-[var(--accent-hover)]"
                        >
                          <RotateCcw style={{ width: 13, height: 13 }} />
                          Restore this version
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p
                  className="text-xs"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  {viewMode === 'diff'
                    ? (diffPair?.caption ?? 'Loading comparison…')
                    : `Viewing version from ${new Date(
                        revisions?.find((r) => r.id === selectedRevision)
                          ?.timestamp ?? ''
                      ).toLocaleString()}`}
                </p>

                {restoreMutation.error && (
                  <p className="text-xs text-[var(--error-text)]">
                    {formatTrpcError(restoreMutation.error)}
                  </p>
                )}

                {viewMode === 'diff' ? (
                  baseRevisionContentError ? (
                    <QueryErrorState
                      variant="inline"
                      error={baseRevisionContentError}
                      resource="history"
                      title="Unable to load comparison version"
                      message="A temporary issue prevented the base revision from loading for diff comparison."
                      onRetry={refetchBaseRevisionContent}
                      isRetrying={baseRevisionContentFetching}
                    />
                  ) : diffPair ? (
                    <RevisionDiff
                      oldContent={diffPair.oldContent}
                      newContent={diffPair.newContent}
                    />
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        height: 120,
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13,
                        color: 'var(--text-tertiary)',
                      }}
                    >
                      <Loader2 className="h-4 w-4 animate-spin" />
                    </div>
                  )
                ) : (
                  <div
                    style={{
                      borderRadius: 'var(--radius-lg)',
                      border: '1px solid var(--editor-border)',
                      background: 'var(--editor-muted)',
                      padding: 16,
                    }}
                  >
                    <ErrorBoundary
                      variant="inline"
                      title="Unable to preview this version"
                      description="An unexpected error occurred while rendering this revision."
                      resetLabel="Reload preview"
                      resetKeys={[selectedRevision]}
                      onReset={() => setPreviewResetNonce((n) => n + 1)}
                    >
                      <MilkdownEditor
                        key={`${selectedRevision}:${previewResetNonce}`}
                        content={revisionContent.content}
                        editable={false}
                        pageContext={{
                          workspaceId,
                          pageId,
                          filePath: pageFilePath,
                        }}
                      />
                    </ErrorBoundary>
                  </div>
                )}
              </div>
            ) : selectedRevision && revisionContentError ? (
              <QueryErrorState
                variant="inline"
                error={revisionContentError}
                resource="history"
                onRetry={refetchRevisionContent}
                isRetrying={revisionContentFetching}
              />
            ) : (
              revisions &&
              revisions.length > 0 && (
                <div
                  style={{
                    display: 'flex',
                    height: 120,
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 13,
                    color: 'var(--text-tertiary)',
                  }}
                >
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
              )
            )}
          </div>
        )}
      </div>
    </div>
  );
}
