'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Plus } from 'lucide-react';
import { resolveSpaceSlug } from '@nogaps/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { EmptyStateShell } from '@/components/ui/empty-state-shell';
import { FormField } from '@/components/ui/form-field';

export function EmptyWorkspace({
  workspaceId,
  workspaceSlug,
}: {
  workspaceId: string;
  workspaceSlug: string;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const createSpace = useMutation(
    trpc.space.create.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: (space) => {
        queryClient.invalidateQueries(trpc.space.list.pathFilter());
        queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        router.push(`/${workspaceSlug}/${space.slug}`);
      },
    })
  );

  const { slug, error: slugError } = resolveSpaceSlug(name);

  function submitSpace() {
    const trimmedName = name.trim();
    if (!trimmedName || !slug) return;
    createSpace.mutate({
      workspaceId,
      name: trimmedName,
      slug,
    });
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    submitSpace();
  }

  const mutationError = createSpace.error
    ? formatTrpcError(
        createSpace.error,
        'Could not create space. Check your connection and try again.'
      )
    : null;

  return (
    <EmptyStateShell
      title="Create your first space"
      description="Spaces organize your pages by topic or team."
      error={mutationError}
      onRetry={slug ? submitSpace : undefined}
      isRetrying={createSpace.isPending}
    >
      <form onSubmit={handleSubmit} className="mt-6 text-left">
        <FormField label="Space name" required error={slugError}>
          {(controlProps) => (
            <input
              {...controlProps}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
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
          disabled={createSpace.isPending || !slug}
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
    </EmptyStateShell>
  );
}
