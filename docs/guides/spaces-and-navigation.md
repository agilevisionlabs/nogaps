---
title: Spaces and Navigation
parent: User Guides
nav_order: 2
description: Organize content with open and private spaces, drag-and-drop page tree reordering, and the Cmd+K / Ctrl+K command palette.
---

[User Documentation](../index.md) · Previous: [Getting Started](./getting-started.md) · Next: [Editor and Markdown](./editor-and-markdown.md)

# Spaces and Navigation

NoGaps organizes pages into **spaces** in the left sidebar. Each space contains a hierarchical tree of pages that you can reorder, nest, search, and move across spaces.

## Open and Private Spaces

Spaces control who in your workspace can browse and edit a group of pages:

- **Open spaces** are visible to workspace members by default.
- **Private spaces** display a lock icon in the sidebar and restrict access to explicitly invited space members and workspace admins.

### Create a Space

1. At the bottom of the spaces list in the left sidebar, select **New space**.
2. Enter a **Space name**.
3. Optionally check **Private space** to restrict visibility.
4. Select **Create**.

### Manage an Existing Space

Open the `⋯` menu next to any space in the sidebar to:

- **Rename space**
- Open **Space settings** to manage space details and member access
- **Export as ZIP** (see [Version History and Export](./version-history-and-export.md))

## Organize Pages with Drag-and-Drop

If you have edit permission in a space, you can reorganize the sidebar page tree directly with drag-and-drop:

1. Hover over a page in the left sidebar and grab its drag handle.
2. Drag the page above or below a sibling to change its order, or drop it onto another page to nest it as a child page.
3. Release to save the new order and hierarchy.

Expand or collapse parent pages using the chevron next to the page title to focus on the section you are working in.

## Search and Move Pages with `Cmd+K` / `Ctrl+K`

Press **`Cmd+K`** (macOS) or **`Ctrl+K`** (Windows/Linux) from anywhere in a workspace to open the global command palette.

### Search Across the Workspace

1. Press `Cmd+K` or `Ctrl+K` (or click the search button in the sidebar).
2. Type keywords to search page titles and content across all spaces you can access.
3. Use the arrow keys and press `Enter` (or click a result) to jump directly to the page.

### Move a Page Across Spaces or Parent Pages

When you trigger **Move** on a page from its page menu, the command palette opens in **Move** mode:

1. Filter by space name or destination page title. Only spaces where you have edit access appear as valid destinations.
2. Select either a space root or an eligible parent page as the new location.
3. Confirm to move the page. If you are currently viewing the page you moved, NoGaps automatically updates the URL to its new location.

---

[Back to User Documentation](../index.md) · Previous: [Getting Started](./getting-started.md) · Next: [Editor and Markdown](./editor-and-markdown.md)
