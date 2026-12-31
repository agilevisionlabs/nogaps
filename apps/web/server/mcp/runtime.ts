import 'server-only';

import { eq } from 'drizzle-orm';
import { withWorkspace, workspaces, type Database } from '@nogaps/db';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';

import { getMcpAuthContext, type McpAuthExtra } from './auth';
import { createWorkspaceStorageBackend } from '../storage-backend';
import { flushWebhookEvents } from '../webhooks/emit';
import type { WebhookEvent } from '../webhooks/events';

export type WorkspaceRow = typeof workspaces.$inferSelect;

export type ToolRunCtx = McpAuthExtra & {
  db: Database;
  workspace: WorkspaceRow;
  emit: (event: WebhookEvent) => void;
  storage: () => ReturnType<typeof createWorkspaceStorageBackend>;
};

export async function runWithWorkspace<T>(
  authInfo: AuthInfo | undefined,
  fn: (ctx: ToolRunCtx) => Promise<T>
): Promise<T> {
  const auth = getMcpAuthContext(authInfo);
  const pending: WebhookEvent[] = [];

  const result = await withWorkspace(auth.workspaceId, async (db) => {
    const [workspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, auth.workspaceId))
      .limit(1);

    if (!workspace) {
      throw new Error('Workspace not found');
    }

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
