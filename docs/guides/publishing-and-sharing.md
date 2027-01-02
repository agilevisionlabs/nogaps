---
title: Publishing and Sharing
parent: User Guides
nav_order: 7
description: Grant workspace member access, send email invites, create expiring password-protected share links, and publish pages to SEO-ready public URLs.
---

# Publishing and Sharing

NoGaps provides three ways to share a page depending on your audience:

1. **Workspace member grants & email invites** — Collaborate directly inside NoGaps with `viewer` or `editor` permissions.
2. **Private share links (`/pub/link/[token]`)** — Share a read-only page externally with optional password protection and automatic expiration.
3. **Public web publishing (`/pub/[workspaceSlug]/[spaceSlug]/[pagePath]`)** — Publish a single page to a clean, cached, SEO-ready URL on the public internet.

> Need details on workspace roles, space visibility, page inheritance, or guest blocks? See the [Permissions and Roles](./permissions-and-roles.md) guide.

## Who Can Share and Publish

Sharing controls are accessed from the **Share** button in the page header:

| Action                                                                  | Allowed Roles & Access                                                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Grant or revoke page access for existing workspace members              | Non-guest users with `editor` or `admin` effective level on the page. |
| Create, list, copy, or delete private share links (`/pub/link/[token]`) | Non-guest users with `editor` or `admin` effective level on the page. |
| Invite new collaborators by email from the Share dialog                 | Workspace `admin` and `owner` only.                                   |
| Publish or unpublish pages publicly (**Make public** tab)               | Workspace `admin` and `owner` only.                                   |

