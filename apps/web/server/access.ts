import { TRPCError } from '@trpc/server';
import { and, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';

import {
  withWorkspace,
  pages,
  PAGE_METADATA_COLUMNS,
  pagePermissions,
  spaces,
  spaceMembers,
  type Database,
  type PageMetadata,
} from '@nogaps/db';
import {
  hasMinRole,
  resolveEffectiveLevel,
  canPerformAction,
} from '@nogaps/permissions';
import type {
  WorkspaceRole,
  SpaceRole,
  SpaceVisibility,
  PermissionLevel,
  EffectiveLevel,
} from '@nogaps/shared';

type PageAction =
  'view_page' | 'comment' | 'edit_page' | 'delete_page' | 'manage_sharing';

export interface AuthorizedSpace {
  space: typeof spaces.$inferSelect;
  effectiveLevel: EffectiveLevel;
}

export interface AuthorizedPage {
  page: PageMetadata;
  space: typeof spaces.$inferSelect;
  effectiveLevel: EffectiveLevel;
}

export interface PageAncestor {
  id: string;
  title: string;
  filePath: string;
  parentPageId: string | null;
  depth: number;
}

export interface UserAccessScope {
  unrestricted: boolean;
  fullSpaceIds: Set<string>;
  pageOnlySpaceIds: Set<string>;
  accessibleSpaceIds: Set<string>;
  grantedPageIds: Set<string>;
  grantedPageIdsBySpace: Map<string, string[]>;
  spaceRolesById: Map<string, SpaceRole>;
}

interface SpaceAccessInput {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceRole;
  spaceId: string;
  action: PageAction;
}

interface PageAccessByIdInput {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceRole;
  pageId: string;
  action: PageAction;
}

interface PageAccessByPathInput {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceRole;
  filePath: string;
  action: PageAction;
}

function notFound(message: string): never {
  throw new TRPCError({ code: 'NOT_FOUND', message });
}

function forbidden(message: string): never {
  throw new TRPCError({ code: 'FORBIDDEN', message });
}

function asVisibility(value: string | null | undefined): SpaceVisibility {
  return value === 'private' ? 'private' : 'open';
}

// ─── Permission Resolution Helpers ─────────────────────────────────────────

async function getSpaceRole(
  db: Database,
  workspaceId: string,
  spaceId: string,
  userId: string
): Promise<SpaceRole | null> {
  const [row] = await db
    .select({ role: spaceMembers.role })
    .from(spaceMembers)
    .where(
      and(
        eq(spaceMembers.workspaceId, workspaceId),
        eq(spaceMembers.spaceId, spaceId),
        eq(spaceMembers.userId, userId)
      )
    );
  return (row?.role as SpaceRole) ?? null;
}

async function getPageAncestorPermission(
  db: Database,
  workspaceId: string,
  pageId: string,
  userId: string
): Promise<PermissionLevel | null> {
  const result = await db.execute(sql`
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_page_id, ARRAY[id] AS path, 0 AS depth
      FROM pages
      WHERE id = ${pageId}
        AND workspace_id = ${workspaceId}
        AND deleted_at IS NULL
      UNION ALL
      SELECT p.id, p.parent_page_id, a.path || p.id, a.depth + 1
      FROM pages p
      JOIN ancestors a ON a.parent_page_id = p.id
      WHERE p.workspace_id = ${workspaceId}
        AND p.deleted_at IS NULL
        AND NOT (p.id = ANY(a.path))
        AND a.depth < 50
    )
    SELECT pp.level
    FROM page_permissions pp
    JOIN ancestors a ON pp.page_id = a.id
    WHERE pp.principal_id = ${userId}
      AND pp.principal_type = 'user'
      AND pp.workspace_id = ${workspaceId}
    ORDER BY CASE pp.level WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 END DESC
    LIMIT 1
  `);
  const rows = result.rows as Array<{ level: string }>;
  return (rows[0]?.level as PermissionLevel) ?? null;
}

async function getPageAncestorPermissionsBatch(
  db: Database,
  workspaceId: string,
  pageIds: string[],
  userId: string
): Promise<Map<string, PermissionLevel>> {
  const permissionsByPageId = new Map<string, PermissionLevel>();
  if (pageIds.length === 0) {
    return permissionsByPageId;
  }

  const pageIdList = sql.join(
    pageIds.map((id) => sql`${id}`),
    sql`, `
  );

  const result = await db.execute(sql`
    WITH RECURSIVE ancestors AS (
      SELECT id AS target_page_id, id, parent_page_id, ARRAY[id] AS path, 0 AS depth
      FROM pages
      WHERE id IN (${pageIdList})
        AND workspace_id = ${workspaceId}
        AND deleted_at IS NULL
      UNION ALL
      SELECT a.target_page_id, p.id, p.parent_page_id, a.path || p.id, a.depth + 1
      FROM pages p
      JOIN ancestors a ON a.parent_page_id = p.id
      WHERE p.workspace_id = ${workspaceId}
        AND p.deleted_at IS NULL
        AND NOT (p.id = ANY(a.path))
        AND a.depth < 50
    )
    SELECT DISTINCT ON (a.target_page_id) a.target_page_id, pp.level
    FROM page_permissions pp
    JOIN ancestors a ON pp.page_id = a.id
    WHERE pp.principal_id = ${userId}
      AND pp.principal_type = 'user'
      AND pp.workspace_id = ${workspaceId}
    ORDER BY a.target_page_id, CASE pp.level WHEN 'editor' THEN 2 WHEN 'viewer' THEN 1 END DESC
  `);

  const rows = result.rows as Array<{ target_page_id: string; level: string }>;
  for (const row of rows) {
    if (row.level === 'editor' || row.level === 'viewer') {
      permissionsByPageId.set(row.target_page_id, row.level);
    }
  }
  return permissionsByPageId;
}

async function getGrantedPagesAndDescendants(
  db: Database,
  workspaceId: string,
  userId: string
): Promise<Array<{ id: string; spaceId: string }>> {
  const result = await db.execute(sql`
    WITH RECURSIVE granted AS (
      SELECT p.id, p.space_id, ARRAY[p.id] AS path, 0 AS depth
      FROM page_permissions pp
      JOIN pages p ON p.id = pp.page_id
      WHERE pp.workspace_id = ${workspaceId}
        AND pp.principal_id = ${userId}
        AND pp.principal_type = 'user'
        AND p.workspace_id = ${workspaceId}
        AND p.deleted_at IS NULL
      UNION ALL
      SELECT child.id, child.space_id, g.path || child.id, g.depth + 1
      FROM pages child
      JOIN granted g ON child.parent_page_id = g.id
      WHERE child.workspace_id = ${workspaceId}
        AND child.deleted_at IS NULL
        AND NOT (child.id = ANY(g.path))
        AND g.depth < 50
    )
    SELECT DISTINCT id, space_id
    FROM granted
  `);
  const rows = result.rows as Array<{ id: string; space_id: string }>;
  return rows.map((row) => ({ id: row.id, spaceId: row.space_id }));
}

/**
 * Fetch the ordered ancestor chain (root-most first, immediate parent last)
 * for a page in a single recursive CTE query. Preserves the depth limit of 50,
 * `deleted_at IS NULL` filter, and cycle guard (`NOT (p.id = ANY(a.path))`).
 */
export async function getPageAncestors(
  db: Database,
  workspaceId: string,
  pageId: string,
  parentPageId?: string | null
): Promise<PageAncestor[]> {
  if (parentPageId === null || parentPageId === pageId) {
    return [];
  }

  const result =
    parentPageId !== undefined
      ? await db.execute(sql`
          WITH RECURSIVE ancestors AS (
            SELECT id, title, file_path, parent_page_id, ARRAY[${pageId}::uuid, id] AS path, 1 AS depth
            FROM pages
            WHERE id = ${parentPageId}
              AND workspace_id = ${workspaceId}
              AND deleted_at IS NULL
            UNION ALL
            SELECT p.id, p.title, p.file_path, p.parent_page_id, a.path || p.id, a.depth + 1
            FROM pages p
            JOIN ancestors a ON a.parent_page_id = p.id
            WHERE p.workspace_id = ${workspaceId}
              AND p.deleted_at IS NULL
              AND NOT (p.id = ANY(a.path))
              AND a.depth < 50
          )
          SELECT id, title, file_path, parent_page_id, depth
          FROM ancestors
          ORDER BY depth DESC
        `)
      : await db.execute(sql`
          WITH RECURSIVE ancestors AS (
            SELECT id, title, file_path, parent_page_id, ARRAY[id] AS path, 0 AS depth
            FROM pages
            WHERE id = ${pageId}
              AND workspace_id = ${workspaceId}
              AND deleted_at IS NULL
            UNION ALL
            SELECT p.id, p.title, p.file_path, p.parent_page_id, a.path || p.id, a.depth + 1
            FROM pages p
            JOIN ancestors a ON a.parent_page_id = p.id
            WHERE p.workspace_id = ${workspaceId}
              AND p.deleted_at IS NULL
              AND NOT (p.id = ANY(a.path))
              AND a.depth < 50
          )
          SELECT id, title, file_path, parent_page_id, depth
          FROM ancestors
          WHERE depth > 0
          ORDER BY depth DESC
        `);

  const rows = result.rows as Array<{
    id: string;
    title: string;
    file_path: string;
    parent_page_id: string | null;
    depth: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    filePath: row.file_path,
    parentPageId: row.parent_page_id,
    depth: Number(row.depth),
  }));
}

