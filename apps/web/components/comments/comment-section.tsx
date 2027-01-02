'use client';

import { memo, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { QueryErrorState } from '@/components/ui/query-error-state';
import { CommentThread, type CommentItem } from './comment-thread';
import { handleCommentTextareaKeyDown } from './comment-keyboard';
import { MessageSquare, Loader2, X } from 'lucide-react';

interface CommentSectionProps {
  workspaceId: string;
  pageId: string;
  currentUserId?: string;
  docked?: boolean;
  onClose?: () => void;
}

export type CommentFilter = 'open' | 'resolved' | 'all';

export interface CommentTreeIndex {
  childrenByParentId: Map<string | null, CommentItem[]>;
  activeCount: number;
}

export interface FilteredRootComments {
  openCount: number;
  resolvedCount: number;
  allCount: number;
  filteredComments: CommentItem[];
}

const EMPTY_COMMENTS: CommentItem[] = [];

export function indexComments(comments: CommentItem[]): CommentTreeIndex {
  const childrenByParentId = new Map<string | null, CommentItem[]>();
  let activeCount = 0;

  for (const comment of comments) {
    if (!comment.deletedAt) {
      activeCount += 1;
    }
    const key = comment.parentId || null;
    const siblings = childrenByParentId.get(key);
    if (siblings) {
      siblings.push(comment);
    } else {
      childrenByParentId.set(key, [comment]);
    }
  }

  return { childrenByParentId, activeCount };
}

export function filterRootComments(
  rootComments: CommentItem[],
  filter: CommentFilter
): FilteredRootComments {
  let openCount = 0;
  let resolvedCount = 0;
  const filteredComments: CommentItem[] = [];

  for (const comment of rootComments) {
    const isResolved = Boolean(comment.resolvedAt);
    if (isResolved) {
      resolvedCount += 1;
    } else {
      openCount += 1;
    }

    if (
      filter === 'all' ||
      (filter === 'open' && !isResolved) ||
      (filter === 'resolved' && isResolved)
    ) {
      filteredComments.push(comment);
    }
  }

  return {
    openCount,
    resolvedCount,
    allCount: rootComments.length,
    filteredComments,
  };
}

export function isBlockingCommentError(
  error: unknown,
  comments: CommentItem[] | undefined
): boolean {
  return Boolean(error && comments === undefined);
}

function useCommentFilter() {
  return useState<CommentFilter>('open');
}

function CommentFilterBar({
  filter,
  onChange,
  openCount,
  resolvedCount,
  allCount,
  fullWidth = false,
}: {
  filter: CommentFilter;
  onChange: (next: CommentFilter) => void;
  openCount: number;
  resolvedCount: number;
  allCount: number;
  fullWidth?: boolean;
}) {
  const options: Array<{ id: CommentFilter; label: string; count: number }> = [
    { id: 'open', label: 'Open', count: openCount },
    { id: 'resolved', label: 'Resolved', count: resolvedCount },
    { id: 'all', label: 'All', count: allCount },
  ];

  return (
    <div
      role="group"
      aria-label="Filter comments"
      className={
        fullWidth
          ? 'grid grid-cols-3 gap-1 rounded-lg p-1'
          : 'inline-grid grid-cols-3 gap-1 rounded-lg p-1'
      }
      style={{ backgroundColor: 'var(--bg-secondary)' }}
    >
      {options.map((opt) => {
        const isActive = filter === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={isActive}
            onClick={() => onChange(opt.id)}
            className={
              isActive
                ? 'rounded-md px-2.5 py-1 text-xs font-semibold shadow-sm transition-colors'
                : 'rounded-md px-2.5 py-1 text-xs font-medium transition-colors hover:text-[var(--text-primary)]'
            }
            style={
              isActive
                ? {
                    backgroundColor: 'var(--bg-primary)',
                    color: 'var(--accent-text)',
                  }
                : { color: 'var(--text-secondary)' }
            }
          >
            {opt.label} ({opt.count})
          </button>
        );
      })}
    </div>
  );
}

