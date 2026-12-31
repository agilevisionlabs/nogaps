import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { and, desc, eq, sql } from 'drizzle-orm';

import { router, workspaceProcedure } from '../trpc';
import { adminDb, githubIntegrations, githubSyncRuns } from '@nogaps/db';
import { hasMinRole } from '@nogaps/permissions';
import type { WorkspaceRole } from '@nogaps/shared';

import {
  validateToken,
  getRepo,
  parseRepoUrl,
  isValidGitBranchName,
  GithubApiError,
} from '../github-sync/client';
import { encryptSecret } from '../lib/secret-box';
import { enforceRateLimit } from '../rate-limit';
import { enqueueGithubSync } from '../github-sync/emit';
import { registerSchedule, unregisterSchedule } from '../github-sync/schedule';

const CADENCE_VALUES = ['hourly', 'daily'] as const;

function requireAdmin(role: string): void {
  if (!hasMinRole(role as WorkspaceRole, 'admin')) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Admin role required',
    });
  }
}

function sanitize(row: typeof githubIntegrations.$inferSelect | undefined) {
  if (!row) return null;
  return {
    id: row.id,
    repoOwner: row.repoOwner,
    repoName: row.repoName,
    repoUrl: row.repoUrl,
    branch: row.branch,
    tokenLastFour: row.tokenLastFour,
    tokenScopes: row.tokenScopes ?? null,
    enabled: row.enabled,
    cadence: row.cadence,
    lastSyncedAt: row.lastSyncedAt,
    lastSyncStatus: row.lastSyncStatus,
    lastSyncError: row.lastSyncError,
    lastPushedSha: row.lastPushedSha,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapGithubError(err: unknown): TRPCError {
  if (err instanceof GithubApiError) {
    if (err.status === 401)
      return new TRPCError({
        code: 'UNAUTHORIZED',
        message:
          'GitHub rejected the token. Check that it is valid and not expired.',
      });
    if (err.status === 403)
      return new TRPCError({ code: 'FORBIDDEN', message: err.message });
    if (err.status === 404)
      return new TRPCError({
        code: 'NOT_FOUND',
        message: 'Repository not found, or token has no access to it.',
      });
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message });
  }
  return new TRPCError({
    code: 'INTERNAL_SERVER_ERROR',
    message: err instanceof Error ? err.message : 'Unknown error',
  });
}

