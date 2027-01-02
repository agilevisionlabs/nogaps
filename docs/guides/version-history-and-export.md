---
title: Version History and Export
parent: User Guides
nav_order: 5
description: Compare page revisions with diff and preview modes, restore older versions, and export workspaces or spaces as ZIP archives.
---

# Version History and Export

NoGaps keeps revision history for your pages and lets you download portable ZIP archives of your Markdown pages and attachments.

## Version History Panel

Select the **History** tab in the page top bar (opening `?view=history`) to open the docked **Version history** panel alongside the current page.

![Docked Version history panel showing revision list, compare selector, Diff/Preview toggle, and Restore button](/assets/screenshots/revision-history.png)

### Browse and Compare Revisions

1. Under **Versions**, browse saved revisions listed newest first (the newest entry is marked **Latest**) with timestamp, author name, and optional commit message.
2. Select any revision to inspect it.
3. Use the **Compare against** dropdown to choose what to diff the selected revision against:
   - **Previous version** (selected by default when an older revision exists)
   - **Live document (current)**
   - Any other saved revision in the page's history
4. Toggle between **Diff** (line-by-line additions and removals with collapsed unchanged context) and **Preview** (rendered view of the selected revision).

### Restore a Previous Revision

If you have edit access to the page:

1. Select the revision you want to restore from the **Versions** list.
2. Select **Restore this version** in the panel toolbar.
3. Select **Confirm restore** to replace the current page content with the selected revision.

Restoring a revision updates the live page and records a new entry in the page's history so previous edits are never lost.

## Export to ZIP

You can download portable ZIP archives containing your Markdown pages and their attachments in a hierarchical folder structure. Soft-deleted pages and internal `.nogaps` metadata are excluded.

### Export a Workspace

1. Open **Settings → General** for your workspace (`/<workspaceSlug>/settings`).
2. Under **Export**, select **Export workspace** (downloads from `/api/export/workspace/<workspaceId>`).

![Workspace General settings showing the Export workspace button](/assets/screenshots/workspace-settings.png)

- Available to non-guest workspace members (`owner`, `admin`, `member`). Guests cannot export workspaces.
- Includes only active pages and attachments across spaces you are authorized to view.

### Export a Single Space

1. Open the `⋯` menu next to a space in the left sidebar.
2. Select **Export as ZIP** (downloads from `/api/export/space/<spaceId>`).

- Available to non-guest users with full space **Editor** or **Admin** access.
- Includes active pages and attachments inside that space.

### Export Limits

- **Maximum files per archive:** 2,000 files
- **Maximum archive size:** 100 MiB
- **Rate limit:** Up to 10 exports per minute per user

---

Previous: [Collaboration and Comments](/guides/collaboration-and-comments/) · Next: [Permissions and Roles](/guides/permissions-and-roles/)
