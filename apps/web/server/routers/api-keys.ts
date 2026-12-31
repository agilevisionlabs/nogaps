import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, workspaceProcedure } from '../trpc';
import { withWorkspace } from '@nogaps/db';
import { hasMinRole } from '@nogaps/permissions';
import type { WorkspaceRole } from '@nogaps/shared';
import {
  createApiKey,
  deleteApiKey,
  listApiKeys,
  revokeApiKey,
} from '../api-keys';

export const apiKeysRouter = router({
  list: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      return withWorkspace(ctx.workspace.id, (db) =>
        listApiKeys(db, ctx.workspace.id)
      );
    }),

  create: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        name: z.string().min(1).max(100),
        expiresAt: z.string().datetime().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      return withWorkspace(ctx.workspace.id, (db) =>
        createApiKey(db, {
          workspaceId: ctx.workspace.id,
          userId: ctx.user!.id!,
          name: input.name,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        })
      );
    }),

  revoke: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        keyId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      const revoked = await withWorkspace(ctx.workspace.id, (db) =>
        revokeApiKey(db, ctx.workspace.id, input.keyId)
      );
      if (!revoked) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'API key not found',
        });
      }
      return { success: true };
    }),

  delete: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        keyId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      const deleted = await withWorkspace(ctx.workspace.id, (db) =>
        deleteApiKey(db, ctx.workspace.id, input.keyId)
      );
      if (!deleted) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'API key not found',
        });
      }
      return { success: true };
    }),
});