/**
 * Authorize access to a page and filter its pre-fetched root-to-parent
 * ancestors within an existing database transaction.
 *
 * Avoids workspace-wide `getUserAccessScope` / `getGrantedPagesAndDescendants`
 * scans by reusing the already-fetched space membership role and querying
 * `page_permissions` only for `[pageId, ...ancestorIds]` when needed.
 * Preserves downward permission inheritance along the ancestor chain.
 */
export async function authorizePageWithAncestors(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
    pageId: string;
    spaceVisibility: string | null | undefined;
    spaceRole: SpaceRole | null;
    ancestors: PageAncestor[];
    action: PageAction;
  }
): Promise<{
  effectiveLevel: EffectiveLevel;
  visibleAncestors: PageAncestor[];
}> {
  if (hasMinRole(input.userRole, 'admin')) {
    authorize('admin', input.action, 'Page', input.userRole);
    return { effectiveLevel: 'admin', visibleAncestors: input.ancestors };
  }

  const spaceVisibility = asVisibility(input.spaceVisibility);
  const spaceLevel = resolveEffectiveLevel({
    workspaceRole: input.userRole,
    spaceVisibility,
    spaceRole: input.spaceRole,
  });
  const hasFullSpaceAccess = canPerformAction(spaceLevel, 'view_page');

  // If space-level access is already 'editor', page_permissions (max 'editor')
  // cannot elevate effectiveLevel and all breadcrumbs in the space are visible.
  if (spaceLevel === 'editor') {
    authorize(spaceLevel, input.action, 'Page', input.userRole);
    return { effectiveLevel: spaceLevel, visibleAncestors: input.ancestors };
  }

  const candidatePageIds = [
    input.pageId,
    ...input.ancestors.map((anc) => anc.id),
  ];

  const permRows = await db
    .select({
      pageId: pagePermissions.pageId,
      level: pagePermissions.level,
    })
    .from(pagePermissions)
    .where(
      and(
        eq(pagePermissions.workspaceId, input.workspaceId),
        eq(pagePermissions.principalId, input.userId),
        eq(pagePermissions.principalType, 'user'),
        inArray(pagePermissions.pageId, candidatePageIds)
      )
    );

  let pageRole: PermissionLevel | null = null;
  const directGrantedIds = new Set<string>();
  for (const row of permRows) {
    directGrantedIds.add(row.pageId);
    if (row.level === 'editor') {
      pageRole = 'editor';
    } else if (row.level === 'viewer' && pageRole !== 'editor') {
      pageRole = 'viewer';
    }
  }

  const effectiveLevel = resolveEffectiveLevel({
    workspaceRole: input.userRole,
    spaceVisibility,
    spaceRole: input.spaceRole,
    pageRole,
  });

  authorize(effectiveLevel, input.action, 'Page', input.userRole);

  let visibleAncestors = input.ancestors;
  if (!hasFullSpaceAccess && input.ancestors.length > 0) {
    const firstGrantedIdx = input.ancestors.findIndex((anc) =>
      directGrantedIds.has(anc.id)
    );
    visibleAncestors =
      firstGrantedIdx === -1 ? [] : input.ancestors.slice(firstGrantedIdx);
  }

  return { effectiveLevel, visibleAncestors };
}

