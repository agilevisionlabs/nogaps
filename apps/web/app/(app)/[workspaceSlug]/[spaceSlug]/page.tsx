'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { trpc } from '@/lib/trpc';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';
import { Loader2, Plus, FileText } from 'lucide-react';
import { QueryErrorState } from '@/components/ui/query-error-state';

/**
 * Space home — redirects to the first page if one exists.
 * Only shows UI when the space is empty (create first page prompt).
 */
export default function SpaceHomePage() {
  const router = useRouter();
  const { workspaceSlug, spaceSlug } = useParams<{
    workspaceSlug: string;
    spaceSlug: string;
  }>();

  const {
    data: workspace,
    error: wsError,
    refetch: refetchWorkspace,
    isFetching: wsFetching,
  } = trpc.workspace.getBySlug.useQuery({
    slug: workspaceSlug,
  });

  const {
    data: space,
    isLoading: spaceLoading,
    error: spaceError,
    refetch: refetchSpace,
    isFetching: spaceFetching,
  } = trpc.space.getBySlug.useQuery(
    { workspaceId: workspace?.id ?? '', slug: spaceSlug },
    { enabled: !!workspace?.id }
  );

  const {
    data: pages,
    isLoading: pagesLoading,
    error: pagesError,
    refetch: refetchPages,
    isFetching: pagesFetching,
  } = trpc.page.list.useQuery(
    { workspaceId: workspace?.id ?? '', spaceId: space?.id ?? '' },
    { enabled: !!workspace?.id && !!space?.id }
  );

  const utils = trpc.useUtils();

  const createPage = trpc.page.create.useMutation({
    onSuccess: (newPage) => {
      utils.page.list.invalidate();
      const pagePath = newPage.filePath
        .replace(`${spaceSlug}/`, '')
        .replace(/\.md$/, '');
      router.push(`/${workspaceSlug}/${spaceSlug}/${pagePath}`);
    },
  });

  // Redirect to first page if pages exist
  useEffect(() => {
    if (!pages || pages.length === 0) return;

    const first =
      [...pages]
        .filter((p) => !p.parentPageId)
        .sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? pages[0];

    const pagePath = first.filePath
      .replace(`${spaceSlug}/`, '')
      .replace(/\.md$/, '');

    router.replace(`/${workspaceSlug}/${spaceSlug}/${pagePath}`);
  }, [pages, spaceSlug, workspaceSlug, router]);

  async function handleCreatePage() {
    if (!workspace || !space) return;
    await flushPendingPageSaves();
    createPage.mutate({
      workspaceId: workspace.id,
      spaceId: space.id,
      title: 'Untitled',
      content: '',
    });
  }

  // Terminal error check BEFORE loading/null checks (F-01)
  if (wsError) {
    return (
      <QueryErrorState
        error={wsError}
        resource="workspace"
        onRetry={refetchWorkspace}
        isRetrying={wsFetching}
        actionHref="/dashboard"
        actionLabel="Go to dashboard"
      />
    );
  }

  if (spaceError) {
    return (
      <QueryErrorState
        error={spaceError}
        resource="space"
        onRetry={refetchSpace}
        isRetrying={spaceFetching}
        actionHref={`/${workspaceSlug}`}
        actionLabel="Return to workspace"
      />
    );
  }

  if (pagesError) {
    return (
      <QueryErrorState
        error={pagesError}
        resource="page"
        onRetry={refetchPages}
        isRetrying={pagesFetching}
        actionHref={`/${workspaceSlug}`}
        actionLabel="Return to workspace"
      />
    );
  }

  // Loading
  if (spaceLoading || pagesLoading || !workspace) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2
          className="h-5 w-5 animate-spin"
          style={{ color: 'var(--text-tertiary)' }}
        />
      </div>
    );
  }

  if (!space) {
    return (
      <QueryErrorState
        error={{ data: { code: 'NOT_FOUND' } }}
        resource="space"
        actionHref={`/${workspaceSlug}`}
        actionLabel="Return to workspace"
      />
    );
  }

  // If pages exist, the useEffect redirect will fire — show spinner
  if (pages && pages.length > 0) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2
          className="h-5 w-5 animate-spin"
          style={{ color: 'var(--text-tertiary)' }}
        />
      </div>
    );
  }

  // Empty space — show create prompt for editors/admins, read-only state otherwise
  return (
    <div className="flex h-full items-center justify-center px-4">
      <div className="text-center" style={{ maxWidth: 320 }}>
        <FileText
          className="mx-auto"
          style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
        />
        <p
          className="mt-3 text-sm font-medium"
          style={{ color: 'var(--text-primary)' }}
        >
          This space is empty
        </p>
        {space.canEdit ? (
          <>
            <p
              className="mt-1 text-sm"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Create your first page to get started.
            </p>
            <button
              type="button"
              onClick={handleCreatePage}
              disabled={createPage.isPending}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent)',
                borderRadius: 'var(--radius-md)',
                border: 'none',
                cursor: 'pointer',
              }}
            >
              {createPage.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              Create first page
            </button>
          </>
        ) : (
          <p className="mt-1 text-sm" style={{ color: 'var(--text-tertiary)' }}>
            No pages have been created in this space yet.
          </p>
        )}
      </div>
    </div>
  );
}