export const githubIntegrationsRouter = router({
  get: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .query(async ({ ctx }) => {
      requireAdmin(ctx.membership.role);

      const [row] = await adminDb
        .select()
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);

      return sanitize(row);
    }),

  connect: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        repoUrl: z.string().min(1),
        branch: z.string().min(1).max(100).optional(),
        token: z.string().min(20).max(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      requireAdmin(ctx.membership.role);

      if (ctx.workspace.storageBackend !== 'git') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'GitHub sync is only available for git-backed workspaces.',
        });
      }

      // 1. Parse repo URL and validate branch name if provided.
      if (input.branch !== undefined) {
        const trimmedBranch = input.branch.trim();
        if (!isValidGitBranchName(trimmedBranch)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Invalid git branch name.',
          });
        }
      }

      let parsed: ReturnType<typeof parseRepoUrl>;
      try {
        parsed = parseRepoUrl(input.repoUrl);
      } catch (err) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: err instanceof Error ? err.message : 'Invalid repo URL',
        });
      }

      // 2. Validate token + repo via GitHub API.
      let user, repo;
      try {
        user = await validateToken(input.token);
        repo = await getRepo(input.token, parsed.owner, parsed.name);
      } catch (err) {
        throw mapGithubError(err);
      }

      const branch = input.branch?.trim() || repo.defaultBranch || 'main';
      if (!isValidGitBranchName(branch)) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: 'Invalid git branch name.',
        });
      }

      // 3. Refuse if integration already exists for this workspace.
      const [existing] = await adminDb
        .select({ id: githubIntegrations.id })
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);
      if (existing) {
        throw new TRPCError({
          code: 'CONFLICT',
          message:
            'A GitHub integration already exists for this workspace. Disconnect it first.',
        });
      }

      // 4. Insert.
      const tokenLastFour = input.token.slice(-4);
      const encryptedToken = encryptSecret(input.token);

      const [inserted] = await adminDb
        .insert(githubIntegrations)
        .values({
          workspaceId: ctx.workspace.id,
          repoOwner: parsed.owner,
          repoName: parsed.name,
          repoUrl: parsed.url,
          branch,
          encryptedToken,
          tokenLastFour,
          tokenScopes: user.scopes.length > 0 ? user.scopes : ['fine-grained'],
          createdBy: ctx.user!.id!,
        })
        .returning();

      // 5. Schedule + enqueue first sync.
      await registerSchedule(inserted.id);
      await enqueueGithubSync(inserted.id, 'initial');

      return sanitize(inserted);
    }),

  update: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        branch: z.string().min(1).max(100).optional(),
        cadence: z.enum(CADENCE_VALUES).optional(),
        enabled: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      requireAdmin(ctx.membership.role);

      const [existing] = await adminDb
        .select()
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);
      if (!existing) {
        throw new TRPCError({ code: 'NOT_FOUND' });
      }

      const patch: Partial<typeof githubIntegrations.$inferInsert> = {
        updatedAt: new Date(),
      };
      if (input.branch !== undefined) {
        const trimmedBranch = input.branch.trim();
        if (!isValidGitBranchName(trimmedBranch)) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: 'Invalid git branch name.',
          });
        }
        patch.branch = trimmedBranch;
      }
      if (input.cadence !== undefined) patch.cadence = input.cadence;
      if (input.enabled !== undefined) patch.enabled = input.enabled;

      await adminDb
        .update(githubIntegrations)
        .set(patch)
        .where(eq(githubIntegrations.id, existing.id));

      // Re-register if cadence/enabled changed.
      if (input.cadence !== undefined || input.enabled !== undefined) {
        await registerSchedule(existing.id);
      }

      return { success: true };
    }),

  rotateToken: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        token: z.string().min(20).max(200),
      })
    )
    .mutation(async ({ ctx, input }) => {
      requireAdmin(ctx.membership.role);

      const [existing] = await adminDb
        .select()
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND' });

      let user;
      try {
        user = await validateToken(input.token);
        // Confirm new token still has access to the configured repo.
        await getRepo(input.token, existing.repoOwner, existing.repoName);
      } catch (err) {
        throw mapGithubError(err);
      }

      await adminDb
        .update(githubIntegrations)
        .set({
          encryptedToken: encryptSecret(input.token),
          tokenLastFour: input.token.slice(-4),
          tokenScopes: user.scopes.length > 0 ? user.scopes : ['fine-grained'],
          updatedAt: sql`now()`,
        })
        .where(eq(githubIntegrations.id, existing.id));

      return { success: true };
    }),

  syncNow: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .mutation(async ({ ctx }) => {
      requireAdmin(ctx.membership.role);

      const [existing] = await adminDb
        .select({
          id: githubIntegrations.id,
          enabled: githubIntegrations.enabled,
          lastSyncStatus: githubIntegrations.lastSyncStatus,
          lastSyncedAt: githubIntegrations.lastSyncedAt,
        })
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);
      if (!existing) throw new TRPCError({ code: 'NOT_FOUND' });

      if (existing.lastSyncStatus === 'running') {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'A GitHub sync is already in progress.',
        });
      }

      if (
        existing.lastSyncedAt &&
        Date.now() - existing.lastSyncedAt.getTime() < 30_000
      ) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'Please wait before triggering another sync.',
        });
      }

      const allowed = await enforceRateLimit({
        key: `github-sync-now:${existing.id}`,
        limit: 1,
        windowMs: 30_000,
      });
      if (!allowed) {
        throw new TRPCError({
          code: 'TOO_MANY_REQUESTS',
          message: 'Please wait before triggering another sync.',
        });
      }

      await enqueueGithubSync(existing.id, 'manual');
      return { enqueued: true };
    }),

  disconnect: workspaceProcedure
    .input(z.object({ workspaceId: z.string().uuid() }))
    .mutation(async ({ ctx }) => {
      requireAdmin(ctx.membership.role);

      const [existing] = await adminDb
        .select({ id: githubIntegrations.id })
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);
      if (!existing) return { success: true };

      await unregisterSchedule(existing.id);
      await adminDb
        .delete(githubIntegrations)
        .where(eq(githubIntegrations.id, existing.id));
      return { success: true };
    }),

  recentRuns: workspaceProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        limit: z.number().min(1).max(50).default(10),
      })
    )
    .query(async ({ ctx, input }) => {
      requireAdmin(ctx.membership.role);

      const [integration] = await adminDb
        .select({ id: githubIntegrations.id })
        .from(githubIntegrations)
        .where(eq(githubIntegrations.workspaceId, ctx.workspace.id))
        .limit(1);
      if (!integration) return [];

      return adminDb
        .select({
          id: githubSyncRuns.id,
          trigger: githubSyncRuns.trigger,
          status: githubSyncRuns.status,
          error: githubSyncRuns.error,
          commitFromSha: githubSyncRuns.commitFromSha,
          commitToSha: githubSyncRuns.commitToSha,
          startedAt: githubSyncRuns.startedAt,
          finishedAt: githubSyncRuns.finishedAt,
        })
        .from(githubSyncRuns)
        .where(
          and(
            eq(githubSyncRuns.integrationId, integration.id),
            eq(githubSyncRuns.workspaceId, ctx.workspace.id)
          )
        )
        .orderBy(desc(githubSyncRuns.startedAt))
        .limit(input.limit);
    }),
});