// ─── Authorization ─────────────────────────────────────────────────────────

function authorize(
  effectiveLevel: EffectiveLevel | null,
  action: PageAction,
  resourceLabel: 'Space' | 'Page',
  userRole?: WorkspaceRole
): asserts effectiveLevel is EffectiveLevel {
  // Return NOT_FOUND when the user has zero access to avoid leaking the
  // existence of private spaces or restricted pages.
  if (!effectiveLevel) {
    notFound(`${resourceLabel} not found`);
  }

  if (userRole === 'guest' && action === 'manage_sharing') {
    forbidden('Guests cannot manage sharing');
  }

  if (!canPerformAction(effectiveLevel, action)) {
    const messages: Record<PageAction, string> = {
      manage_sharing: 'Insufficient permissions to manage sharing',
      comment: 'Insufficient permissions to comment',
      view_page: 'Insufficient permissions to view pages',
      delete_page: 'Insufficient permissions to delete pages',
      edit_page: 'Insufficient permissions to edit pages',
    };
    forbidden(messages[action]);
  }
}

// ─── Scope / Listing Helpers ───────────────────────────────────────────────

export async function getUserAccessScope(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
  }
): Promise<UserAccessScope> {
  if (hasMinRole(input.userRole, 'admin')) {
    return {
      unrestricted: true,
      fullSpaceIds: new Set(),
      pageOnlySpaceIds: new Set(),
      accessibleSpaceIds: new Set(),
      grantedPageIds: new Set(),
      grantedPageIdsBySpace: new Map(),
      spaceRolesById: new Map(),
    };
  }

  const memberSpaceRows = await db
    .select({ spaceId: spaceMembers.spaceId, role: spaceMembers.role })
    .from(spaceMembers)
    .where(
      and(
        eq(spaceMembers.workspaceId, input.workspaceId),
        eq(spaceMembers.userId, input.userId)
      )
    );
  const openSpaceRows =
    input.userRole === 'member'
      ? await db
          .select({ id: spaces.id })
          .from(spaces)
          .where(
            and(
              eq(spaces.workspaceId, input.workspaceId),
              eq(spaces.visibility, 'open')
            )
          )
      : [];
  const grantedPages = await getGrantedPagesAndDescendants(
    db,
    input.workspaceId,
    input.userId
  );

  const fullSpaceIds = new Set<string>();
  const spaceRolesById = new Map<string, SpaceRole>();
  for (const row of openSpaceRows) {
    fullSpaceIds.add(row.id);
  }
  for (const row of memberSpaceRows) {
    fullSpaceIds.add(row.spaceId);
    spaceRolesById.set(row.spaceId, row.role as SpaceRole);
  }

  const grantedPageIds = new Set<string>();
  const grantedPageIdsBySpace = new Map<string, string[]>();
  const pageOnlySpaceIds = new Set<string>();

  for (const row of grantedPages) {
    grantedPageIds.add(row.id);
    const list = grantedPageIdsBySpace.get(row.spaceId);
    if (list) {
      list.push(row.id);
    } else {
      grantedPageIdsBySpace.set(row.spaceId, [row.id]);
    }
    if (!fullSpaceIds.has(row.spaceId)) {
      pageOnlySpaceIds.add(row.spaceId);
    }
  }

  const accessibleSpaceIds = new Set<string>([
    ...fullSpaceIds,
    ...pageOnlySpaceIds,
  ]);

  return {
    unrestricted: false,
    fullSpaceIds,
    pageOnlySpaceIds,
    accessibleSpaceIds,
    grantedPageIds,
    grantedPageIdsBySpace,
    spaceRolesById,
  };
}

