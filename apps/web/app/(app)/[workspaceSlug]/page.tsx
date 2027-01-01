'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { Loader2, Plus } from 'lucide-react';
import { FormField } from '@/components/ui/form-field';
import { QueryErrorState } from '@/components/ui/query-error-state';

/**
 * Workspace home — redirects to the first page of the first space.
 * If no spaces exist, shows a prompt to create one.
 */
export default function WorkspaceHomePage() {
  const router = useRouter();
  const { workspaceSlug } = useParams<{ workspaceSlug: string }>();

  const {
    data: workspace,
    isLoading: wsLoading,
    error: wsError,
    refetch: refetchWorkspace,
    isFetching: wsFetching,
  } = trpc.workspace.getBySlug.useQuery({
    slug: workspaceSlug,
  });

  const {
    data: spaces,
    isLoading: spacesLoading,
    error: spacesError,
    refetch: refetchSpaces,
    isFetching: spacesFetching,
  } = trpc.space.list.useQuery(
    { workspaceId: workspace?.id ?? '' },
    { enabled: !!workspace?.id }
  );

  const firstSpace = spaces?.[0];

  const {
    data: pages,
    error: pagesError,
    refetch: refetchPages,
    isFetching: pagesFetching,
  } = trpc.page.list.useQuery(
    { workspaceId: workspace?.id ?? '', spaceId: firstSpace?.id ?? '' },
    { enabled: !!workspace?.id && !!firstSpace?.id }
  );

  useEffect(() => {
    if (!spaces || !firstSpace) return;

    // If no pages exist yet, go to the space home (which has a "Create first page" action)
    if (pages && pages.length === 0) {
      router.replace(`/${workspaceSlug}/${firstSpace.slug}`);
      return;
    }

    // Redirect to the first page (sorted by sortOrder)
    if (pages && pages.length > 0) {
      const first =
        [...pages]
          .filter((p) => !p.parentPageId)
          .sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? pages[0];

      const pagePath = first.filePath
        .replace(`${firstSpace.slug}/`, '')
        .replace(/\.md$/, '');

      router.replace(`/${workspaceSlug}/${firstSpace.slug}/${pagePath}`);
    }
  }, [spaces, firstSpace, pages, workspaceSlug, router]);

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

  if (!wsLoading && !workspace) {
    return (
      <QueryErrorState
        error={{ data: { code: 'NOT_FOUND' } }}
        resource="workspace"
        actionHref="/dashboard"
        actionLabel="Go to dashboard"
      />
    );
  }

  if (spacesError) {
    return (
      <QueryErrorState
        error={spacesError}
        resource="spaces"
        onRetry={refetchSpaces}
        isRetrying={spacesFetching}
        actionHref="/dashboard"
        actionLabel="Go to dashboard"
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
        actionHref={
          firstSpace ? `/${workspaceSlug}/${firstSpace.slug}` : '/dashboard'
        }
        actionLabel={firstSpace ? 'Open space' : 'Go to dashboard'}
      />
    );
  }

  // No accessible spaces
  if (!spacesLoading && spaces && spaces.length === 0 && workspace) {
    if (workspace.role === 'owner' || workspace.role === 'admin') {
      return (
        <EmptyWorkspace
          workspaceId={workspace.id}
          workspaceSlug={workspaceSlug}
        />
      );
    }

    if (workspace.role === 'guest') {
      return (
        <div className="flex h-full items-center justify-center">
          <div className="w-full max-w-sm text-center">
            <h2
              className="text-lg font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              No spaces shared with you yet
            </h2>
            <p
              className="mt-1 text-sm"
              style={{ color: 'var(--text-secondary)' }}
            >
              Ask a workspace admin to add you to a space or share a page with
              you.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="flex h-full items-center justify-center">
        <div className="w-full max-w-sm text-center">
          <h2
            className="text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            No spaces available yet
          </h2>
          <p
            className="mt-1 text-sm"
            style={{ color: 'var(--text-secondary)' }}
          >
            Ask a workspace admin to create a space or add you to a private
            space.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center">
      <Loader2
        className="h-5 w-5 animate-spin"
        style={{ color: 'var(--text-tertiary)' }}
      />
    </div>
  );
}

function EmptyWorkspace({
  workspaceId,
  workspaceSlug,
}: {
  workspaceId: string;
  workspaceSlug: string;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const createSpace = trpc.space.create.useMutation({
    onSuccess: (space) => {
      utils.space.list.invalidate();
      router.push(`/${workspaceSlug}/${space.slug}`);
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
    const trimmedName = name.trim();
    if (!trimmedName) return;
    const derivedSlug = slugify(trimmedName);
    if (!derivedSlug) {
      setValidationError(
        'Space name must include at least one letter or number.'
      );
      return;
    }
    setValidationError(null);
    createSpace.mutate({
      workspaceId,
      name: trimmedName,
      slug: derivedSlug,
    });
  }

  const errorMessage =
    validationError ??
    (createSpace.error ? formatTrpcError(createSpace.error) : undefined);

  return (
    <div className="flex h-full items-center justify-center">
      <div className="w-full max-w-sm text-center">
        <h2
          className="text-lg font-semibold"
          style={{ color: 'var(--text-primary)' }}
        >
          Create your first space
        </h2>
        <p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
          Spaces organize your pages by topic or team.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 text-left">
          <FormField label="Space name" required error={errorMessage}>
            {(controlProps) => (
              <input
                {...controlProps}
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (validationError) setValidationError(null);
                  if (createSpace.error) createSpace.reset();
                }}
                placeholder="e.g. Engineering, Product, Design"
                className="block w-full rounded-md px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1"
                style={{
                  border: '1px solid var(--border-mid)',
                  color: 'var(--text-primary)',
                  backgroundColor: 'var(--bg-primary)',
                }}
              />
            )}
          </FormField>
          <button
            type="submit"
            disabled={createSpace.isPending || !name.trim()}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {createSpace.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Create space
          </button>
        </form>
      </div>
    </div>
  );
}