Users with the `guest` workspace role cannot manage sharing or invitations, even if they hold `editor` access on a page. See [Guest Restrictions](./permissions-and-roles.md#guest-restrictions).

## Sharing with Workspace Members & Email Invites

Open **Share** on any page to manage collaborators under the **Share** tab's **Invite people** section.

![Share page dialog showing collaborator permissions and private share links](/assets/screenshots/share-dialog.png)

### Granting Access to Existing Workspace Members

1. Select a workspace member from the **Select a person...** dropdown (members who already have a direct page grant are excluded from the picker).
2. Choose a permission level:
   - **Viewer (read & comment)** — Can view the page and post comments.
   - **Editor** — Can edit, delete, and (for non-guests) manage sharing on the page.
3. Click **Add**.

You can change a collaborator's level inline or remove their direct page grant at any time. Remember that page grants inherit downward to descendant pages up to depth 50 (see [Recursive Page-Permission Inheritance](./permissions-and-roles.md#recursive-page-permission-inheritance)).

### Inviting New Collaborators by Email (Admins & Owners Only)

Workspace `admin` and `owner` users can invite people who are not yet in the workspace directly from the **Share** tab:

- Click **Invite someone new by email** (shown automatically when no unadded workspace members remain).
- Enter the collaborator's email address, select **Viewer (read & comment)** or **Editor**, and click **Send invite**.
- NoGaps creates a workspace invitation with the `member` workspace role attached to the target page and permission level, and generates a shareable `/invite/[token]` link valid for **7 days**.
- If a pending invitation already exists for that email address, NoGaps displays a conflict prompt allowing you to **Replace existing invite** (generating a new link attached to the current page and level) or manage invitations in workspace settings.
- Pending page invitations appear alongside current collaborators with controls to **Copy invite link** or **Revoke invite**.

Non-admin members cannot send email invitations; when all current workspace members already have access, the dialog directs them to ask a workspace admin for new member invitations or to use a **Share link** for external read-only sharing.

## Private Share Links (`/pub/link/[token]`)

Private share links give external reviewers read-only access to a single page without requiring a NoGaps account.

### Creating a Private Share Link

Under the **Share** tab's **Share link** section:

1. _(Optional)_ Enter a password in **Optional password** (**minimum 10 characters**, maximum 128 characters).
2. _(Optional)_ Select an **Expiration** preset:
   - **No expiration**
   - **24 hours** (`24h`)
   - **7 days** (`7d`)
   - **30 days** (`30d`)
3. Click **Copy share link** (or **Create protected link** when a password or expiration preset is selected).

NoGaps generates a random 256-bit hex token and copies the `/pub/link/[token]` URL to your clipboard. If you click **Copy share link** without setting a password or expiration and a share link already exists for the page, NoGaps copies the latest existing link.

### Managing & Revoking Active Links

All active private links for the page are listed under **Active share links**, displaying creation dates along with **Password** and **Expires / Expired** badges. You can copy any link again or delete it to revoke external access immediately.

### Security, Cookies, and Rules

- **Password hashing & indexing mutual exclusion**: Passwords are hashed server-side and are never stored or returned in plaintext. Password-protected links **cannot** have `allowIndexing` enabled — attempting to combine a password with search indexing is rejected (`Password-protected links cannot allow search indexing`).
- **Signed unlock cookies**: When a visitor unlocks a password-protected link, NoGaps issues an `HttpOnly`, `SameSite=Lax` (and `Secure` in production) HS256-signed JWT cookie named `nogaps_pub_unlock`. The cookie is path-scoped to that specific link, lasts **1 hour** (`3600` seconds), and binds to a hash version of the link's password so any password change invalidates existing unlock cookies.
- **Expiration**: Requests to an expired link are rejected with `FORBIDDEN` (`This share link has expired`).
- **Privacy & caching headers**: Private share links are always served with `Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`.
- **Single-page scope**: Public share link rendering supports single pages (`scope: 'page'`); space share links are not supported for public rendering.

### Rate Limits

Public lookup and password verification endpoints enforce sliding-window rate limits (returning `TOO_MANY_REQUESTS` when exceeded):

| Endpoint Scope                          | Limit            | Window     | Keyed By                                  |
| --------------------------------------- | ---------------- | ---------- | ----------------------------------------- |
| Public link / slug lookup (global)      | **240 requests** | 5 minutes  | Client IP (per scope: `token` or `slug`)  |
| Public link / slug lookup (per target)  | **120 requests** | 5 minutes  | Client IP + target (`token` or `slug`)    |
| Password verification (per IP & target) | **10 attempts**  | 15 minutes | Client IP + target (`token` or `slug`)    |
| Password verification (per target)      | **50 attempts**  | 15 minutes | Target (`token` or `slug`) across all IPs |

## Public Publishing (`/pub/[workspaceSlug]/[spaceSlug]/[pagePath]`)

Workspace `admin` and `owner` users see a second **Make public** tab inside the Share dialog. Publishing exposes a single page at a clean, permanent URL on the public internet:

```text
https://<your-domain>/pub/<workspaceSlug>/<spaceSlug>/<pagePath>
```

> Only single-page publishing (`scope: 'page'`) is supported; publishing an entire space is not supported.

### Publishing and Unpublishing Workflow

1. Open **Share** on the target page and switch to the **Make public** tab.
2. Preview the public URL derived from the workspace slug, space slug, and page file path (with `.md` stripped).
3. Click **Publish**. NoGaps creates a published link (`mode: 'published'`, `scope: 'page'`) with `allowIndexing: true` and triggers on-demand revalidation for the page's published path.
4. Once published, you can copy the public URL or click **Unpublish** (with confirmation) to delete the published link and revalidate the route so the page is removed from public access.

![Share dialog Make public tab showing a published page URL and Unpublish button](/assets/screenshots/share-public-tab.png)

### Published Reader Experience

Published pages render in a clean, distraction-free reader view at `/pub/<workspaceSlug>/<spaceSlug>/<pagePath>` with:

- A sticky top bar displaying the workspace name, accessible breadcrumb trail, **Copy link** button, and **Print** button (with dedicated print styles)
- Page metadata showing the last-updated date, authors, and estimated reading time
- A sticky **On this page** outline rail on desktop (and collapsible disclosure on mobile) for pages with two or more headings
- Syntax-highlighted code blocks with language labels and copy buttons, plus hoverable section anchor links

![Published public page showing the clean reader layout, metadata, and top utility bar](/assets/screenshots/published-page.png)

### Caching and 60-Second ISR

Published pages served at `/pub/[workspaceSlug]/[spaceSlug]/[pagePath]` use Next.js Incremental Static Regeneration (ISR):

- **Origin ISR**: Configured with `revalidate = 60` (origin renders at most once per URL every **60 seconds**).
- **CDN / HTTP Cache-Control**: Unprotected published pages are served with `Cache-Control: public, s-maxage=60, stale-while-revalidate=30` and `Referrer-Policy: no-referrer`.
- **On-demand revalidation**: Publishing or unpublishing a page triggers immediate revalidation of `/pub/<publishedSlug>`.

### Password-Unlocked Routing (`/pub-unlocked`)

If a published-slug request at `/pub/[workspaceSlug]/[...pagePath]` carries the `nogaps_pub_unlock` cookie:

1. Middleware rewrites the request internally to the `force-dynamic` route `/pub-unlocked/[workspaceSlug]/[...pagePath]`.
2. The response is served with `Cache-Control: private, no-store` so password-protected HTML and metadata **never** enter the shared Next.js ISR or CDN cache.
3. Direct requests to `/pub-unlocked` or `/pub-unlocked/...` without the `nogaps_pub_unlock` cookie are rejected with **HTTP 404** (`Cache-Control: no-store`).

### SEO Metadata and Indexing Rules

NoGaps generates SEO metadata for published pages based on the page state and the `allowIndexing` flag:

| Page State / Setting                                              | `robots` Meta Tag   | Additional Metadata                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published with `allowIndexing: true` (default in **Make public**) | `index, follow`     | Canonical URL (`/pub/<slug>`), title (`<Page Title> — <Workspace Name>`), description, OpenGraph `article` tags, Twitter `summary_large_image` card, and `schema.org` `Article` JSON-LD (headline, URL, `dateModified`, publisher, optional description, `datePublished`, and authors). |
| Published with `allowIndexing: false`                             | `noindex, nofollow` | Same page metadata structure, while instructing search engines not to index or follow links.                                                                                                                                                                                            |
| `not-found`, `expired`, or `needs-password`                       | `noindex, nofollow` | Generic status title (`Page not found`, `Page unavailable`, or `Password required`); no page content or article metadata is exposed.                                                                                                                                                    |

Because password protection and `allowIndexing` are mutually exclusive, password-protected pages are never marked indexable.

---

**Related:** Review workspace roles, effective permission levels, and guest blocks in [Permissions and Roles](./permissions-and-roles.md), or manage workspace-level configuration in [Workspace Settings](./workspace-settings.md).
