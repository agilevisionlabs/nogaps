---
title: Getting Started
parent: User Guides
nav_order: 1
description: Sign in to NoGaps, select or create a workspace on the dashboard, and create your first page.
---

# Getting Started

This guide walks you through signing in to NoGaps, opening a workspace, and creating your first page.

## 1. Sign In at `/login`

Open `/login` in your browser to access your NoGaps instance. NoGaps supports two sign-in methods:

![NoGaps sign-in screen with email magic link form](/assets/screenshots/login.png)

### Email magic link

1. Enter your email address in the **Email address** field.
2. Select **Send magic link**.
3. Open the sign-in link sent to your inbox (or printed to the console in local development) to finish signing in.

If your sign-in link has expired or was already used, return to `/login` and request a new link.

### Google OAuth (optional)

If your NoGaps instance has Google sign-in enabled (`AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` configured), select **Continue with Google** on `/login` and choose your Google account.

> **Note:** If an account with your email address already exists from a magic-link sign-in, use the magic link option to sign in.

## 2. Select or Create a Workspace on `/dashboard`

After signing in, NoGaps takes you to `/dashboard` (**Your Workspaces**), where you can:

- **Open an existing workspace:** Select any workspace in your list to open it directly.
- **Accept pending invitations:** If a teammate invited you to a workspace, it appears under **Pending workspace invitations** at the top of `/dashboard` with your assigned role and expiration date. Select **Accept** to join and open the workspace.
- **Create a new workspace:** Select **+ New workspace**, enter a workspace name, and confirm to set up your new knowledge base.

![Your Workspaces dashboard showing available workspaces and New workspace button](/assets/screenshots/dashboard.png)

## 3. Create Your First Page

Once inside a workspace:

1. Locate a space in the left sidebar (or create one by selecting **New space**).
2. Hover over the space and select `+` to create a new page inside that space.
3. Enter a title for your page and start typing in the editor.
4. Type `/` on a new line to open the slash command menu for headings, lists, tables, code blocks, images, and diagrams, or type `[[` to link to another page.

![NoGaps workspace showing the left space sidebar, page editor, and toolbar](/assets/screenshots/editor.png)

Your edits save automatically as you write.

---

Next: [Spaces and Navigation](/guides/spaces-and-navigation/)
