import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, workspaceProcedure } from '../trpc';
import { withWorkspace } from '@nogaps/db';
import { hasMinRole } from '@nogaps/permissions';
import type { WorkspaceRole, WebhookEventType } from '@nogaps/shared';
import {
  createWebhookEndpoint,
  listWebhookEndpoints,
  updateWebhookEndpoint,
  deleteWebhookEndpoint,
  rotateWebhookSecret,
  listWebhookDeliveries,
  testWebhookEndpoint,
} from '../webhooks';

export const webhooksRouter = router({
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
        listWebhookEndpoints(db, ctx.workspace.id)
      );
    }),

  create: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        url: z.string().url(),
        events: z.array(z.string()).min(1),
        description: z.string().max(200).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      try {
        return await withWorkspace(ctx.workspace.id, (db) =>
          createWebhookEndpoint(db, {
            workspaceId: ctx.workspace.id,
            url: input.url,
            events: input.events as WebhookEventType[],
            description: input.description,
          })
        );
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            err instanceof Error
              ? err.message
              : 'Failed to create webhook endpoint',
        });
      }
    }),

  update: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        endpointId: z.string().uuid(),
        url: z.string().url().optional(),
        events: z.array(z.string()).min(1).optional(),
        description: z.string().max(200).optional(),
        enabled: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      const { endpointId, workspaceId: _workspaceId, ...updates } = input;
      let updated: boolean;
      try {
        updated = await withWorkspace(ctx.workspace.id, (db) =>
          updateWebhookEndpoint(db, ctx.workspace.id, endpointId, {
            url: updates.url,
            events: updates.events as WebhookEventType[] | undefined,
            description: updates.description,
            enabled: updates.enabled,
          })
        );
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message:
            err instanceof Error
              ? err.message
              : 'Failed to update webhook endpoint',
        });
      }
      if (!updated) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Webhook endpoint not found',
        });
      }
      return { success: true };
    }),

  delete: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        endpointId: z.string().uuid(),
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
        deleteWebhookEndpoint(db, ctx.workspace.id, input.endpointId)
      );
      if (!deleted) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Webhook endpoint not found',
        });
      }
      return { success: true };
    }),

  rotateSecret: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        endpointId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      const newSecret = await withWorkspace(ctx.workspace.id, (db) =>
        rotateWebhookSecret(db, ctx.workspace.id, input.endpointId)
      );
      if (!newSecret) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Webhook endpoint not found',
        });
      }
      return { signing_secret: newSecret };
    }),

  listDeliveries: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        endpointId: z.string().uuid(),
        limit: z.number().int().min(1).max(100).default(20),
      })
    )
    .query(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      const deliveries = await withWorkspace(ctx.workspace.id, (db) =>
        listWebhookDeliveries(
          db,
          ctx.workspace.id,
          input.endpointId,
          input.limit
        )
      );
      if (!deliveries) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Webhook endpoint not found',
        });
      }
      return deliveries;
    }),

  test: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        endpointId: z.string().uuid(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (!hasMinRole(ctx.membership.role as WorkspaceRole, 'admin')) {
        throw new TRPCError({
          code: 'FORBIDDEN',
          message: 'Admin role required',
        });
      }

      try {
        return await testWebhookEndpoint(input.endpointId, ctx.workspace.id);
      } catch (err) {
        if (err instanceof TRPCError) throw err;
        if (
          err instanceof Error &&
          err.message === 'Webhook endpoint not found'
        ) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'Webhook endpoint not found',
          });
        }
        throw err;
      }
    }),
});
