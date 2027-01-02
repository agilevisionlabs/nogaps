---
title: Permissions and Roles
parent: User Guides
nav_order: 6
description: Understand workspace roles (owner, admin, member, guest), open and private spaces, recursive page-permission inheritance, and guest restrictions.
---

# Permissions and Roles

NoGaps enforces multi-tenant access control across workspaces, spaces, and individual pages. This guide explains the four workspace roles, how effective permissions are calculated across open and private spaces, how page permissions inherit down a page tree, and what restrictions apply to guests.

> Looking to share pages with teammates, create expiring links, or publish to the public web? See the [Publishing and Sharing](./publishing-and-sharing.md) guide.

## Workspace Roles

Every user in a workspace holds one of four roles, ordered from highest to lowest privilege:

| Role     | Rank | Default Access Summary                                                                                                                                                                                                                                      |
| -------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `owner`  | 4    | Full `admin` access across all open and private spaces, workspace settings, members, API keys, webhooks, and public publishing.                                                                                                                             |
| `admin`  | 3    | Full `admin` access across all open and private spaces, member invitations, API keys, webhooks, and public publishing.                                                                                                                                      |
| `member` | 2    | Default `editor` access on all **open** spaces; no default access on **private** spaces unless explicitly granted. Can manage sharing on pages where they have `editor` access, but cannot publish pages publicly or invite new workspace members by email. |
| `guest`  | 1    | No default access to any space (open or private). Must be explicitly granted space or page access, and is subject to strict [guest restrictions](#guest-restrictions).                                                                                      |

![Members settings showing workspace roles and pending invitations](/assets/screenshots/members-settings.png)

## Effective Permission Levels & Capability Matrix

When NoGaps authorizes an action on a space or page, it resolves the user's **effective permission level**: `admin` (highest), `editor`, `viewer`, or `null` (no access).

Each action requires a minimum effective level. Having a higher level grants all capabilities of lower levels:

| Action            | Required Level | `viewer` | `editor` | `admin` | Notes                                                                                                                                  |
| ----------------- | -------------- | :------: | :------: | :-----: | -------------------------------------------------------------------------------------------------------------------------------------- |
| `view_page`       | `viewer`       |   Yes    |   Yes    |   Yes   | View page content and accessible ancestors.                                                                                            |
| `comment`         | `viewer`       |   Yes    |   Yes    |   Yes   | Read and post comments on the page.                                                                                                    |
| `create_page`     | `editor`       |    No    |   Yes    |   Yes   | Create new pages in a space.                                                                                                           |
| `edit_page`       | `editor`       |    No    |   Yes    |   Yes   | Edit page content and metadata.                                                                                                        |
| `delete_page`     | `editor`       |    No    |   Yes    |   Yes   | Soft-delete pages.                                                                                                                     |
| `manage_sharing`  | `editor`       |    No    |  Yes\*   |   Yes   | Manage page permissions and private share links. \*Blocked for `guest` users even with `editor` effective access (`canManageSharing`). |
| `manage_members`  | `admin`        |    No    |    No    |   Yes   | Invite, update, and remove workspace members.                                                                                          |
| `create_space`    | `admin`        |    No    |    No    |   Yes   | Create new spaces in the workspace.                                                                                                    |
| `delete_space`    | `admin`        |    No    |    No    |   Yes   | Delete spaces from the workspace.                                                                                                      |
| `manage_api_keys` | `admin`        |    No    |    No    |   Yes   | Create and revoke workspace API keys.                                                                                                  |
| `manage_webhooks` | `admin`        |    No    |    No    |   Yes   | Configure and manage workspace webhooks.                                                                                               |

### Special Role-Gated Capabilities

Two sharing capabilities also check the user's **workspace role** directly, regardless of space or page grants:

| Capability                                   | Rule                                                                 | `guest` |   `member`   | `admin` | `owner` |
| -------------------------------------------- | -------------------------------------------------------------------- | :-----: | :----------: | :-----: | :-----: |
| **Manage sharing** (`canManageSharing`)      | Requires non-guest role **and** effective level `editor` or `admin`. |  Never  | If `editor`+ |   Yes   |   Yes   |
| **Publish page publicly** (`canPublishPage`) | Requires workspace role `admin` or `owner`.                          |  Never  |    Never     |   Yes   |   Yes   |

## Space Visibility & Effective Level Resolution

Spaces in NoGaps have one of two visibility settings: **`open`** (default) or **`private`**.

### Baseline Access by Workspace Role

NoGaps first computes a baseline effective level from the user's workspace role and the space's visibility (`workspaceRoleToLevel`):

| Workspace Role | Open Space (`open`)        | Private Space (`private`)  |
| -------------- | -------------------------- | -------------------------- |
| `owner`        | `admin`                    | `admin`                    |
| `admin`        | `admin`                    | `admin`                    |
| `member`       | `editor`                   | No default access (`null`) |
| `guest`        | No default access (`null`) | No default access (`null`) |

### Resolving the Highest Effective Level

NoGaps then resolves the final effective level (`resolveEffectiveLevel`) by taking the **highest** level across three sources:

1. **Workspace baseline** — derived from workspace role and space visibility.
2. **Explicit space membership (`spaceRole`)** — an explicit grant on the space (`admin`, `editor`, or `viewer`).
3. **Page-level permission (`pageRole`)** — a direct or inherited grant on the page (`editor` or `viewer`).

Permissions are strictly **additive**:

- A lower space or page grant never downgrades a higher workspace or space level. For example, a `member` already has `editor` access in an open space; adding a `viewer` page grant keeps their effective level at `editor`.
- An `owner` or `admin` always resolves to `admin` across every space and page in the workspace.
- If none of the three sources provides a level, the effective level is `null` (no access).

## Recursive Page-Permission Inheritance

Page-level grants (`editor` or `viewer`) automatically inherit **downward** through the page hierarchy:

- When authorizing access to a page, NoGaps walks up the page's ancestor chain (ignoring soft-deleted pages) up to a maximum depth of **50 levels**, with cycle protection.
- When listing accessible pages for a restricted user, NoGaps walks downward from every directly granted page to all non-deleted descendants up to **50 levels** deep.
- If a user has multiple grants along the same ancestor chain, **`editor` always takes precedence over `viewer`** regardless of which grant is closer to the target page.

### Page-Tree Inheritance Example

Consider a private space where a `member` (or `guest`) has **no space-level membership**, and receives two page grants:

```text
Private Space: Product Strategy (no space membership)
├── Confidential Roadmap          (no grant)           -> Effective: none (NOT_FOUND)
└── Q3 Launch Plan                [viewer grant]       -> Effective: viewer
    ├── Launch Checklist          (inherited)          -> Effective: viewer
    └── Engineering Spec          [editor grant]       -> Effective: editor
        ├── API Contract          (inherited)          -> Effective: editor
        │   └── Error Codes       [viewer grant]       -> Effective: editor (editor wins over viewer)
        └── ... (up to depth 50)  (inherited)          -> Effective: editor
```

Key takeaways from this example:

- **Confidential Roadmap** is inaccessible because neither it nor any ancestor has a grant.
- **Launch Checklist** inherits `viewer` from **Q3 Launch Plan**.
- **Engineering Spec** and **API Contract** resolve to `editor` because `editor` takes precedence over the `viewer` grant on **Q3 Launch Plan**.
- **Error Codes** still resolves to `editor` even with a direct `viewer` grant, because `editor` from **Engineering Spec** is higher in the level hierarchy (`editor` > `viewer`).
- Inheritance continues down the tree up to depth **50** from the granted page.

## Existence Hiding & Breadcrumb Filtering

NoGaps protects private spaces and restricted page titles from unauthorized discovery in two ways:

### `NOT_FOUND` Existence Hiding

- When a user has **no access** to a space or page (`effectiveLevel === null`), NoGaps returns `NOT_FOUND` (`Space not found` or `Page not found`) rather than `FORBIDDEN`. This prevents unauthorized users from probing whether a private space or page exists.
- When a user **can access** the resource (e.g., as a `viewer`) but attempts an action they are not permitted to perform (such as `edit_page`, `delete_page`, or `manage_sharing`), NoGaps returns `FORBIDDEN` with a specific permission error.

### Breadcrumb Ancestor Filtering

When a user accesses a page in a space where they do **not** have full space-level view access (for example, a `guest` or a `member` granted a nested page inside a private space):

- NoGaps filters the page's breadcrumb trail so that only ancestors starting from the **first ancestor with a direct grant** are shown.
- Ungranted parent pages above that grant root are omitted from breadcrumbs so their titles and paths are never leaked.

Using the tree from the previous example, if a user were granted access **only** to `Engineering Spec` (with no grant on `Q3 Launch Plan`):

- Viewing `API Contract` shows the breadcrumb `Engineering Spec / API Contract`.
- `Q3 Launch Plan` is hidden from the breadcrumb trail.

Users who have full space access (`owner`, `admin`, `member` in an open space, or anyone with explicit space membership) see the complete ancestor breadcrumb trail.

## Guest Restrictions

The `guest` workspace role is designed for external or tightly scoped collaborators. Even if a guest is explicitly granted `editor` access on a private space or page, the following restrictions are enforced:

1. **No default space access** — Guests cannot view open or private spaces unless explicitly added to `space_members` or granted a page via `page_permissions`.
2. **Cannot manage sharing** — Guests are blocked from viewing, creating, or deleting page permissions and share links (`FORBIDDEN: Guests cannot manage sharing`), even on pages where they have `editor` access.
3. **Cannot list workspace members** — Requests to list workspace members are rejected with `FORBIDDEN` (`Guests cannot list workspace members`).
4. **Cannot export workspaces or spaces** — Attempting to export a workspace (`/api/export/workspace/[workspaceId]`) or a space (`/api/export/space/[spaceId]`) returns **HTTP 403**.
5. **Read-only MCP access** — Guest API keys authenticating against the MCP server (`/api/mcp`) are restricted to the read-only scope `['nogaps:read']` instead of `['nogaps:read', 'nogaps:write']`, blocking all MCP write operations.

---

**Next:** Learn how to grant page access, create password-protected or expiring links, and publish pages to the web in [Publishing and Sharing](./publishing-and-sharing.md).
