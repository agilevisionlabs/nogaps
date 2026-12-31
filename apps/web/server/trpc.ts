import { initTRPC, TRPCError } from '@trpc/server';
import superjson from 'superjson';
import { z, ZodError } from 'zod';
import { auth } from '@nogaps/auth';
import { adminDb, workspaces, workspaceMembers } from '@nogaps/db';
import { eq, and } from 'drizzle-orm';

// ─── Context ───────────────────────────────────────────────────────────────

export interface WorkspaceAccessEntry {
  workspace: typeof workspaces.$inferSelect;
  membership: typeof workspaceMembers.$inferSelect;
}

export type WorkspaceAccessCache = Map<string, Promise<WorkspaceAccessEntry>>;

export async function createTRPCContext(opts?: {
  req?: Request;
  resHeaders?: Headers;
}) {
  const session = await auth();
  return {
    session,
    user: session?.user ?? null,
    req: opts?.req ?? null,
    resHeaders: opts?.resHeaders,
    workspaceAccessCache: new Map<string, Promise<WorkspaceAccessEntry>>(),
  };
}

type CreatedTRPCContext = Awaited<ReturnType<typeof createTRPCContext>>;

export type TRPCContext = Omit<CreatedTRPCContext, 'workspaceAccessCache'> & {
  workspaceAccessCache?: WorkspaceAccessCache;
};

// ─── tRPC instance ─────────────────────────────────────────────────────────

const t = initTRPC.context<TRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    if (error.cause instanceof ZodError) {
      const messages: string[] = [];
      const seen = new Set<string>();
      for (const issue of error.cause.issues) {
        const msg = issue.message.trim();
        if (msg && !seen.has(msg)) {
          seen.add(msg);
          messages.push(msg);
        }
      }
      if (messages.length > 0) {
        return {
          ...shape,
          message: messages.join('; '),
        };
      }
    }
    return shape;
  },
});

export const router = t.router;
export const createCallerFactory = t.createCallerFactory;

// ─── Public procedure ──────────────────────────────────────────────────────

export const publicProcedure = t.procedure;

// ─── Protected procedure (requires authentication) ─────────────────────────

const enforceAuth = t.middleware(({ ctx, next }) => {
  if (!ctx.session?.user?.id) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'You must be logged in to perform this action',
    });
  }

  return next({
    ctx: {
      session: ctx.session,
      user: ctx.session.user,
    },
  });
});

export const protectedProcedure = t.procedure.use(enforceAuth);

// ─── Workspace procedure (requires authentication + workspace membership) ──

const enforceWorkspace = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  // In tRPC v11, use getRawInput() instead of rawInput property
  const rawInput = await opts.getRawInput();
  const parsed = z
    .object({ workspaceId: z.string().uuid() })
    .safeParse(rawInput);

  if (!parsed.success) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'workspaceId is required',
    });
  }

  const { workspaceId } = parsed.data;
  const userId = ctx.user?.id as string;

  if (!userId) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'You must be logged in to perform this action',
    });
  }

  const cacheKey = `${userId}:${workspaceId}`;
  const cache = ctx.workspaceAccessCache;

  let accessPromise = cache?.get(cacheKey);
  if (!accessPromise) {
    accessPromise = (async () => {
      // Fetch workspace and membership uniformly to avoid UUID enumeration
      const [workspace, membership] = await Promise.all([
        adminDb.query.workspaces.findFirst({
          where: eq(workspaces.id, workspaceId),
        }),
        adminDb.query.workspaceMembers.findFirst({
          where: and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, userId)
          ),
        }),
      ]);

      if (!workspace || !membership) {
        throw new TRPCError({
          code: 'NOT_FOUND',
          message: 'Workspace not found',
        });
      }

      return { workspace, membership };
    })();

    cache?.set(cacheKey, accessPromise);
  }

  const { workspace, membership } = await accessPromise;

  return next({
    ctx: {
      ...ctx,
      workspace,
      membership,
    },
  });
});

export const workspaceProcedure = protectedProcedure.use(enforceWorkspace);
