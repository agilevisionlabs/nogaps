'use client';

import { memo, useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTRPC } from '@/lib/trpc';
import { formatTrpcError } from '@/lib/format-error';
import { cn } from '@/lib/cn';
import { toast } from '@/lib/toast-store';
import { FormField } from '@/components/ui/form-field';
import { handleCommentTextareaKeyDown } from './comment-keyboard';
import {
  Trash2,
  CheckCircle2,
  RotateCcw,
  ThumbsUp,
  Reply,
  Pencil,
  Loader2,
} from 'lucide-react';

export interface CommentReaction {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface CommentItem {
  id: string;
  pageId: string;
  parentId: string | null;
  authorId: string;
  authorName: string | null;
  authorAvatar: string | null;
  blockId: string | null;
  body: string;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  deletedAt?: Date | null;
  createdAt: Date | null;
  reactions?: CommentReaction[];
}

interface CommentThreadProps {
  comment: CommentItem;
  workspaceId: string;
  childrenByParentId: Map<string | null, CommentItem[]>;
  currentUserId: string;
}

const EMPTY_COMMENTS: CommentItem[] = [];
const THUMBS_UP_EMOJI = '\uD83D\uDC4D';

function formatTimestamp(date: Date | null): string {
  if (!date) return '';
  const d = new Date(date);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);

  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  return d.toLocaleDateString();
}

function AuthorAvatar({
  name,
  avatarUrl,
}: {
  name: string | null;
  avatarUrl: string | null;
}) {
  if (avatarUrl) {
    return (
      <img
        src={avatarUrl}
        alt={name ?? 'User'}
        className="h-7 w-7 rounded-full object-cover"
      />
    );
  }

  return (
    <div
      className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium"
      style={{
        backgroundColor: 'var(--bg-secondary)',
        color: 'var(--text-secondary)',
      }}
    >
      {(name ?? 'U')[0]?.toUpperCase()}
    </div>
  );
}