function CommentEmptyState({
  hasAnyComments,
  filter,
  resolvedCount,
  onViewResolved,
  className = '',
}: {
  hasAnyComments: boolean;
  filter: CommentFilter;
  resolvedCount: number;
  onViewResolved: () => void;
  className?: string;
}) {
  if (!hasAnyComments) {
    return (
      <p
        className={`text-sm ${className}`.trim()}
        style={{ color: 'var(--text-tertiary)' }}
      >
        No comments yet. Be the first to share your thoughts.
      </p>
    );
  }

  if (filter === 'open' && resolvedCount > 0) {
    return (
      <div
        className={`rounded-lg border p-4 text-center ${className}`.trim()}
        style={{
          borderColor: 'var(--border-weak)',
          backgroundColor: 'var(--bg-secondary)',
        }}
      >
        <p
          className="text-sm font-medium"
          style={{ color: 'var(--text-primary)' }}
        >
          No open comments
        </p>
        <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>
          All {resolvedCount}{' '}
          {resolvedCount === 1 ? 'thread has' : 'threads have'} been resolved.
        </p>
        <button
          type="button"
          onClick={onViewResolved}
          className="mt-3 inline-flex items-center justify-center rounded-md border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-primary)]"
          style={{
            borderColor: 'var(--border-mid)',
            backgroundColor: 'var(--bg-primary)',
            color: 'var(--text-primary)',
          }}
        >
          View resolved ({resolvedCount})
        </button>
      </div>
    );
  }

  return (
    <p
      className={`text-sm ${className}`.trim()}
      style={{ color: 'var(--text-tertiary)' }}
    >
      No resolved comments yet.
    </p>
  );
}

const CommentComposer = memo(function CommentComposer({
  workspaceId,
  pageId,
  docked = false,
}: {
  workspaceId: string;
  pageId: string;
  docked?: boolean;
}) {
  const [newBody, setNewBody] = useState('');

  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const createComment = useMutation(
    trpc.comment.create.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.comment.list.pathFilter());
        queryClient.invalidateQueries(trpc.page.getByPath.pathFilter());
        setNewBody('');
      },
    })
  );

  function submitComment() {
    if (!newBody.trim() || createComment.isPending) return;
    createComment.mutate({
      workspaceId,
      pageId,
      body: newBody.trim(),
    });
  }

  function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    submitComment();
  }

  return (
    <form onSubmit={handleSubmit} className={docked ? 'space-y-2.5' : 'mt-6'}>
      <textarea
        value={newBody}
        onChange={(e) => setNewBody(e.target.value)}
        onKeyDown={(e) =>
          handleCommentTextareaKeyDown(e, {
            value: newBody,
            isPending: createComment.isPending,
            onSubmit: submitComment,
          })
        }
        placeholder="Add a comment..."
        aria-label="Add a comment"
        rows={3}
        className={
          docked
            ? 'block w-full resize-none rounded-lg border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[var(--accent-light)]'
            : 'block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1'
        }
        style={{
          borderColor: 'var(--border-mid)',
          backgroundColor: 'var(--bg-primary)',
          color: 'var(--text-primary)',
        }}
      />
      <div
        className={
          docked
            ? 'flex items-center justify-between gap-2'
            : 'mt-2 flex items-center justify-between gap-2'
        }
      >
        <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          Cmd/Ctrl+Enter to post
        </span>
        <button
          type="submit"
          disabled={createComment.isPending || !newBody.trim()}
          title={!newBody.trim() ? 'Enter a comment to post' : undefined}
          className="rounded-md px-4 py-1.5 text-sm font-medium text-white transition-colors hover:opacity-95 disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)' }}
        >
          {createComment.isPending ? (
            <span className="flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Posting...
            </span>
          ) : (
            'Comment'
          )}
        </button>
      </div>
      {createComment.error && (
        <p className="mt-1 text-xs text-[var(--error-text)]">
          {formatTrpcError(createComment.error)}
        </p>
      )}
    </form>
  );
});

