'use client';

import { memo, useMemo, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { CommentThread, type CommentItem } from './comment-thread';
import { MessageSquare, Loader2, X } from 'lucide-react';

interface CommentSectionProps {
  workspaceId: string;
  pageId: string;
  currentUserId?: string;
  docked?: boolean;
  onClose?: () => void;
}

export interface CommentTreeIndex {
  childrenByParentId: Map<string | null, CommentItem[]>;
  activeCount: number;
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

  const utils = trpc.useUtils();

  const createComment = trpc.comment.create.useMutation({
    meta: { suppressGlobalErrorToast: true },
    onSuccess: () => {
      utils.comment.list.invalidate();
      utils.page.getByPath.invalidate();
      setNewBody('');
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!newBody.trim()) return;
    createComment.mutate({
      workspaceId,
      pageId,
      body: newBody.trim(),
    });
  }

  return (
    <form onSubmit={handleSubmit} className={docked ? 'space-y-2.5' : 'mt-6'}>
      <textarea
        value={newBody}
        onChange={(e) => setNewBody(e.target.value)}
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
      <div className={docked ? 'flex justify-end' : 'mt-2 flex justify-end'}>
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
  const {
    data: comments,
    isLoading,
    error,
  } = trpc.comment.list.useQuery({ workspaceId, pageId });

  const { childrenByParentId, activeCount } = useMemo(
    () => indexComments(comments ?? EMPTY_COMMENTS),
    [comments]
  );
  const rootComments = childrenByParentId.get(null) ?? EMPTY_COMMENTS;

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
          <p className="mt-1 text-xs" style={{ color: 'var(--text-tertiary)' }}>
            Viewer (read &amp; comment) and Editor access can comment
          </p>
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
            <p className="text-sm text-[var(--error-text)]">
              {formatTrpcError(error)}
            </p>
          )}

          {!isLoading && rootComments.length > 0 && (
            <div className="space-y-3">
              {rootComments.map((comment) => (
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

          {!isLoading && rootComments.length === 0 && (
            <p className="text-sm" style={{ color: 'var(--text-tertiary)' }}>
              No comments yet. Be the first to share your thoughts.
            </p>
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
        <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
          Viewer (read &amp; comment) and Editor access can comment
        </span>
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
        <p className="mt-4 text-sm text-[var(--error-text)]">
          {formatTrpcError(error)}
        </p>
      )}

      {/* Comment threads */}
      {!isLoading && rootComments.length > 0 && (
        <div className="mt-4 space-y-5">
          {rootComments.map((comment) => (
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

      {!isLoading && rootComments.length === 0 && (
        <p className="mt-4 text-sm" style={{ color: 'var(--text-tertiary)' }}>
          No comments yet. Be the first to share your thoughts.
        </p>
      )}

      {/* New comment form */}
      <CommentComposer workspaceId={workspaceId} pageId={pageId} />
    </div>
  );
}
