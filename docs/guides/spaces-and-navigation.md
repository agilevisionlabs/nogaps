---
title: Spaces and Navigation
parent: User Guides
nav_order: 2
description: Organize content with open and private spaces, star key pages, reorder nested pages via drag-and-drop, and search or move pages with Cmd+K or full search.
---

# Spaces and Navigation

NoGaps organizes pages into **spaces** in the left sidebar. Each space contains a hierarchical tree of pages that you can star, reorder, nest, search, and move across spaces.

## Open and Private Spaces

Spaces control who in your workspace can browse and edit a group of pages:

- **Open spaces** are visible to workspace members by default.
- **Private spaces** display a lock icon in the sidebar and restrict access to explicitly invited space members and workspace admins.

![Spaces settings showing Open and Private spaces with Edit and Access controls](/assets/screenshots/spaces-settings.png)

### Create a Space

1. At the bottom of the spaces list in the left sidebar, select **New space** (or open **Settings → Spaces** and click **+ New Space**).
2. Enter a **Space name**.
3. Optionally check **Private space** to restrict visibility.
4. Select **Create**.

### Manage an Existing Space

Open the `⋯` menu next to any space in the sidebar to:

- **Rename space**
- Open **Space settings** to manage space details, icons, descriptions, and member access
- **Export as ZIP** (see [Version History and Export](/guides/version-history-and-export/))

## Starred Pages & Collapsible Sidebar

- **Star important pages:** Click **Star** in the page top bar (or from a page's `⋯` menu in the sidebar) to pin frequently visited pages to the collapsible **Starred** section at the top of your sidebar. Stars are personal to your account.
- **Collapse the sidebar:** Use the sidebar collapse button next to the workspace switcher to reclaim horizontal reading space. Your collapsed state is remembered across reloads.

## Organize Pages with Drag-and-Drop

If you have edit permission in a space, you can reorganize the sidebar page tree directly with drag-and-drop (or via keyboard drag-and-drop using `Space`/`Enter` and arrow keys):

1. Hover over a page in the left sidebar and grab its drag handle.
2. Drag the page above or below a sibling to change its order, or drop it onto another page to nest it as a child page.
3. Release to save the new order and hierarchy.

Expand or collapse parent pages using the chevron next to the page title to focus on the section you are working in.

## Quick Search & Move (`Cmd+K` / `Ctrl+K`)

Press **`Cmd+K`** (macOS) or **`Ctrl+K`** (Windows/Linux) from anywhere in a workspace to open the global command palette.

![NoGaps command palette searching pages across the workspace](/assets/screenshots/command-palette.png)

### Search Across the Workspace

1. Press `Cmd+K` or `Ctrl+K` (or click **Quick search…** in the sidebar).
2. Type keywords to search page titles and content across all spaces you can access.
3. Use the arrow keys and press `Enter` (or click a result) to jump directly to the page, or select **View all results** to open full-page search.

### Move a Page Across Spaces or Parent Pages

When you trigger **Move** on a page from its page menu, the command palette opens in **Move** mode:

1. Filter by space name or destination page title. Only spaces where you have edit access appear as valid destinations.
2. Select either a space root or an eligible parent page as the new location.
3. Confirm to move the page. If you are currently viewing the page you moved, NoGaps automatically updates the URL to its new location.

## Full-Text Search Page

Click the full-search icon next to **Quick search…** in the sidebar (or navigate to `/<workspaceSlug>/search`) to run paginated full-text search with:

- Highlighted matching terms in page excerpts
- A space filter dropdown (**All spaces** or a specific space)
- Automatic permission and private-space filtering

![Full-text search page showing space filter and highlighted search snippets](/assets/screenshots/full-search.png)

---

Previous: [Getting Started](/guides/getting-started/) · Next: [Editor and Markdown](/guides/editor-and-markdown/)
