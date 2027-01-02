import {
  and,
  eq,
  isNull,
  pages,
  spaceMembers,
  spaces,
  sql,
  workspaceMembers,
  type Database,
} from '@nogaps/db';
import {
  canPerformAction,
  hasMinRole,
  resolveEffectiveLevel,
  workspaceRoleToLevel,
} from '@nogaps/permissions';
import type {
  PermissionLevel,
  SpaceRole,
  SpaceVisibility,
  WorkspaceRole,
} from '@nogaps/shared';

/**
 * Authorize whether a user may edit a collaborative document inside an active
 * RLS-scoped `withWorkspace` transaction.
 *
 * Query budget on the shared `pg.Client` (always strictly sequential, never `Promise.all`):
 * 1. Joined workspace membership + active non-deleted page + parent space lookup
 *    (returns immediately for missing rows, workspace admins/owners, and open-space members).
 * 2. Sequential `space_members` lookup (returns immediately when space role grants `edit_page`).
 * 3. Single `WITH RECURSIVE ancestors` CTE joined with `page_permissions` (up to depth 50,
 *    with cycle detection and `deleted_at IS NULL` filtering).
 */
export async function authorizeCollabDocumentEdit(
  db: Database,
  params: {
    workspaceId: string;
    userId: string;
    pagePath: string;
  }
): Promise<boolean> {
  const { workspaceId, userId, pagePath } = params;

  // Query 1: Load workspace membership, active non-deleted page, and parent space together.
  const [target] = await db
    .select({
      workspaceRole: workspaceMembers.role,
      pageId: pages.id,
      spaceId: spaces.id,
      spaceVisibility: spaces.visibility,
    })
    .from(workspaceMembers)
    .innerJoin(
      pages,
      and(
        eq(pages.workspaceId, workspaceMembers.workspaceId),
        eq(pages.filePath, pagePath),
        isNull(pages.deletedAt)
      )
    )
    .innerJoin(
      spaces,
      and(
        eq(spaces.id, pages.spaceId),
        eq(spaces.workspaceId, pages.workspaceId)
      )
    )
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId)
      )
    )
    .limit(1);

  if (!target) {
    return false;
  }

  const userRole = target.workspaceRole as WorkspaceRole;
  const spaceVisibility: SpaceVisibility =
    target.spaceVisibility === 'private' ? 'private' : 'open';

  if (
    hasMinRole(userRole, 'admin') ||
    canPerformAction(
      workspaceRoleToLevel(userRole, spaceVisibility),
      'edit_page'
    )
  ) {
    return true;
  }

  // Query 2: Sequential space_members lookup on the shared pg.Client.
  const [spaceMember] = await db
    .select({ role: spaceMembers.role })
    .from(spaceMembers)
    .where(
      and(
        eq(spaceMembers.workspaceId, workspaceId),
        eq(spaceMembers.spaceId, target.spaceId),
        eq(spaceMembers.userId, userId)
      )
    )
    .limit(1);

  const spaceRole = (spaceMember?.role as SpaceRole | undefined) ?? null;
  const spaceLevel = resolveEffectiveLevel({
    workspaceRole: userRole,
    spaceVisibility,
    spaceRole,
  });

  if (canPerformAction(spaceLevel, 'edit_page')) {
    return true;
  }

  // Query 3: Resolve highest inherited page_permissions grant across the page and up to 50 ancestors.
  const result = await db.execute(sql`
    WITH RECURSIVE ancestors AS (
      SELECT id, parent_page_id, ARRAY[id] AS path, 0 AS depth
      FROM pages
      WHERE id = ${target.pageId}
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
  const rawLevel = rows[0]?.level;
  const pageRole: PermissionLevel | null =
    rawLevel === 'editor' || rawLevel === 'viewer' ? rawLevel : null;

  const effectiveLevel = resolveEffectiveLevel({
    workspaceRole: userRole,
    spaceVisibility,
    spaceRole,
    pageRole,
  });

  return canPerformAction(effectiveLevel, 'edit_page');
}
