'use client';

import { useRouter } from 'next/navigation';
import { FileText, Loader2, Plus } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';
import { EmptyStateShell } from '@/components/ui/empty-state-shell';

export function EmptySpace({
  workspaceId,
  workspaceSlug,
  spaceId,
  spaceSlug,
  canEdit,
}: {
  workspaceId: string;
  workspaceSlug: string;
  spaceId: string;
  spaceSlug: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const createPage = useMutation(
    trpc.page.create.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: (newPage) => {
        queryClient.invalidateQueries(trpc.page.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        const pagePath = newPage.filePath
          .replace(`${spaceSlug}/`, '')
          .replace(/\.md$/, '');
        router.push(`/${workspaceSlug}/${spaceSlug}/${pagePath}`);
      },
    })
  );

  async function handleCreatePage() {
    await flushPendingPageSaves();
    createPage.mutate({
      workspaceId,
      spaceId,
      title: 'Untitled',
      content: '',
    });
  }

  const errorMessage = createPage.error
    ? formatTrpcError(
        createPage.error,
        'Could not create page. Check your connection and try again.'
      )
    : null;

  return (
    <EmptyStateShell
      icon={
        <FileText
          style={{ width: 32, height: 32, color: 'var(--text-tertiary)' }}
        />
      }
      title="This space is empty"
      description={
        canEdit
          ? 'Create your first page to get started.'
          : 'No pages have been created in this space yet.'
      }
      error={errorMessage}
      onRetry={canEdit ? handleCreatePage : undefined}
      isRetrying={createPage.isPending}
      maxWidthClassName="max-w-xs"
    >
      {canEdit && (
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
      )}
    </EmptyStateShell>
  );
}