export async function listAccessibleSpaces(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
  },
  precomputedScope?: UserAccessScope
): Promise<Array<typeof spaces.$inferSelect>> {
  const scope = precomputedScope ?? (await getUserAccessScope(db, input));

  if (scope.unrestricted) {
    return db
      .select()
      .from(spaces)
      .where(eq(spaces.workspaceId, input.workspaceId))
      .orderBy(spaces.sortOrder);
  }

  if (scope.accessibleSpaceIds.size === 0) {
    return [];
  }

  return db
    .select()
    .from(spaces)
    .where(
      and(
        eq(spaces.workspaceId, input.workspaceId),
        inArray(spaces.id, [...scope.accessibleSpaceIds])
      )
    )
    .orderBy(spaces.sortOrder);
}

/**
 * Builds a Drizzle SQL predicate that restricts `pages` queries to rows the
 * user is allowed to view (respecting private spaces and restricted guests).
 *
 * When `spaceId` and `requireSpaceAccess` are both provided, validates space
 * navigation access in the same transaction (throwing `NOT_FOUND` if the space
 * does not exist or the user lacks access) and avoids a redundant workspace-wide
 * scope lookup.
 */
export async function buildAccessiblePagesFilter(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
    spaceId?: string;
    requireSpaceAccess?: boolean;
  },
  precomputedScope?: UserAccessScope
): Promise<{ allowed: false } | { allowed: true; condition: SQL | null }> {
  if (input.spaceId && input.requireSpaceAccess) {
    const nav = await requireSpaceNavigationAccessInTx(db, {
      workspaceId: input.workspaceId,
      userId: input.userId,
      userRole: input.userRole,
      spaceId: input.spaceId,
    });

    if (nav.hasFullSpaceAccess) {
      return { allowed: true, condition: eq(pages.spaceId, input.spaceId) };
    }

    return {
      allowed: true,
      condition: and(
        eq(pages.spaceId, input.spaceId),
        inArray(pages.id, nav.grantedPageIds)
      )!,
    };
  }

  const scope = precomputedScope ?? (await getUserAccessScope(db, input));

  if (input.spaceId) {
    if (scope.unrestricted || scope.fullSpaceIds.has(input.spaceId)) {
      return { allowed: true, condition: eq(pages.spaceId, input.spaceId) };
    }
    const pageIds = scope.grantedPageIdsBySpace.get(input.spaceId);
    if (pageIds && pageIds.length > 0) {
      return {
        allowed: true,
        condition: and(
          eq(pages.spaceId, input.spaceId),
          inArray(pages.id, pageIds)
        )!,
      };
    }
    return { allowed: false };
  }

  if (scope.unrestricted) {
    return { allowed: true, condition: null };
  }

  const parts: SQL[] = [];
  if (scope.fullSpaceIds.size > 0) {
    parts.push(inArray(pages.spaceId, [...scope.fullSpaceIds]));
  }
  if (scope.grantedPageIds.size > 0) {
    parts.push(inArray(pages.id, [...scope.grantedPageIds]));
  }

  if (parts.length === 0) {
    return { allowed: false };
  }
  if (parts.length === 1) {
    return { allowed: true, condition: parts[0] };
  }
  return { allowed: true, condition: or(parts[0], parts[1])! };
}