export const CommentThread = memo(function CommentThread({
  comment,
  workspaceId,
  childrenByParentId,
  currentUserId,
}: CommentThreadProps) {
  const [showReplyForm, setShowReplyForm] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const replyFormId = useId();
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const replyTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editBody, setEditBody] = useState(comment.body);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [pendingReactionEmoji, setPendingReactionEmoji] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (isEditing) {
      editTextareaRef.current?.focus();
    }
  }, [isEditing]);

  useEffect(() => {
    if (showReplyForm) {
      replyTextareaRef.current?.focus();
    }
  }, [showReplyForm]);

  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const isDeleted = Boolean(comment.deletedAt);
  const isResolved = !isDeleted && Boolean(comment.resolvedAt);
  const isOwn = comment.authorId === currentUserId;
  const isRoot = !comment.parentId;
  const children = childrenByParentId.get(comment.id) ?? EMPTY_COMMENTS;

  const invalidateCommentsAndPage = () => {
    queryClient.invalidateQueries(trpc.comment.list.pathFilter());
    queryClient.invalidateQueries(trpc.page.getByPath.pathFilter());
  };

  const createComment = useMutation(
    trpc.comment.create.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        invalidateCommentsAndPage();
        setReplyBody('');
        setShowReplyForm(false);
      },
    })
  );

  const updateComment = useMutation(
    trpc.comment.update.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.comment.list.pathFilter());
        setIsEditing(false);
      },
    })
  );

  const resolveComment = useMutation(
    trpc.comment.resolve.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.comment.list.pathFilter());
      },
      onError: (error, variables) => {
        toast.error({
          title: 'Could not resolve comment',
          description: formatTrpcError(
            error,
            'The comment thread could not be resolved. Please try again.'
          ),
          action: {
            label: 'Retry',
            onClick: () => resolveComment.mutate(variables),
          },
        });
      },
    })
  );

  const reopenComment = useMutation(
    trpc.comment.reopen.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.comment.list.pathFilter());
      },
      onError: (error, variables) => {
        toast.error({
          title: 'Could not reopen comment',
          description: formatTrpcError(
            error,
            'The comment thread could not be reopened. Please try again.'
          ),
          action: {
            label: 'Retry',
            onClick: () => reopenComment.mutate(variables),
          },
        });
      },
    })
  );

  const deleteComment = useMutation(
    trpc.comment.delete.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onSuccess: () => {
        setConfirmingDelete(false);
        invalidateCommentsAndPage();
      },
      onError: (error, variables) => {
        toast.error({
          title: 'Could not delete comment',
          description: formatTrpcError(
            error,
            'The comment could not be deleted. Please try again.'
          ),
          action: {
            label: 'Retry',
            onClick: () => deleteComment.mutate(variables),
          },
        });
      },
    })
  );

  const addReaction = useMutation(
    trpc.comment.addReaction.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onMutate: (variables) => {
        setPendingReactionEmoji(variables.emoji);
      },
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.comment.list.pathFilter());
      },
      onError: (error, variables) => {
        toast.error({
          title: 'Could not add reaction',
          description: formatTrpcError(
            error,
            'Your reaction could not be saved. Please try again.'
          ),
          action: {
            label: 'Retry',
            onClick: () => addReaction.mutate(variables),
          },
        });
      },
      onSettled: (_data, _error, variables) => {
        setPendingReactionEmoji((current) =>
          current === variables.emoji ? null : current
        );
      },
    })
  );

  const removeReaction = useMutation(
    trpc.comment.removeReaction.mutationOptions({
      meta: { suppressGlobalErrorToast: true },
      onMutate: (variables) => {
        setPendingReactionEmoji(variables.emoji);
      },
      onSuccess: () => {
        queryClient.invalidateQueries(trpc.comment.list.pathFilter());
      },
      onError: (error, variables) => {
        toast.error({
          title: 'Could not remove reaction',
          description: formatTrpcError(
            error,
            'Your reaction could not be removed. Please try again.'
          ),
          action: {
            label: 'Retry',
            onClick: () => removeReaction.mutate(variables),
          },
        });
      },
      onSettled: (_data, _error, variables) => {
        setPendingReactionEmoji((current) =>
          current === variables.emoji ? null : current
        );
      },
    })
  );

  function submitReply() {
    if (!replyBody.trim() || isDeleted || createComment.isPending) return;
    createComment.mutate({
      workspaceId,
      pageId: comment.pageId,
      parentId: comment.id,
      body: replyBody.trim(),
    });
  }

  function cancelReply() {
    setShowReplyForm(false);
    setReplyBody('');
    createComment.reset();
  }

  function handleReply(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    submitReply();
  }

  function submitEdit() {
    if (!editBody.trim() || isDeleted || updateComment.isPending) return;
    updateComment.mutate({
      workspaceId,
      commentId: comment.id,
      body: editBody.trim(),
    });
  }

  function cancelEdit() {
    setIsEditing(false);
    setEditBody(comment.body);
    updateComment.reset();
  }

  function handleEditSubmit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    submitEdit();
  }

  function handleToggleReaction(emoji: string, reactedByMe: boolean) {
    if (isDeleted) return;
    if (reactedByMe) {
      removeReaction.mutate({ workspaceId, commentId: comment.id, emoji });
    } else {
      addReaction.mutate({ workspaceId, commentId: comment.id, emoji });
    }
  }

  const reactions = comment.reactions ?? [];
  const thumbsReaction = reactions.find((r) => r.emoji === THUMBS_UP_EMOJI);
  const otherReactions = reactions.filter((r) => r.emoji !== THUMBS_UP_EMOJI);
  const isThumbsPending = pendingReactionEmoji === THUMBS_UP_EMOJI;

  return (
    <div className={cn('group', isResolved && 'opacity-70')}>
      {/* Comment body */}
      <div className="flex gap-2.5">
        <AuthorAvatar
          name={isDeleted ? '?' : comment.authorName}
          avatarUrl={isDeleted ? null : comment.authorAvatar}
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="text-sm font-medium"
              style={{
                color: isDeleted
                  ? 'var(--text-tertiary)'
                  : 'var(--text-primary)',
              }}
            >
              {isDeleted
                ? 'Deleted user'
                : (comment.authorName ?? 'Unknown user')}
            </span>
            <span className="text-xs" style={{ color: 'var(--text-tertiary)' }}>
              {formatTimestamp(comment.createdAt)}
            </span>
            {isResolved && (
              <span
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--teal-bg)',
                  color: 'var(--teal-text)',
                }}
              >
                <CheckCircle2 className="h-3 w-3" />
                Resolved
              </span>
            )}
          </div>

          {isDeleted ? (
            <p
              className="mt-0.5 text-sm italic"
              style={{ color: 'var(--text-tertiary)' }}
            >
              [Deleted comment]
            </p>
          ) : isEditing ? (
            <form onSubmit={handleEditSubmit} className="mt-1.5">
              <FormField
                label="Edit comment"
                layout="compact"
                error={
                  updateComment.error
                    ? formatTrpcError(updateComment.error)
                    : undefined
                }
              >
                {(controlProps) => (
                  <textarea
                    {...controlProps}
                    ref={editTextareaRef}
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    onKeyDown={(e) =>
                      handleCommentTextareaKeyDown(e, {
                        value: editBody,
                        isPending: updateComment.isPending,
                        onSubmit: submitEdit,
                        onCancel: cancelEdit,
                      })
                    }
                    rows={2}
                    className="block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1"
                    style={{
                      borderColor: 'var(--border-mid)',
                      backgroundColor: 'var(--bg-primary)',
                      color: 'var(--text-primary)',
                    }}
                  />
                )}
              </FormField>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="submit"
                  disabled={updateComment.isPending || !editBody.trim()}
                  className="rounded-md px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  {updateComment.isPending ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  onClick={cancelEdit}
                  className="rounded-md px-3 py-1 text-xs"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <p
              className={cn(
                'mt-0.5 whitespace-pre-wrap text-sm',
                isResolved && 'line-through'
              )}
              style={{ color: 'var(--text-secondary)' }}
            >
              {comment.body}
            </p>
          )}

          {/* Action buttons (hidden for tombstoned comments) */}
          {!isDeleted && (
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  handleToggleReaction(
                    THUMBS_UP_EMOJI,
                    Boolean(thumbsReaction?.reactedByMe)
                  )
                }
                disabled={isThumbsPending}
                aria-label={
                  thumbsReaction?.reactedByMe
                    ? 'Remove like reaction'
                    : 'Like comment'
                }
                aria-pressed={Boolean(thumbsReaction?.reactedByMe)}
                className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs transition-colors disabled:opacity-50"
                style={{
                  backgroundColor: thumbsReaction?.reactedByMe
                    ? 'var(--accent-light)'
                    : 'transparent',
                  color: thumbsReaction?.reactedByMe
                    ? 'var(--accent-text)'
                    : 'var(--text-tertiary)',
                }}
              >
                {isThumbsPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <ThumbsUp className="h-3 w-3" />
                )}
                {(thumbsReaction?.count ?? 0) > 0 && (
                  <span>{thumbsReaction?.count}</span>
                )}
              </button>

              {otherReactions.map((r) => {
                const isEmojiPending = pendingReactionEmoji === r.emoji;
                return (
                  <button
                    key={r.emoji}
                    type="button"
                    onClick={() => handleToggleReaction(r.emoji, r.reactedByMe)}
                    disabled={isEmojiPending}
                    aria-label={`Reaction ${r.emoji} (${r.count})`}
                    aria-pressed={r.reactedByMe}
                    className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs disabled:opacity-50"
                    style={{
                      backgroundColor: r.reactedByMe
                        ? 'var(--accent-light)'
                        : 'var(--bg-secondary)',
                      color: r.reactedByMe
                        ? 'var(--accent-text)'
                        : 'var(--text-secondary)',
                    }}
                  >
                    {isEmojiPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <span>{r.emoji}</span>
                    )}
                    <span>{r.count}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setShowReplyForm(!showReplyForm)}
                aria-label="Reply to comment"
                aria-expanded={showReplyForm}
                aria-controls={replyFormId}
                className="flex items-center gap-1 text-xs hover:text-[var(--text-secondary)]"
                style={{ color: 'var(--text-tertiary)' }}
              >
                <Reply className="h-3 w-3" />
                <span>Reply</span>
              </button>

              {isOwn && !isEditing && (
                <button
                  type="button"
                  onClick={() => {
                    setEditBody(comment.body);
                    setIsEditing(true);
                  }}
                  aria-label="Edit comment"
                  className="flex items-center gap-1 text-xs hover:text-[var(--text-secondary)]"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  <Pencil className="h-3 w-3" />
                  <span>Edit</span>
                </button>
              )}

              {isRoot && !isResolved && (
                <button
                  type="button"
                  onClick={() =>
                    resolveComment.mutate({
                      workspaceId,
                      commentId: comment.id,
                    })
                  }
                  disabled={resolveComment.isPending}
                  aria-label="Resolve comment thread"
                  className="flex items-center gap-1 text-xs hover:text-[var(--teal-text)] disabled:opacity-50"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  {resolveComment.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  <span>Resolve</span>
                </button>
              )}

              {isRoot && isResolved && (
                <button
                  type="button"
                  onClick={() =>
                    reopenComment.mutate({ workspaceId, commentId: comment.id })
                  }
                  disabled={reopenComment.isPending}
                  aria-label="Reopen comment thread"
                  className="flex items-center gap-1 text-xs hover:text-[var(--text-primary)] disabled:opacity-50"
                  style={{ color: 'var(--text-tertiary)' }}
                >
                  {reopenComment.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RotateCcw className="h-3 w-3" />
                  )}
                  <span>Reopen</span>
                </button>
              )}

              {isOwn &&
                (confirmingDelete ? (
                  <span className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        deleteComment.mutate({
                          workspaceId,
                          commentId: comment.id,
                        })
                      }
                      disabled={deleteComment.isPending}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-[var(--danger-text)] hover:bg-[var(--danger-bg-subtle)] disabled:opacity-50"
                    >
                      {deleteComment.isPending && (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      )}
                      {deleteComment.isPending
                        ? 'Deleting...'
                        : 'Confirm delete'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      disabled={deleteComment.isPending}
                      className="text-xs"
                      style={{ color: 'var(--text-tertiary)' }}
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(true)}
                    disabled={deleteComment.isPending}
                    aria-label="Delete comment"
                    className="flex items-center gap-1 text-xs hover:text-[var(--danger-text)]"
                    style={{ color: 'var(--text-tertiary)' }}
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Delete</span>
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Reply form */}
      {showReplyForm && !isDeleted && (
        <form id={replyFormId} onSubmit={handleReply} className="ml-5 mt-3">
          <FormField
            label="Reply"
            layout="compact"
            error={
              createComment.error
                ? formatTrpcError(createComment.error)
                : undefined
            }
          >
            {(controlProps) => (
              <textarea
                {...controlProps}
                ref={replyTextareaRef}
                value={replyBody}
                onChange={(e) => setReplyBody(e.target.value)}
                onKeyDown={(e) =>
                  handleCommentTextareaKeyDown(e, {
                    value: replyBody,
                    isPending: createComment.isPending,
                    onSubmit: submitReply,
                    onCancel: cancelReply,
                  })
                }
                placeholder="Write a reply..."
                rows={2}
                className="block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-1"
                style={{
                  borderColor: 'var(--border-mid)',
                  backgroundColor: 'var(--bg-primary)',
                  color: 'var(--text-primary)',
                }}
              />
            )}
          </FormField>
          <div className="mt-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={createComment.isPending || !replyBody.trim()}
              className="rounded-md px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {createComment.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                'Reply'
              )}
            </button>
            <button
              type="button"
              onClick={cancelReply}
              className="rounded-md px-3 py-1 text-xs"
              style={{ color: 'var(--text-tertiary)' }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Child comments (replies) */}
      {children.length > 0 && (
        <div
          className="ml-4 mt-3 space-y-3 border-l-2 pl-3"
          style={{ borderColor: 'var(--border-weak)' }}
        >
          {children.map((child) => (
            <CommentThread
              key={child.id}
              comment={child}
              workspaceId={workspaceId}
              childrenByParentId={childrenByParentId}
              currentUserId={currentUserId}
            />
          ))}
        </div>
      )}
    </div>
  );
});
