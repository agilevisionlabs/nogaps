import { cache } from 'react';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  adminDb,
  pages,
  spaces,
  spaceMembers,
  userStars,
  workspaces,
  workspaceMembers,
  type Database,
} from '@nogaps/db';
import {
  canPerformAction,
  hasMinRole,
  resolveEffectiveLevel,
} from '@nogaps/permissions';
import type {
  EffectiveLevel,
  SpaceRole,
  SpaceVisibility,
  WorkspaceRole,
} from '@nogaps/shared';
import {
  buildAccessiblePagesFilter,
  getUserAccessScope,
  listAccessibleSpaces,
  type UserAccessScope,
} from './access';

export interface SidebarWorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  storageBackend: string;
  role: WorkspaceRole;
  currentUserId: string;
  currentUser: {
    id: string;
    name: string | null;
    email: string;
  };
}

export interface SidebarPageItem {
  id: string;
  title: string;
  filePath: string;
  parentPageId: string | null;
  sortOrder: number;
  lastModifiedAt: Date | null;
}

export type SidebarSpaceItem = typeof spaces.$inferSelect & {
  effectiveLevel: EffectiveLevel | null;
  canEdit: boolean;
};

export interface SidebarBootstrapResult {
  spaces: SidebarSpaceItem[];
  pagesBySpaceId: Record<string, SidebarPageItem[]>;
  starredPageIds: string[];
}

/**
 * Per-render cached workspace + membership lookup for Server Components so
 * `[workspaceSlug]/layout.tsx` and child index routes share one DB lookup.
 */
export const getAuthorizedWorkspaceBySlug = cache(
  async (workspaceSlug: string, userId: string) => {
    const workspace = await adminDb.query.workspaces.findFirst({
      where: eq(workspaces.slug, workspaceSlug),
      columns: { id: true, name: true, slug: true, storageBackend: true },
    });

    if (!workspace) {
      return null;
    }

    const membership = await adminDb.query.workspaceMembers.findFirst({
      where: and(
        eq(workspaceMembers.workspaceId, workspace.id),
        eq(workspaceMembers.userId, userId)
      ),
      columns: { role: true },
    });

    if (!membership) {
      return null;
    }

    return {
      workspace,
      role: membership.role as WorkspaceRole,
    };
  }
);

/**
 * Loads all accessible spaces (with `effectiveLevel` and `canEdit`) and all
 * accessible page metadata grouped by `spaceId` within a single `withWorkspace`
 * RLS transaction using O(1) queries regardless of space count.
 */
export async function loadSidebarBootstrap(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
  }
): Promise<SidebarBootstrapResult> {
  const scope = await getUserAccessScope(db, input);
  const accessibleSpaces = await listAccessibleSpaces(db, input, scope);

  const enrichedSpaces: SidebarSpaceItem[] = accessibleSpaces.map((space) => {
    if (hasMinRole(input.userRole, 'admin')) {
      return {
        ...space,
        effectiveLevel: 'admin' as EffectiveLevel,
        canEdit: true,
      };
    }

    const effectiveLevel = resolveEffectiveLevel({
      workspaceRole: input.userRole,
      spaceVisibility: (space.visibility === 'private'
        ? 'private'
        : 'open') as SpaceVisibility,
      spaceRole: scope.spaceRolesById.get(space.id) ?? null,
    });

    return {
      ...space,
      effectiveLevel,
      canEdit: canPerformAction(effectiveLevel, 'edit_page'),
    };
  });

  const pagesBySpaceId: Record<string, SidebarPageItem[]> = {};
  for (const space of enrichedSpaces) {
    pagesBySpaceId[space.id] = [];
  }

  if (enrichedSpaces.length === 0) {
    return { spaces: enrichedSpaces, pagesBySpaceId, starredPageIds: [] };
  }

  const pageFilter = await buildAccessiblePagesFilter(db, input, scope);
  if (!pageFilter.allowed) {
    return { spaces: enrichedSpaces, pagesBySpaceId, starredPageIds: [] };
  }

  const conditions = [
    eq(pages.workspaceId, input.workspaceId),
    isNull(pages.deletedAt),
  ];
  if (pageFilter.condition) {
    conditions.push(pageFilter.condition);
  }

  const pageRows = await db
    .select({
      id: pages.id,
      spaceId: pages.spaceId,
      title: pages.title,
      filePath: pages.filePath,
      parentPageId: pages.parentPageId,
      sortOrder: pages.sortOrder,
      lastModifiedAt: pages.lastModifiedAt,
    })
    .from(pages)
    .where(and(...conditions))
    .orderBy(pages.sortOrder);

  const accessiblePageIds = new Set<string>();
  for (const row of pageRows) {
    const bucket = pagesBySpaceId[row.spaceId];
    if (bucket) {
      accessiblePageIds.add(row.id);
      bucket.push({
        id: row.id,
        title: row.title,
        filePath: row.filePath,
        parentPageId: row.parentPageId,
        sortOrder: row.sortOrder,
        lastModifiedAt: row.lastModifiedAt,
      });
    }
  }

  if (accessiblePageIds.size === 0) {
    return { spaces: enrichedSpaces, pagesBySpaceId, starredPageIds: [] };
  }

  const starRows = await db
    .select({
      pageId: userStars.pageId,
    })
    .from(userStars)
    .where(
      and(
        eq(userStars.workspaceId, input.workspaceId),
        eq(userStars.userId, input.userId)
      )
    )
    .orderBy(asc(userStars.sortOrder), asc(userStars.createdAt));

  const starredPageIds = starRows
    .map((row) => row.pageId)
    .filter((pageId) => accessiblePageIds.has(pageId));

  return { spaces: enrichedSpaces, pagesBySpaceId, starredPageIds };
}

