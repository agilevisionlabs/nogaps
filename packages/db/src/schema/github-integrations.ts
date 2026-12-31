import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  index,
  uniqueIndex,
  jsonb,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { workspaces } from './workspaces';
import { users } from './users';

// ─── GitHub Integrations ───────────────────────────────────────────────────

export const githubIntegrations = pgTable(
  'github_integrations',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    repoOwner: text('repo_owner').notNull(),
    repoName: text('repo_name').notNull(),
    repoUrl: text('repo_url').notNull(),
    branch: text('branch').notNull().default('main'),
    encryptedToken: text('encrypted_token').notNull(),
    tokenLastFour: text('token_last_four').notNull(),
    tokenScopes: jsonb('token_scopes').$type<string[]>(),
    enabled: boolean('enabled').notNull().default(true),
    cadence: text('cadence').notNull().default('hourly'),
    lastSyncedAt: timestamp('last_synced_at', {
      withTimezone: true,
      mode: 'date',
    }),
    lastSyncStatus: text('last_sync_status'),
    lastSyncError: text('last_sync_error'),
    lastPushedSha: text('last_pushed_sha'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex('github_integrations_workspace_id_uniq').on(table.workspaceId),
    uniqueIndex('github_integrations_workspace_id_id_idx').on(
      table.workspaceId,
      table.id
    ),
  ]
);

export const githubIntegrationsRelations = relations(
  githubIntegrations,
  ({ one, many }) => ({
    workspace: one(workspaces, {
      fields: [githubIntegrations.workspaceId],
      references: [workspaces.id],
    }),
    createdByUser: one(users, {
      fields: [githubIntegrations.createdBy],
      references: [users.id],
    }),
    runs: many(githubSyncRuns),
  })
);

// ─── GitHub Sync Runs ──────────────────────────────────────────────────────

export const githubSyncRuns = pgTable(
  'github_sync_runs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    integrationId: uuid('integration_id')
      .notNull()
      .references(() => githubIntegrations.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    trigger: text('trigger').notNull(),
    status: text('status').notNull(),
    error: text('error'),
    commitFromSha: text('commit_from_sha'),
    commitToSha: text('commit_to_sha'),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
    finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    index('github_sync_runs_integration_id_idx').on(table.integrationId),
    index('github_sync_runs_workspace_id_idx').on(table.workspaceId),
    index('github_sync_runs_started_at_idx').on(table.startedAt),
    index('github_sync_runs_workspace_id_integration_id_started_at_idx').on(
      table.workspaceId,
      table.integrationId,
      table.startedAt.desc().nullsFirst()
    ),
    foreignKey({
      name: 'github_sync_runs_workspace_integration_fk',
      columns: [table.workspaceId, table.integrationId],
      foreignColumns: [githubIntegrations.workspaceId, githubIntegrations.id],
    }).onDelete('cascade'),
  ]
);

export const githubSyncRunsRelations = relations(githubSyncRuns, ({ one }) => ({
  integration: one(githubIntegrations, {
    fields: [githubSyncRuns.integrationId],
    references: [githubIntegrations.id],
  }),
  workspace: one(workspaces, {
    fields: [githubSyncRuns.workspaceId],
    references: [workspaces.id],
  }),
}));
