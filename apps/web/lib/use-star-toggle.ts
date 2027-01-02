'use client';

import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { toast } from '@/lib/toast-store';

/**
 * Pure helper for optimistic updates on `starredPageIds`.
 * Removes `pageId` if already starred, otherwise appends it.
 */
export function toggleStarredPageIds(
  starredPageIds: readonly string[],
  pageId: string
): string[] {
  if (starredPageIds.includes(pageId)) {
    return starredPageIds.filter((id) => id !== pageId);
  }
  return [...starredPageIds, pageId];
}

/**
 * Toggles a page's starred status with optimistic updates to the
 * `trpc.workspace.bootstrap` cache and rollback + error toast on failure.
 */
export function useToggleStar(workspaceId: string) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const mutation = useMutation(
    trpc.star.toggle.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onMutate: async (variables) => {
        await queryClient.cancelQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
        const previous = queryClient.getQueryData(
          trpc.workspace.bootstrap.queryKey({ workspaceId })
        );

        if (previous) {
          queryClient.setQueryData(
            trpc.workspace.bootstrap.queryKey({ workspaceId }),
            (prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                starredPageIds: toggleStarredPageIds(
                  prev.starredPageIds,
                  variables.pageId
                ),
              };
            }
          );
        }

        return { previous };
      },
      onError: (error, _variables, context) => {
        if (context?.previous) {
          queryClient.setQueryData(
            trpc.workspace.bootstrap.queryKey({ workspaceId }),
            context.previous
          );
        }
        toast.error({
          title: 'Could not update star',
          description: formatTrpcError(
            error,
            'Failed to update starred status. Please try again.'
          ),
        });
      },
      onSettled: () => {
        void queryClient.invalidateQueries(
          trpc.workspace.bootstrap.queryFilter({ workspaceId })
        );
      },
    })
  );

  const toggleStar = useCallback(
    (pageId: string) => {
      if (!workspaceId) return;
      mutation.mutate({ workspaceId, pageId });
    },
    [mutation, workspaceId]
  );

  return {
    toggleStar,
    isPending: mutation.isPending,
  };
}
