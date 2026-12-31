import 'server-only';

import { eq } from 'drizzle-orm';
import type { createMcpHandler } from 'mcp-handler';
import { withWorkspace, workspaces, type Database } from '@nogaps/db';

import { getMcpAuthContext, type McpAuthExtra, type McpAuthInfo } from './auth';
import { createWorkspaceStorageBackend } from '../storage-backend';
import { flushWebhookEvents } from '../webhooks/emit';
import type { WebhookEvent } from '../webhooks/events';

export type McpServer = Parameters<Parameters<typeof createMcpHandler>[0]>[0];

export type WorkspaceRow = typeof workspaces.$inferSelect;

export type ToolRunCtx = McpAuthExtra & {
  db: Database;
  workspace: WorkspaceRow;
  emit: (event: WebhookEvent) => void;
  storage: () => ReturnType<typeof createWorkspaceStorageBackend>;
};

export type ToolSessionCtx = McpAuthExtra & {
  emit: (event: WebhookEvent) => void;
  withDb: <R>(fn: (db: Database) => Promise<R>) => Promise<R>;
  getWorkspace: (db: Database) => Promise<WorkspaceRow>;
  storage: (
    workspace: WorkspaceRow
  ) => ReturnType<typeof createWorkspaceStorageBackend>;
};

async function loadWorkspaceRow(
  db: Database,
  workspaceId: string
): Promise<WorkspaceRow> {
  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (!workspace) {
    throw new Error('Workspace not found');
  }

  return workspace;
}

export async function runWithWorkspaceSession<T>(
  authInfo: McpAuthInfo | undefined,
  fn: (ctx: ToolSessionCtx) => Promise<T>
): Promise<T> {
  const auth = getMcpAuthContext(authInfo);
  const pending: WebhookEvent[] = [];

  let cachedBackend: ReturnType<typeof createWorkspaceStorageBackend> | null =
    null;

  const result = await fn({
    ...auth,
    emit: (event) => pending.push(event),
    withDb: (dbFn) => withWorkspace(auth.workspaceId, dbFn),
    getWorkspace: (db) => loadWorkspaceRow(db, auth.workspaceId),
    storage: (workspace) => {
      if (!cachedBackend) {
        cachedBackend = createWorkspaceStorageBackend(workspace);
      }
      return cachedBackend;
    },
  });

  if (pending.length > 0) {
    flushWebhookEvents(auth.workspaceId, pending).catch((err) => {
      console.error('[mcp] webhook flush failed:', err);
    });
  }

  return result;
}

export async function runWithWorkspace<T>(
  authInfo: McpAuthInfo | undefined,
  fn: (ctx: ToolRunCtx) => Promise<T>
): Promise<T> {
  const auth = getMcpAuthContext(authInfo);
  const pending: WebhookEvent[] = [];

  const result = await withWorkspace(auth.workspaceId, async (db) => {
    const workspace = await loadWorkspaceRow(db, auth.workspaceId);

    let cachedBackend: ReturnType<typeof createWorkspaceStorageBackend> | null =
      null;

    return fn({
      ...auth,
      db,
      workspace,
      emit: (event) => pending.push(event),
      storage: () => {
        if (!cachedBackend) {
          cachedBackend = createWorkspaceStorageBackend(workspace);
        }
        return cachedBackend;
      },
    });
  });

  if (pending.length > 0) {
    flushWebhookEvents(auth.workspaceId, pending).catch((err) => {
      console.error('[mcp] webhook flush failed:', err);
    });
  }

  return result;
}

export function jsonText(value: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text:
          typeof value === 'string' ? value : JSON.stringify(value, null, 2),
      },
    ],
  };
}

export function errorText(message: string) {
  return {
    content: [{ type: 'text' as const, text: message }],
    isError: true as const,
  };
}

export function slugifyTitle(text: string): string {
  return (
    text
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '') || 'untitled'
  );
}