/**
 * Queries the first accessible page in a space, prioritizing root pages
 * (`parent_page_id IS NULL`) ordered by `sort_order ASC`.
 */
export async function getFirstAccessiblePageInSpace(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
    spaceId: string;
  },
  precomputedScope?: UserAccessScope
): Promise<{ id: string; filePath: string } | null> {
  const pageFilter = await buildAccessiblePagesFilter(
    db,
    input,
    precomputedScope
  );
  if (!pageFilter.allowed) {
    return null;
  }

  const conditions = [
    eq(pages.workspaceId, input.workspaceId),
    isNull(pages.deletedAt),
  ];
  if (pageFilter.condition) {
    conditions.push(pageFilter.condition);
  }

  const [firstPage] = await db
    .select({
      id: pages.id,
      filePath: pages.filePath,
    })
    .from(pages)
    .where(and(...conditions))
    .orderBy(
      sql`CASE WHEN ${pages.parentPageId} IS NULL THEN 0 ELSE 1 END`,
      pages.sortOrder
    )
    .limit(1);

  return firstPage ?? null;
}

/**
 * Resolves a space by slug and checks navigation access + first accessible page
 * inside a single `withWorkspace` RLS transaction for server-side redirects.
 */
export async function loadSpaceIndexState(
  db: Database,
  input: {
    workspaceId: string;
    userId: string;
    userRole: WorkspaceRole;
    spaceSlug: string;
  }
): Promise<
  | { found: false }
  | {
      found: true;
      space: typeof spaces.$inferSelect;
      canEdit: boolean;
      firstPage: { id: string; filePath: string } | null;
    }
> {
  const [space] = await db
    .select()
    .from(spaces)
    .where(
      and(
        eq(spaces.workspaceId, input.workspaceId),
        eq(spaces.slug, input.spaceSlug)
      )
    )
    .limit(1);

  if (!space) {
    return { found: false };
  }

  if (hasMinRole(input.userRole, 'admin')) {
    const [firstPage] = await db
      .select({ id: pages.id, filePath: pages.filePath })
      .from(pages)
      .where(
        and(
          eq(pages.workspaceId, input.workspaceId),
          eq(pages.spaceId, space.id),
          isNull(pages.deletedAt)
        )
      )
      .orderBy(
        sql`CASE WHEN ${pages.parentPageId} IS NULL THEN 0 ELSE 1 END`,
        pages.sortOrder
      )
      .limit(1);

    return {
      found: true,
      space,
      canEdit: true,
      firstPage: firstPage ?? null,
    };
  }

  const [memberRow] = await db
    .select({ role: spaceMembers.role })
    .from(spaceMembers)
    .where(
      and(
        eq(spaceMembers.workspaceId, input.workspaceId),
        eq(spaceMembers.spaceId, space.id),
        eq(spaceMembers.userId, input.userId)
      )
    )
    .limit(1);

  const spaceRole = (memberRow?.role as SpaceRole | undefined) ?? null;
  const effectiveLevel = resolveEffectiveLevel({
    workspaceRole: input.userRole,
    spaceVisibility: (space.visibility === 'private'
      ? 'private'
      : 'open') as SpaceVisibility,
    spaceRole,
  });
  const canEdit = canPerformAction(effectiveLevel, 'edit_page');

  if (canPerformAction(effectiveLevel, 'view_page')) {
    const [firstPage] = await db
      .select({ id: pages.id, filePath: pages.filePath })
      .from(pages)
      .where(
        and(
          eq(pages.workspaceId, input.workspaceId),
          eq(pages.spaceId, space.id),
          isNull(pages.deletedAt)
        )
      )
      .orderBy(
        sql`CASE WHEN ${pages.parentPageId} IS NULL THEN 0 ELSE 1 END`,
        pages.sortOrder
      )
      .limit(1);

    return {
      found: true,
      space,
      canEdit,
      firstPage: firstPage ?? null,
    };
  }

  // User lacks space-level view access; check for page-only grants in this space
  const scope = await getUserAccessScope(db, {
    workspaceId: input.workspaceId,
    userId: input.userId,
    userRole: input.userRole,
  });
  const grantedPageIds = scope.grantedPageIdsBySpace.get(space.id) ?? [];

  if (grantedPageIds.length === 0) {
    return { found: false };
  }

  const [firstPage] = await db
    .select({ id: pages.id, filePath: pages.filePath })
    .from(pages)
    .where(
      and(
        eq(pages.workspaceId, input.workspaceId),
        eq(pages.spaceId, space.id),
        isNull(pages.deletedAt),
        inArray(pages.id, grantedPageIds)
      )
    )
    .orderBy(
      sql`CASE WHEN ${pages.parentPageId} IS NULL THEN 0 ELSE 1 END`,
      pages.sortOrder
    )
    .limit(1);

  return {
    found: true,
    space,
    canEdit,
    firstPage: firstPage ?? null,
  };
}

export function toPageUrlPath(filePath: string, spaceSlug: string): string {
  const prefix = `${spaceSlug}/`;
  const withoutSpace = filePath.startsWith(prefix)
    ? filePath.slice(prefix.length)
    : filePath;
  return withoutSpace.replace(/\.md$/, '');
}
