import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

const { Pool } = pg;

export type Database = NodePgDatabase<typeof schema>;

interface WorkspaceContext {
  workspaceId: string;
  db: Database;
}

const workspaceStorage = new AsyncLocalStorage<WorkspaceContext>();

// ─── Connection pools ───────────────────────────────────────────────────────

const poolConfig = {
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  options: '-c statement_timeout=30000',
};

const appPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ...poolConfig,
  // The app role used for RLS-scoped queries
});

const adminPool = new Pool({
  connectionString: process.env.DATABASE_ADMIN_URL,
  ...poolConfig,
  // The admin role used for global (non-RLS) queries
});

// ─── Admin DB (no RLS) ─────────────────────────────────────────────────────

export const adminDb = drizzle(adminPool, { schema });

// ─── Workspace-scoped DB (RLS) ─────────────────────────────────────────────

/**
 * Execute a function within a workspace-scoped database context.
 *
 * This acquires a dedicated client from the app pool, sets the
 * `app.current_workspace_id` session variable so that PostgreSQL
 * Row-Level Security policies can reference it, runs the provided
 * callback, and then cleans up the session.
 *
 * Nested calls for the same `workspaceId` reuse the active transaction
 * handle stored in `AsyncLocalStorage` instead of checking out a second
 * pool client. Nested calls for a different `workspaceId` throw an error
 * to preserve tenant RLS isolation.
 */
export async function withWorkspace<T>(
  workspaceId: string,
  fn: (db: Database) => Promise<T>
): Promise<T> {
  const active = workspaceStorage.getStore();
  if (active) {
    if (active.workspaceId !== workspaceId) {
      throw new Error(
        `Cannot nest withWorkspace for workspace "${workspaceId}" inside active workspace "${active.workspaceId}"`
      );
    }
    return fn(active.db);
  }

  const client = await appPool.connect();
  let destroyClient = false;
  try {
    // Wrap in a transaction so set_config with local=true persists for the
    // entire callback, not just the single SET statement.
    await client.query('BEGIN');
    await client.query(
      "SELECT set_config('app.current_workspace_id', $1, true)",
      [workspaceId]
    );

    const db = drizzle(client, { schema });
    const result = await workspaceStorage.run({ workspaceId, db }, () =>
      fn(db)
    );

    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw error;
  } finally {
    client.release(destroyClient);
  }
}
