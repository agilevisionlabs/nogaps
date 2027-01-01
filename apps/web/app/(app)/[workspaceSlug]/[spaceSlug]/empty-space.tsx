'use client';

import { useRouter } from 'next/navigation';
import { FileText, Loader2, Plus } from 'lucide-react';
import { trpc } from '@/lib/trpc';
import { flushPendingPageSaves } from '@/lib/pending-save-coordinator';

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
  const utils = trpc.useUtils();

  const createPage = trpc.page.create.useMutation({
    onSuccess: (newPage) => {
      utils.page.list.invalidate();
      utils.workspace.bootstrap.invalidate({ workspaceId });
      const pagePath = newPage.filePath
        .replace(`${spaceSlug}/`, '')
        .replace(/\.md$/, '');
      router.push(`/${workspaceSlug}/${spaceSlug}/${pagePath}`);
    },
  });

  async function handleCreatePage() {
    await flushPendingPageSaves();
    createPage.mutate({
      workspaceId,
      spaceId,
      title: 'Untitled',
      content: '',
    });
  }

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
        {canEdit ? (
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