async function requireSpaceNavigationAccessInTx(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
    spaceId: string;
  }
): Promise<{
  space: typeof spaces.$inferSelect;
  hasFullSpaceAccess: boolean;
  grantedPageIds: string[];
}> {
  const [space] = await db
    .select()
    .from(spaces)
    .where(
      and(
        eq(spaces.id, input.spaceId),
        eq(spaces.workspaceId, input.workspaceId)
      )
    );

  if (!space) {
    notFound('Space not found');
  }

  if (hasMinRole(input.userRole, 'admin')) {
    return { space, hasFullSpaceAccess: true, grantedPageIds: [] };
  }

  const spaceRole = await getSpaceRole(
    db,
    input.workspaceId,
    space.id,
    input.userId
  );
  const spaceLevel = resolveEffectiveLevel({
    workspaceRole: input.userRole,
    spaceVisibility: asVisibility(space.visibility),
    spaceRole,
  });

  if (canPerformAction(spaceLevel, 'view_page')) {
    return { space, hasFullSpaceAccess: true, grantedPageIds: [] };
  }

  const grantedPages = await getGrantedPagesAndDescendants(
    db,
    input.workspaceId,
    input.userId
  );
  const grantedPageIds = grantedPages
    .filter((row) => row.spaceId === space.id)
    .map((row) => row.id);

  if (grantedPageIds.length === 0) {
    notFound('Space not found');
  }

  return { space, hasFullSpaceAccess: false, grantedPageIds };
}

/**
 * Allows navigating to a space if the user has space-level view access OR
 * at least one explicitly shared page inside that space.
 */
export async function requireSpaceNavigationAccess(input: {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceRole;
  spaceId: string;
}): Promise<{
  space: typeof spaces.$inferSelect;
  hasFullSpaceAccess: boolean;
  grantedPageIds: string[];
}> {
  return withWorkspace(input.workspaceId, (db) =>
    requireSpaceNavigationAccessInTx(db, input)
  );
}

