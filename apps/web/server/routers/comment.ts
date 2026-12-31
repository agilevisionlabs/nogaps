import { z } from 'zod';
import { eq, and, inArray } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';

import { router, workspaceProcedure } from '../trpc';
import { withWorkspace } from '@nogaps/db';
import { comments, commentReactions } from '@nogaps/db';
import { users } from '@nogaps/db';
import { createCommentSchema } from '@nogaps/shared';
import type { WorkspaceRole } from '@nogaps/shared';
import { requirePageAccessById } from '../access';
import { createEventEmitter } from '../webhooks/trpc-helper';

export interface CommentReactionSummary {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

// ─── Router ─────────────────────────────────────────────────────────────────

export const commentRouter = router({
  list: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), pageId: z.string().uuid() })
    )
    .query(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const currentUserId = ctx.user?.id ?? '';
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'view_page',
      });

      return withWorkspace(ctx.workspace.id, async (db) => {
        const rows = await db
          .select({
            id: comments.id,
            pageId: comments.pageId,
            parentId: comments.parentId,
            authorId: comments.authorId,
            authorName: users.name,
            authorAvatar: users.avatarUrl,
            blockId: comments.blockId,
            body: comments.body,
            resolvedAt: comments.resolvedAt,
            resolvedBy: comments.resolvedBy,
            deletedAt: comments.deletedAt,
            createdAt: comments.createdAt,
          })
          .from(comments)
          .innerJoin(users, eq(comments.authorId, users.id))
          .where(
            and(
              eq(comments.pageId, input.pageId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          )
          .orderBy(comments.createdAt);

        if (rows.length === 0) {
          return rows.map((r) => ({
            ...r,
            reactions: [] as CommentReactionSummary[],
          }));
        }

        const commentIds = rows.map((r) => r.id);
        const reactionRows = await db
          .select({
            commentId: commentReactions.commentId,
            userId: commentReactions.userId,
            emoji: commentReactions.emoji,
          })
          .from(commentReactions)
          .where(inArray(commentReactions.commentId, commentIds));

        const reactionsByComment = new Map<
          string,
          Map<string, { count: number; reactedByMe: boolean }>
        >();

        for (const r of reactionRows) {
          let byEmoji = reactionsByComment.get(r.commentId);
          if (!byEmoji) {
            byEmoji = new Map();
            reactionsByComment.set(r.commentId, byEmoji);
          }
          const entry = byEmoji.get(r.emoji) ?? {
            count: 0,
            reactedByMe: false,
          };
          entry.count += 1;
          if (r.userId === currentUserId) {
            entry.reactedByMe = true;
          }
          byEmoji.set(r.emoji, entry);
        }

        return rows.map((row) => {
          const byEmoji = reactionsByComment.get(row.id);
          const reactions: CommentReactionSummary[] = byEmoji
            ? [...byEmoji.entries()].map(([emoji, stats]) => ({
                emoji,
                count: stats.count,
                reactedByMe: stats.reactedByMe,
              }))
            : [];
          return {
            ...row,
            reactions,
          };
        });
      });
    }),

  create: workspaceProcedure
    .input(createCommentSchema.extend({ workspaceId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      await requirePageAccessById({
        workspaceId: ctx.workspace.id,
        userId: ctx.user!.id!,
        userRole,
        pageId: input.pageId,
        action: 'comment',
      });

      return withWorkspace(ctx.workspace.id, async (db) => {
        if (input.parentId) {
          const [parent] = await db
            .select({
              id: comments.id,
              pageId: comments.pageId,
              deletedAt: comments.deletedAt,
            })
            .from(comments)
            .where(
              and(
                eq(comments.id, input.parentId),
                eq(comments.workspaceId, ctx.workspace.id)
              )
            );

          if (!parent) {
            throw new TRPCError({
              code: 'NOT_FOUND',
              message: 'Parent comment not found',
            });
          }

          if (parent.deletedAt !== null) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Cannot reply to a deleted comment',
            });
          }

          if (parent.pageId !== input.pageId) {
            throw new TRPCError({
              code: 'BAD_REQUEST',
              message: 'Replies must belong to the same page',
            });
          }
        }

        const createdRows = await db
          .insert(comments)
          .values({
            workspaceId: ctx.workspace.id,
            pageId: input.pageId,
            parentId: input.parentId ?? null,
            authorId: userId,
            blockId: input.blockId ?? null,
            body: input.body,
          })
          .returning();
        if (!Array.isArray(createdRows)) {
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Failed to create comment',
          });
        }
        const created = createdRows[0];
        const commentEmitter = createEventEmitter(ctx.workspace.id);
        commentEmitter.emit({
          type: 'comment.created',
          data: { id: created.id, pageId: input.pageId },
        });
        commentEmitter.flush();
        return created;
      });
    }),

  update: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        commentId: z.string().uuid(),
        body: z.string().min(1).max(10000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      return withWorkspace(ctx.workspace.id, async (db) => {
        const [existing] = await db
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          );

        if (!existing) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Comment not found',
          });
        }

        if (existing.deletedAt !== null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot edit a deleted comment',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: existing.pageId,
          action: 'comment',
        });

        if (existing.authorId !== userId) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the comment author can update this comment',
          });
        }

        const [updated] = await db
          .update(comments)
          .set({ body: input.body })
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          )
          .returning();
        return updated;
      });
    }),

  delete: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), commentId: z.string().uuid() })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      return withWorkspace(ctx.workspace.id, async (db) => {
        const [existing] = await db
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          );

        if (!existing) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Comment not found',
          });
        }

        if (existing.deletedAt !== null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Comment has already been deleted',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: existing.pageId,
          action: 'comment',
        });

        // Author or admin/owner can delete
        const isAuthor = existing.authorId === userId;
        const isAdmin =
          ctx.membership.role === 'admin' || ctx.membership.role === 'owner';

        if (!isAuthor && !isAdmin) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message:
              'Only the comment author or an admin can delete this comment',
          });
        }

        const [reply] = await db
          .select({ id: comments.id })
          .from(comments)
          .where(
            and(
              eq(comments.workspaceId, ctx.workspace.id),
              eq(comments.parentId, input.commentId)
            )
          )
          .limit(1);

        if (reply) {
          await db
            .update(comments)
            .set({
              deletedAt: new Date(),
              body: '[Deleted comment]',
            })
            .where(
              and(
                eq(comments.id, input.commentId),
                eq(comments.workspaceId, ctx.workspace.id)
              )
            );
        } else {
          await db
            .delete(comments)
            .where(
              and(
                eq(comments.id, input.commentId),
                eq(comments.workspaceId, ctx.workspace.id)
              )
            );
        }

        const delEmitter = createEventEmitter(ctx.workspace.id);
        delEmitter.emit({
          type: 'comment.deleted',
          data: { id: input.commentId, pageId: existing.pageId },
        });
        delEmitter.flush();

        return { success: true };
      });
    }),

  resolve: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), commentId: z.string().uuid() })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      return withWorkspace(ctx.workspace.id, async (db) => {
        const [existing] = await db
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          );

        if (!existing) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Comment not found',
          });
        }

        if (existing.deletedAt !== null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot resolve a deleted comment',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: existing.pageId,
          action: 'comment',
        });

        // Only the comment author, or an admin/owner can resolve
        const isAuthor = existing.authorId === userId;
        const isAdmin =
          ctx.membership.role === 'admin' || ctx.membership.role === 'owner';

        if (!isAuthor && !isAdmin) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the comment author or an admin can resolve comments',
          });
        }

        const [updated] = await db
          .update(comments)
          .set({
            resolvedAt: new Date(),
            resolvedBy: userId,
          })
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          )
          .returning();

        const resolveEmitter = createEventEmitter(ctx.workspace.id);
        resolveEmitter.emit({
          type: 'comment.resolved',
          data: { id: input.commentId, pageId: existing.pageId },
        });
        resolveEmitter.flush();

        return updated;
      });
    }),

  reopen: workspaceProcedure
    .input(
      z.object({ workspaceId: z.string().uuid(), commentId: z.string().uuid() })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      return withWorkspace(ctx.workspace.id, async (db) => {
        const [existing] = await db
          .select()
          .from(comments)
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          );

        if (!existing) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Comment not found',
          });
        }

        if (existing.deletedAt !== null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot reopen a deleted comment',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: existing.pageId,
          action: 'comment',
        });

        const isAuthor = existing.authorId === userId;
        const isAdmin =
          ctx.membership.role === 'admin' || ctx.membership.role === 'owner';

        if (!isAuthor && !isAdmin) {
          throw new TRPCError({
            code: 'FORBIDDEN',
            message: 'Only the comment author or an admin can reopen comments',
          });
        }

        const [updated] = await db
          .update(comments)
          .set({
            resolvedAt: null,
            resolvedBy: null,
          })
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          )
          .returning();

        return updated;
      });
    }),

  addReaction: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        commentId: z.string().uuid(),
        emoji: z.string().min(1).max(32),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      return withWorkspace(ctx.workspace.id, async (db) => {
        const [comment] = await db
          .select({
            id: comments.id,
            pageId: comments.pageId,
            deletedAt: comments.deletedAt,
          })
          .from(comments)
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          );

        if (!comment) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Comment not found',
          });
        }

        if (comment.deletedAt !== null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot react to a deleted comment',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: comment.pageId,
          action: 'comment',
        });

        const reactionRows = await db
          .insert(commentReactions)
          .values({
            commentId: input.commentId,
            userId,
            emoji: input.emoji,
          })
          .onConflictDoNothing()
          .returning();
        if (!Array.isArray(reactionRows)) {
          throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Failed to add reaction',
          });
        }
        return (
          reactionRows[0] ?? {
            commentId: input.commentId,
            userId,
            emoji: input.emoji,
          }
        );
      });
    }),

  removeReaction: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        commentId: z.string().uuid(),
        emoji: z.string().min(1).max(32),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const userRole = ctx.membership.role as WorkspaceRole;
      const userId = ctx.user?.id;
      if (!userId) {
        throw new TRPCError({
          code: 'UNAUTHORIZED',
          message: 'You must be logged in to perform this action',
        });
      }
      return withWorkspace(ctx.workspace.id, async (db) => {
        const [comment] = await db
          .select({
            id: comments.id,
            pageId: comments.pageId,
            deletedAt: comments.deletedAt,
          })
          .from(comments)
          .where(
            and(
              eq(comments.id, input.commentId),
              eq(comments.workspaceId, ctx.workspace.id)
            )
          );

        if (!comment) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Comment not found',
          });
        }

        if (comment.deletedAt !== null) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Cannot react to a deleted comment',
          });
        }

        await requirePageAccessById({
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          userRole,
          pageId: comment.pageId,
          action: 'comment',
        });

        await db
          .delete(commentReactions)
          .where(
            and(
              eq(commentReactions.commentId, input.commentId),
              eq(commentReactions.userId, userId),
              eq(commentReactions.emoji, input.emoji)
            )
          );
        return { success: true };
      });
    }),
});