export function CommentSection({
  workspaceId,
  pageId,
  currentUserId = '',
  docked = false,
  onClose,
}: CommentSectionProps) {
  const [filter, setFilter] = useCommentFilter();
  const trpc = useTRPC();
  const {
    data: comments,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery(trpc.comment.list.queryOptions({ workspaceId, pageId }));

  const { childrenByParentId, activeCount } = useMemo(
    () => indexComments(comments ?? EMPTY_COMMENTS),
    [comments]
  );
  const rootComments = childrenByParentId.get(null) ?? EMPTY_COMMENTS;
  const { openCount, resolvedCount, allCount, filteredComments } = useMemo(
    () => filterRootComments(rootComments, filter),
    [rootComments, filter]
  );

  const hasBlockingError = isBlockingCommentError(error, comments);

  if (docked) {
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
              Comments
              {activeCount > 0 && (
                <span
                  className="ml-1.5 font-medium"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  ({activeCount})
                </span>
              )}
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
          <div className="mt-3">
            <CommentFilterBar
              filter={filter}
              onChange={setFilter}
              openCount={openCount}
              resolvedCount={resolvedCount}
              allCount={allCount}
              fullWidth
            />
          </div>
        </div>

        {/* Scrollable comment thread cards */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {isLoading && (
            <div className="flex items-center justify-center py-8">
              <Loader2
                className="h-5 w-5 animate-spin"
                style={{ color: 'var(--text-tertiary)' }}
              />
            </div>
          )}

          {error && (
            <QueryErrorState
              variant="inline"
              error={error}
              resource="comments"
              onRetry={refetch}
              isRetrying={isFetching}
              className={comments !== undefined ? 'mb-4' : undefined}
            />
          )}

          {!isLoading && !hasBlockingError && filteredComments.length > 0 && (
            <div className="space-y-3">
              {filteredComments.map((comment) => (
                <div
                  key={comment.id}
                  className="rounded-xl border p-4"
                  style={{
                    borderColor: 'var(--border-weak)',
                    backgroundColor: 'var(--bg-primary)',
                  }}
                >
                  <CommentThread
                    comment={comment}
                    workspaceId={workspaceId}
                    childrenByParentId={childrenByParentId}
                    currentUserId={currentUserId}
                  />
                </div>
              ))}
            </div>
          )}

          {!isLoading && !hasBlockingError && filteredComments.length === 0 && (
            <CommentEmptyState
              hasAnyComments={rootComments.length > 0}
              filter={filter}
              resolvedCount={resolvedCount}
              onViewResolved={() => setFilter('resolved')}
            />
          )}
        </div>

        {/* Bottom-pinned composer */}
        <div
          className="shrink-0 border-t p-4"
          style={{
            borderColor: 'var(--border-weak)',
            backgroundColor: 'var(--bg-primary)',
          }}
        >
          <CommentComposer workspaceId={workspaceId} pageId={pageId} docked />
        </div>
      </div>
    );
  }

  return (
    <div
      className="border-t pt-6"
      style={{ borderColor: 'var(--border-weak)' }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare
            className="h-4 w-4"
            style={{ color: 'var(--text-secondary)' }}
          />
          <h3
            className="text-sm font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Comments
            {activeCount > 0 && (
              <span
                className="ml-1.5"
                style={{ color: 'var(--text-tertiary)' }}
              >
                ({activeCount})
              </span>
            )}
          </h3>
        </div>
        <CommentFilterBar
          filter={filter}
          onChange={setFilter}
          openCount={openCount}
          resolvedCount={resolvedCount}
          allCount={allCount}
        />
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-8">
          <Loader2
            className="h-5 w-5 animate-spin"
            style={{ color: 'var(--text-tertiary)' }}
          />
        </div>
      )}

      {error && (
        <QueryErrorState
          variant="inline"
          error={error}
          resource="comments"
          onRetry={refetch}
          isRetrying={isFetching}
          className="mt-4"
        />
      )}

      {/* Comment threads */}
      {!isLoading && !hasBlockingError && filteredComments.length > 0 && (
        <div className="mt-4 space-y-5">
          {filteredComments.map((comment) => (
            <CommentThread
              key={comment.id}
              comment={comment}
              workspaceId={workspaceId}
              childrenByParentId={childrenByParentId}
              currentUserId={currentUserId}
            />
          ))}
        </div>
      )}

      {!isLoading && !hasBlockingError && filteredComments.length === 0 && (
        <CommentEmptyState
          hasAnyComments={rootComments.length > 0}
          filter={filter}
          resolvedCount={resolvedCount}
          onViewResolved={() => setFilter('resolved')}
          className="mt-4"
        />
      )}

      {/* New comment form */}
      <CommentComposer workspaceId={workspaceId} pageId={pageId} />
    </div>
  );
}
