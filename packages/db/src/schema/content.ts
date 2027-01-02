import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  uniqueIndex,
  index,
  check,
  customType,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { getTableColumns, relations, sql } from 'drizzle-orm';
import { users } from './users';
import { workspaces } from './workspaces';

// ─── Custom tsvector type ───────────────────────────────────────────────────

const tsvector = customType<{ data: string }>({
  dataType() {
    return 'tsvector';
  },
});

// ─── Spaces ─────────────────────────────────────────────────────────────────

export const spaces = pgTable(
  'spaces',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    icon: text('icon'),
    description: text('description'),
    visibility: text('visibility').notNull().default('open'),
    gitPath: text('git_path').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex('spaces_workspace_id_slug_idx').on(
      table.workspaceId,
      table.slug
    ),
    uniqueIndex('spaces_workspace_id_id_idx').on(table.workspaceId, table.id),
    check(
      'spaces_visibility_check',
      sql`${table.visibility} IN ('open', 'private')`
    ),
  ]
);

export const spacesRelations = relations(spaces, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [spaces.workspaceId],
    references: [workspaces.id],
  }),
  pages: many(pages),
}));

// ─── Pages ──────────────────────────────────────────────────────────────────

export const pages = pgTable(
  'pages',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => spaces.id, { onDelete: 'cascade' }),
    parentPageId: uuid('parent_page_id'),
    filePath: text('file_path').notNull(),
    title: text('title').notNull(),
    contentTsv: tsvector('content_tsv'),
    contentPlain: text('content_plain'),
    lastRevisionId: text('last_revision_id'),
    lastModifiedAt: timestamp('last_modified_at', {
      withTimezone: true,
      mode: 'date',
    }),
    lastModifiedBy: uuid('last_modified_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    sortOrder: integer('sort_order').notNull().default(0),
    deletedAt: timestamp('deleted_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex('pages_workspace_id_file_path_idx').on(
      table.workspaceId,
      table.filePath
    ),
    uniqueIndex('pages_workspace_id_id_idx').on(table.workspaceId, table.id),
    index('pages_content_tsv_idx').using('gin', table.contentTsv),
    index('pages_workspace_id_space_id_idx').on(
      table.workspaceId,
      table.spaceId
    ),
    index('pages_parent_page_id_idx').on(table.parentPageId),
    foreignKey({
      name: 'pages_workspace_space_fk',
      columns: [table.workspaceId, table.spaceId],
      foreignColumns: [spaces.workspaceId, spaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'pages_workspace_parent_page_fk',
      columns: [table.workspaceId, table.parentPageId],
      foreignColumns: [table.workspaceId, table.id],
    }).onDelete('set null'),
  ]
);

const {
  contentPlain: _contentPlain,
  contentTsv: _contentTsv,
  ...pageMetadataColumns
} = getTableColumns(pages);

/**
 * Shared projection of `pages` columns excluding `contentPlain` and `contentTsv`.
 * Derived from `getTableColumns(pages)` so the runtime projection and `PageMetadata`
 * type cannot drift when columns are added to `pages`.
 */
export const PAGE_METADATA_COLUMNS = pageMetadataColumns;

export type PageMetadata = Omit<
  typeof pages.$inferSelect,
  'contentPlain' | 'contentTsv'
>;

export const pagesRelations = relations(pages, ({ one, many }) => ({
  workspace: one(workspaces, {
    fields: [pages.workspaceId],
    references: [workspaces.id],
  }),
  space: one(spaces, {
    fields: [pages.spaceId],
    references: [spaces.id],
  }),
  parentPage: one(pages, {
    fields: [pages.parentPageId],
    references: [pages.id],
    relationName: 'parentChild',
  }),
  childPages: many(pages, { relationName: 'parentChild' }),
  lastModifier: one(users, {
    fields: [pages.lastModifiedBy],
    references: [users.id],
  }),
  revisions: many(revisions),
  slugHistory: many(pageSlugHistory),
  stars: many(userStars),
}));

// ─── User Stars (RLS) ───────────────────────────────────────────────────────

export const userStars = pgTable(
  'user_stars',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    pageId: uuid('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex('user_stars_workspace_user_page_idx').on(
      table.workspaceId,
      table.userId,
      table.pageId
    ),
    index('user_stars_workspace_user_sort_idx').on(
      table.workspaceId,
      table.userId,
      table.sortOrder,
      table.createdAt
    ),
    foreignKey({
      name: 'user_stars_workspace_page_fk',
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
    }).onDelete('cascade'),
  ]
);

export const userStarsRelations = relations(userStars, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [userStars.workspaceId],
    references: [workspaces.id],
  }),
  user: one(users, {
    fields: [userStars.userId],
    references: [users.id],
  }),
  page: one(pages, {
    fields: [userStars.pageId],
    references: [pages.id],
  }),
}));

// ─── Page Slug History ──────────────────────────────────────────────────────

export const pageSlugHistory = pgTable(
  'page_slug_history',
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
    oldFilePath: text('old_file_path').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex('page_slug_history_workspace_old_path_idx').on(
      table.workspaceId,
      table.oldFilePath
    ),
    index('page_slug_history_page_id_idx').on(table.pageId),
    foreignKey({
      name: 'page_slug_history_workspace_page_fk',
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
    }).onDelete('cascade'),
  ]
);

export const pageSlugHistoryRelations = relations(
  pageSlugHistory,
  ({ one }) => ({
    workspace: one(workspaces, {
      fields: [pageSlugHistory.workspaceId],
      references: [workspaces.id],
    }),
    page: one(pages, {
      fields: [pageSlugHistory.pageId],
      references: [pages.id],
    }),
  })
);

// ─── Revisions ──────────────────────────────────────────────────────────────

export const revisions = pgTable(
  'revisions',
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
    revisionNumber: integer('revision_number').notNull(),
    contentHash: text('content_hash').notNull(),
    s3VersionId: text('s3_version_id'),
    authorId: uuid('author_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    message: text('message'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .default(sql`now()`),
  },
  (table) => [
    uniqueIndex('revisions_page_id_revision_number_idx').on(
      table.pageId,
      table.revisionNumber
    ),
    foreignKey({
      name: 'revisions_workspace_page_fk',
      columns: [table.workspaceId, table.pageId],
      foreignColumns: [pages.workspaceId, pages.id],
    }).onDelete('cascade'),
  ]
);

export const revisionsRelations = relations(revisions, ({ one }) => ({
  workspace: one(workspaces, {
    fields: [revisions.workspaceId],
    references: [workspaces.id],
  }),
  page: one(pages, {
    fields: [revisions.pageId],
    references: [pages.id],
  }),
  author: one(users, {
    fields: [revisions.authorId],
    references: [users.id],
  }),
}));
