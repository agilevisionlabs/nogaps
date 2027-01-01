import {
  pgTable,
  uuid,
  text,
  timestamp,
  primaryKey,
  check,
  index,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { users } from './users';

// ─── Workspaces ─────────────────────────────────────────────────────────────

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    icon: text('icon'),
    storageBackend: text('storage_backend').notNull(),
    gitRepoPath: text('git_repo_path'),
    s3Prefix: text('s3_prefix'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    check(
      'workspaces_storage_backend_check',
      sql`${table.storageBackend} IN ('git', 's3')`
    ),
  ]
);

export const workspacesRelations = relations(workspaces, ({ many }) => ({
  members: many(workspaceMembers),
  invitations: many(workspaceInvitations),
}));

// ─── Workspace Members (RLS) ───────────────────────────────────────────────

export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index('workspace_members_user_id_idx').on(table.userId),
    check(
      'workspace_members_role_check',
      sql`${table.role} IN ('owner', 'admin', 'member', 'guest')`
    ),
  ]
);

export const workspaceMembersRelations = relations(
  workspaceMembers,
  ({ one }) => ({
    workspace: one(workspaces, {
      fields: [workspaceMembers.workspaceId],
      references: [workspaces.id],
    }),
    user: one(users, {
      fields: [workspaceMembers.userId],
      references: [users.id],
    }),
  })
);

// ─── Workspace Invitations (RLS) ────────────────────────────────────────────

export const workspaceInvitations = pgTable(
  'workspace_invitations',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role').notNull(),
    tokenHash: text('token_hash').notNull().unique(),
    encryptedToken: text('encrypted_token'),
    invitedBy: uuid('invited_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    targetPageId: uuid('target_page_id'),
    targetPageLevel: text('target_page_level'),
    expiresAt: timestamp('expires_at', {
      withTimezone: true,
      mode: 'date',
    }).notNull(),
    acceptedAt: timestamp('accepted_at', {
      withTimezone: true,
      mode: 'date',
    }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index('workspace_invitations_workspace_id_idx').on(table.workspaceId),
    index('workspace_invitations_email_idx').on(table.email),
    index('workspace_invitations_target_page_id_idx').on(
      table.workspaceId,
      table.targetPageId
    ),
    check(
      'workspace_invitations_role_check',
      sql`${table.role} IN ('admin', 'member', 'guest')`
    ),
    check(
      'workspace_invitations_target_page_level_check',
      sql`${table.targetPageLevel} IS NULL OR ${table.targetPageLevel} IN ('editor', 'viewer')`
    ),
    check(
      'workspace_invitations_target_page_pair_check',
      sql`${table.targetPageId} IS NULL OR ${table.targetPageLevel} IS NOT NULL`
    ),
  ]
);

export const workspaceInvitationsRelations = relations(
  workspaceInvitations,
  ({ one }) => ({
    workspace: one(workspaces, {
      fields: [workspaceInvitations.workspaceId],
      references: [workspaces.id],
    }),
    inviter: one(users, {
      fields: [workspaceInvitations.invitedBy],
      references: [users.id],
    }),
  })
);