// ─── Public Action Authorization API ───────────────────────────────────────

export async function requireSpaceAccess(
  input: SpaceAccessInput
): Promise<AuthorizedSpace> {
  return withWorkspace(input.workspaceId, async (db) => {
    const [space] = await db
      .select()
      .from(spaces)
      .where(
        and(
          eq(spaces.id, input.spaceId),
          eq(spaces.workspaceId, input.workspaceId)
        )
      );

    if (!space) {
      notFound('Space not found');
    }

    // Admin shortcut — skip space membership lookup
    if (hasMinRole(input.userRole, 'admin')) {
      authorize('admin', input.action, 'Space', input.userRole);
      return { space, effectiveLevel: 'admin' };
    }

    const spaceRole = await getSpaceRole(
      db,
      input.workspaceId,
      input.spaceId,
      input.userId
    );

    const effectiveLevel = resolveEffectiveLevel({
      workspaceRole: input.userRole,
      spaceVisibility: asVisibility(space.visibility),
      spaceRole,
    });

    authorize(effectiveLevel, input.action, 'Space', input.userRole);
    return { space, effectiveLevel };
  });
}

export async function requirePageAccessById(
  input: PageAccessByIdInput
): Promise<AuthorizedPage> {
  return withWorkspace(input.workspaceId, async (db) => {
    const [row] = await db
      .select({ page: PAGE_METADATA_COLUMNS, space: spaces })
      .from(pages)
      .innerJoin(
        spaces,
        and(
          eq(pages.spaceId, spaces.id),
          eq(spaces.workspaceId, input.workspaceId)
        )
      )
      .where(
        and(
          eq(pages.id, input.pageId),
          eq(pages.workspaceId, input.workspaceId),
          isNull(pages.deletedAt)
        )
      );

    if (!row) {
      notFound('Page not found');
    }

    // Admin shortcut
    if (hasMinRole(input.userRole, 'admin')) {
      authorize('admin', input.action, 'Page', input.userRole);
      return { ...row, effectiveLevel: 'admin' };
    }

    const spaceVisibility = asVisibility(row.space.visibility);
    const baselineLevel = resolveEffectiveLevel({
      workspaceRole: input.userRole,
      spaceVisibility,
    });
    if (baselineLevel === 'editor') {
      authorize('editor', input.action, 'Page', input.userRole);
      return { ...row, effectiveLevel: 'editor' };
    }

    // Sequential awaits avoid uncoordinated concurrent queries on a shared pg.Client
    const spaceRole = await getSpaceRole(
      db,
      input.workspaceId,
      row.space.id,
      input.userId
    );
    const pageRole = await getPageAncestorPermission(
      db,
      input.workspaceId,
      input.pageId,
      input.userId
    );

    const effectiveLevel = resolveEffectiveLevel({
      workspaceRole: input.userRole,
      spaceVisibility,
      spaceRole,
      pageRole,
    });

    authorize(effectiveLevel, input.action, 'Page', input.userRole);
    return { ...row, effectiveLevel };
  });
}

export async function requirePageAccessByPath(
  input: PageAccessByPathInput
): Promise<AuthorizedPage> {
  return withWorkspace(input.workspaceId, async (db) => {
    const [row] = await db
      .select({ page: PAGE_METADATA_COLUMNS, space: spaces })
      .from(pages)
      .innerJoin(
        spaces,
        and(
          eq(pages.spaceId, spaces.id),
          eq(spaces.workspaceId, input.workspaceId)
        )
      )
      .where(
        and(
          eq(pages.filePath, input.filePath),
          eq(pages.workspaceId, input.workspaceId),
          isNull(pages.deletedAt)
        )
      );

    if (!row) {
      notFound('Page not found');
    }

    // Admin shortcut
    if (hasMinRole(input.userRole, 'admin')) {
      authorize('admin', input.action, 'Page', input.userRole);
      return { ...row, effectiveLevel: 'admin' };
    }

    const spaceVisibility = asVisibility(row.space.visibility);
    const baselineLevel = resolveEffectiveLevel({
      workspaceRole: input.userRole,
      spaceVisibility,
    });
    if (baselineLevel === 'editor') {
      authorize('editor', input.action, 'Page', input.userRole);
      return { ...row, effectiveLevel: 'editor' };
    }

    // Sequential awaits avoid uncoordinated concurrent queries on a shared pg.Client
    const spaceRole = await getSpaceRole(
      db,
      input.workspaceId,
      row.space.id,
      input.userId
    );
    const pageRole = await getPageAncestorPermission(
      db,
      input.workspaceId,
      row.page.id,
      input.userId
    );

    const effectiveLevel = resolveEffectiveLevel({
      workspaceRole: input.userRole,
      spaceVisibility,
      spaceRole,
      pageRole,
    });

    authorize(effectiveLevel, input.action, 'Page', input.userRole);
    return { ...row, effectiveLevel };
  });
}

