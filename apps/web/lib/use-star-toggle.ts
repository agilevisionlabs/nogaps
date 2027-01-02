'use client';

import { useCallback } from 'react';
import { trpc } from '@/lib/trpc';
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
  const utils = trpc.useUtils();

  const mutation = trpc.star.toggle.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onMutate: async (variables) => {
      await utils.workspace.bootstrap.cancel({ workspaceId });
      const previous = utils.workspace.bootstrap.getData({ workspaceId });

      if (previous) {
        utils.workspace.bootstrap.setData({ workspaceId }, (prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            starredPageIds: toggleStarredPageIds(
              prev.starredPageIds,
              variables.pageId
            ),
          };
        });
      }

      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous) {
        utils.workspace.bootstrap.setData({ workspaceId }, context.previous);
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
      void utils.workspace.bootstrap.invalidate({ workspaceId });
    },
  });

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
