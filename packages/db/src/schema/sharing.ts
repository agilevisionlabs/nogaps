import {
  pgTable,
  uuid,
  text,
  timestamp,
  boolean,
  bigint,
  uniqueIndex,
  index,
  primaryKey,
  check,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';
import { users } from './users';
import { workspaces, workspaceMembers } from './workspaces';
import { pages, spaces } from './content';

// ─── Share Links ────────────────────────────────────────────────────────────

export const shareLinks = pgTable(
  'share_links',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    pageId: uuid('page_id').references(() => pages.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id').references(() => spaces.id, {
      onDelete: 'cascade',
    }),
    token: text('token').notNull().unique(),
    mode: text('mode').notNull(),
    publishedSlug: text('published_slug').unique(),
    customDomain: text('custom_domain').unique(),
    scope: text('scope').notNull().default('page'),
    passwordHash: text('password_hash'),
    allowIndexing: boolean('allow_indexing').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index('share_links_page_id_mode_idx').on(table.pageId, table.mode),
    index('share_links_workspace_id_page_id_idx').on(
      table.workspaceId,
      table.pageId
    ),
    check(
      'share_links_mode_check',
      sql`${table.mode} IN ('link', 'published')`
    ),
    check(
      'share_links_scope_check',
      sql`${table.scope} IN ('page', 'page_and_children', 'space')`
    ),
    check(
      'share_links_scope_fk_check',
      sql`(
        (${table.scope} IN ('page', 'page_and_children') AND ${table.pageId} IS NOT NULL)
        OR (${table.scope} = 'space' AND ${table.spaceId} IS NOT NULL)
      )`
    ),
    check(
      'share_links_published_scope_check',
      sql`(${table.mode} != 'published' OR ${table.scope} = 'page')`
    ),
    foreignKey({
      name: 'share_links_workspace_page_fk',
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'share_links_workspace_space_fk',
      columns: [table.workspaceId, table.spaceId],
      foreignColumns: [spaces.workspaceId, spaces.id],
    }).onDelete('cascade'),
  ]
);

export const shareLinksRelations = relations(shareLinks, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [shareLinks.workspaceId],
    references: [workspaces.id],
  }),
  page: one(pages, {
    fields: [shareLinks.pageId],
    references: [pages.id],
  }),
  space: one(spaces, {
    fields: [shareLinks.spaceId],
    references: [spaces.id],
  }),
  creator: one(users, {
    fields: [shareLinks.createdBy],
    references: [users.id],
  }),
}));

// ─── Space Members ─────────────────────────────────────────────────────────

export const spaceMembers = pgTable(
  'space_members',
  {
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.userId] }),
    index('space_members_workspace_id_user_id_idx').on(
      table.workspaceId,
      table.userId
    ),
    check(
      'space_members_role_check',
      sql`${table.role} IN ('editor', 'viewer')`
    ),
    foreignKey({
      name: 'space_members_workspace_space_fk',
      columns: [table.workspaceId, table.spaceId],
      foreignColumns: [spaces.workspaceId, spaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'space_members_workspace_member_fk',
      columns: [table.workspaceId, table.userId],
      foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
    }).onDelete('cascade'),
  ]
);

export const spaceMembersRelations = relations(spaceMembers, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [spaceMembers.workspaceId],
    references: [workspaces.id],
  }),
  space: one(spaces, {
    fields: [spaceMembers.spaceId],
    references: [spaces.id],
  }),
  user: one(users, {
    fields: [spaceMembers.userId],
    references: [users.id],
  }),
}));

// ─── Page Permissions ───────────────────────────────────────────────────────

export const pagePermissions = pgTable(
  'page_permissions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    pageId: uuid('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    principalId: uuid('principal_id').notNull(),
    principalType: text('principal_type').notNull(),
    level: text('level').notNull(),
  },
  (table) => [
    uniqueIndex('page_permissions_page_id_principal_id_principal_type_idx').on(
      table.pageId,
      table.principalId,
      table.principalType
    ),
    index('page_permissions_workspace_id_principal_id_principal_type_idx').on(
      table.workspaceId,
      table.principalId,
      table.principalType
    ),
    check(
      'page_permissions_principal_type_check',
      sql`${table.principalType} IN ('user', 'group')`
    ),
    check(
      'page_permissions_level_check',
      sql`${table.level} IN ('editor', 'viewer')`
    ),
    foreignKey({
      name: 'page_permissions_workspace_page_fk',
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
    }).onDelete('cascade'),
  ]
);

export const pagePermissionsRelations = relations(
  pagePermissions,
  ({ one }) => ({
    workspace: one(workspaces, {
      fields: [pagePermissions.workspaceId],
      references: [workspaces.id],
    }),
    page: one(pages, {
      fields: [pagePermissions.pageId],
      references: [pages.id],
    }),
  })
);

// ─── Attachments ────────────────────────────────────────────────────────────

export const attachments = pgTable(
  'attachments',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    pageId: uuid('page_id').references(() => pages.id, {
      onDelete: 'set null',
    }),
    filePath: text('file_path').notNull(),
    filename: text('filename').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: bigint('size_bytes', { mode: 'bigint' }).notNull(),
    uploadedBy: uuid('uploaded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    index('attachments_workspace_id_file_path_idx').on(
      table.workspaceId,
      table.filePath
    ),
    index('attachments_workspace_id_page_id_idx').on(
      table.workspaceId,
      table.pageId
    ),
    foreignKey({
      name: 'attachments_workspace_page_fk',
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
    }).onDelete('set null'),
  ]
);

export const attachmentsRelations = relations(attachments, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [attachments.workspaceId],
    references: [workspaces.id],
  }),
  page: one(pages, {
    fields: [attachments.pageId],
    references: [pages.id],
  }),
  uploader: one(users, {
    fields: [attachments.uploadedBy],
    references: [users.id],
  }),
}));
