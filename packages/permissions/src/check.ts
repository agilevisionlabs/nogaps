import type {
  WorkspaceRole,
  SpaceRole,
  SpaceVisibility,
  PermissionLevel,
  EffectiveLevel,
} from '@nogaps/shared';

// ─── Role / Level Hierarchies ──────────────────────────────────────────────

const ROLE_HIERARCHY: Record<WorkspaceRole, number> = {
  owner: 4,
  admin: 3,
  member: 2,
  guest: 1,
};

const LEVEL_HIERARCHY: Record<EffectiveLevel, number> = {
  admin: 3,
  editor: 2,
  viewer: 1,
};

// ─── Role Helpers ──────────────────────────────────────────────────────────

export function hasMinRole(
  userRole: WorkspaceRole,
  requiredRole: WorkspaceRole
): boolean {
  return ROLE_HIERARCHY[userRole] >= ROLE_HIERARCHY[requiredRole];
}

/**
 * Map a workspace role + space visibility to its baseline effective level.
 *
 * - owner / admin: always 'admin' on both open and private spaces
 * - member: 'editor' on open spaces, null (no default access) on private spaces
 * - guest: null (no default access — must be explicitly granted via space_members or page_permissions)
 */
export function workspaceRoleToLevel(
  role: WorkspaceRole,
  spaceVisibility: SpaceVisibility = 'open'
): EffectiveLevel | null {
  if (hasMinRole(role, 'admin')) return 'admin';
  if (role === 'member') {
    return spaceVisibility === 'private' ? null : 'editor';
  }
  return null;
}

// ─── Effective Level Resolution ────────────────────────────────────────────

/**
 * Resolve the effective permission level across workspace role, space
 * visibility, explicit space membership, and page-level grants.
 *
 * Returns `null` when the user has no access to the target space/page.
 */
export function resolveEffectiveLevel(params: {
  workspaceRole: WorkspaceRole;
  spaceVisibility?: SpaceVisibility | null;
  spaceRole?: SpaceRole | null;
  pageRole?: PermissionLevel | null;
}): EffectiveLevel | null {
  const visibility: SpaceVisibility =
    params.spaceVisibility === 'private' ? 'private' : 'open';
  let level = workspaceRoleToLevel(params.workspaceRole, visibility);

  if (params.spaceRole) {
    level = maxLevel(level, params.spaceRole as EffectiveLevel);
  }

  if (params.pageRole) {
    level = maxLevel(level, params.pageRole as EffectiveLevel);
  }

  return level;
}

function maxLevel(a: EffectiveLevel | null, b: EffectiveLevel): EffectiveLevel {
  if (!a) return b;
  return LEVEL_HIERARCHY[a] >= LEVEL_HIERARCHY[b] ? a : b;
}

// ─── Action Authorization ──────────────────────────────────────────────────

export type Action =
  | 'manage_members'
  | 'create_space'
  | 'delete_space'
  | 'create_page'
  | 'edit_page'
  | 'delete_page'
  | 'manage_sharing'
  | 'view_page'
  | 'comment'
  | 'manage_api_keys'
  | 'manage_webhooks';

const ACTION_REQUIRED_LEVEL: Record<Action, EffectiveLevel> = {
  manage_members: 'admin',
  create_space: 'admin',
  delete_space: 'admin',
  create_page: 'editor',
  edit_page: 'editor',
  delete_page: 'editor',
  manage_sharing: 'editor',
  view_page: 'viewer',
  comment: 'viewer',
  manage_api_keys: 'admin',
  manage_webhooks: 'admin',
};

export function canPerformAction(
  level: EffectiveLevel | null,
  action: Action
): boolean {
  if (!level) return false;
  const required = ACTION_REQUIRED_LEVEL[action];
  if (!required) return false;
  return LEVEL_HIERARCHY[level] >= LEVEL_HIERARCHY[required];
}

/**
 * Restricted guests cannot manage sharing or invite other principals even if
 * granted editor access on a private space or page.
 */
export function canManageSharing(
  workspaceRole: WorkspaceRole,
  effectiveLevel: EffectiveLevel | null
): boolean {
  if (workspaceRole === 'guest') return false;
  return canPerformAction(effectiveLevel, 'manage_sharing');
}

/**
 * Public publishing exposes pages to the unauthenticated internet and is
 * restricted to workspace admins and owners.
 */
export function canPublishPage(workspaceRole: WorkspaceRole): boolean {
  return hasMinRole(workspaceRole, 'admin');
}
