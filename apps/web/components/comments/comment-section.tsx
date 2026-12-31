'use client';

import { useState } from 'react';
import { trpc } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { CommentThread } from './comment-thread';
import { MessageSquare, Loader2 } from 'lucide-react';

interface CommentSectionProps {
  workspaceId: string;
  pageId: string;
  currentUserId?: string;
}

export function CommentSection({
  workspaceId,
  pageId,
  currentUserId = '',
}: CommentSectionProps) {
  const [newBody, setNewBody] = useState('');

  const utils = trpc.useUtils();

  const {
    data: comments,
    isLoading,
    error,
  } = trpc.comment.list.useQuery({ workspaceId, pageId });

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

  const allComments = comments ?? [];
  const rootComments = allComments.filter((c) => !c.parentId);
  const activeCount = allComments.filter((c) => !c.deletedAt).length;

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
              allComments={allComments}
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
      <form onSubmit={handleSubmit} className="mt-6">
        <textarea
          value={newBody}
          onChange={(e) => setNewBody(e.target.value)}
          placeholder="Add a comment..."
          aria-label="Add a comment"
          rows={3}
          className="block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1"
          style={{
            borderColor: 'var(--border-mid)',
            backgroundColor: 'var(--bg-primary)',
            color: 'var(--text-primary)',
          }}
        />
        <div className="mt-2 flex justify-end">
          <button
            type="submit"
            disabled={createComment.isPending || !newBody.trim()}
            title={!newBody.trim() ? 'Enter a comment to post' : undefined}
            className="rounded-md px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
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
    </div>
  );
}