export async function requirePageAccessByIds(input: {
  workspaceId: string;
  userId: string;
  userRole: WorkspaceRole;
  pageIds: string[];
  action: PageAction;
}): Promise<AuthorizedPage[]> {
  const uniquePageIds = [...new Set(input.pageIds)];
  if (uniquePageIds.length === 0) {
    return [];
  }

  return withWorkspace(input.workspaceId, async (db) => {
    const rows = await db
      .select({ page: PAGE_METADATA_COLUMNS, space: spaces })
      .from(pages)
      .innerJoin(
        spaces,
        and(
          eq(pages.spaceId, spaces.id),
          eq(spaces.workspaceId, input.workspaceId)
        )
      )
      .where(
        and(
          inArray(pages.id, uniquePageIds),
          eq(pages.workspaceId, input.workspaceId),
          isNull(pages.deletedAt)
        )
      );

    const rowsById = new Map(rows.map((row) => [row.page.id, row]));
    for (const pageId of uniquePageIds) {
      if (!rowsById.has(pageId)) {
        notFound('Page not found');
      }
    }

    // Admin shortcut
    if (hasMinRole(input.userRole, 'admin')) {
      authorize('admin', input.action, 'Page', input.userRole);
      return uniquePageIds.map((pageId) => ({
        ...rowsById.get(pageId)!,
        effectiveLevel: 'admin' as EffectiveLevel,
      }));
    }

    const baselineLevelsById = new Map<string, EffectiveLevel | null>();
    const pageIdsNeedingLookup: string[] = [];
    const spaceIdsNeedingLookup = new Set<string>();

    for (const pageId of uniquePageIds) {
      const row = rowsById.get(pageId)!;
      const baselineLevel = resolveEffectiveLevel({
        workspaceRole: input.userRole,
        spaceVisibility: asVisibility(row.space.visibility),
      });
      baselineLevelsById.set(pageId, baselineLevel);
      if (baselineLevel !== 'editor') {
        pageIdsNeedingLookup.push(pageId);
        spaceIdsNeedingLookup.add(row.space.id);
      }
    }

    const spaceRolesById = new Map<string, SpaceRole>();
    let pageRolesById = new Map<string, PermissionLevel>();

    if (pageIdsNeedingLookup.length > 0) {
      // Preload space roles and page ancestor permissions sequentially on the shared pg.Client
      const spaceIds = [...spaceIdsNeedingLookup];
      const spaceMemberRows = await db
        .select({ spaceId: spaceMembers.spaceId, role: spaceMembers.role })
        .from(spaceMembers)
        .where(
          and(
            eq(spaceMembers.workspaceId, input.workspaceId),
            eq(spaceMembers.userId, input.userId),
            inArray(spaceMembers.spaceId, spaceIds)
          )
        );
      for (const r of spaceMemberRows) {
        spaceRolesById.set(r.spaceId, r.role as SpaceRole);
      }
      pageRolesById = await getPageAncestorPermissionsBatch(
        db,
        input.workspaceId,
        pageIdsNeedingLookup,
        input.userId
      );
    }

    const results: AuthorizedPage[] = [];
    for (const pageId of uniquePageIds) {
      const row = rowsById.get(pageId)!;
      const baselineLevel = baselineLevelsById.get(pageId) ?? null;

      const effectiveLevel =
        baselineLevel === 'editor'
          ? 'editor'
          : resolveEffectiveLevel({
              workspaceRole: input.userRole,
              spaceVisibility: asVisibility(row.space.visibility),
              spaceRole: spaceRolesById.get(row.space.id) ?? null,
              pageRole: pageRolesById.get(pageId) ?? null,
            });

      authorize(effectiveLevel, input.action, 'Page', input.userRole);
      results.push({ ...row, effectiveLevel });
    }

    return results;
  });
}
