---
title: Workspace Settings
parent: User Guides
nav_order: 8
description: Configure workspace identity, ZIP exports, spaces, members and invitations, API keys, webhooks, and GitHub workspace sync.
---

# Workspace Settings

Open **Settings** from the gear icon at the bottom of the left sidebar (`/<workspaceSlug>/settings`) to manage workspace configuration, access, and developer integrations.

## Access by Role

| Settings Page      |  `member`   | `admin` / `owner` |  `guest`  |
| ------------------ | :---------: | :---------------: | :-------: |
| **General**        | Export only |  Rename & Export  | No access |
| **Spaces**         |     No      |        Yes        |    No     |
| **Members**        |     No      |        Yes        |    No     |
| **API Keys & MCP** |     No      |        Yes        |    No     |
| **Webhooks**       |     No      |        Yes        |    No     |
| **GitHub Sync**    |     No      |        Yes        |    No     |

## General & Workspace Export

Under **Settings → General**, workspace admins and owners can update the workspace display name (the URL slug remains unchanged so existing links keep working). All non-guest members can download a portable ZIP archive of accessible spaces and pages via **Export workspace**.

![Workspace General settings showing display name form and Export workspace button](/assets/screenshots/workspace-settings.png)

See [Version History and Export](/guides/version-history-and-export/#export-to-zip) for export limits and archive structure.

## Spaces

Under **Settings → Spaces**, admins and owners can:

- Create new **Open** or **Private** spaces with custom names, icons, and descriptions (**+ New Space**).
- Edit space metadata or switch visibility between open and private (**Edit**).
- Grant explicit `viewer`, `editor`, or `admin` access to workspace members and guests (**Access**).

![Spaces settings listing Open and Private spaces with Edit and Access actions](/assets/screenshots/spaces-settings.png)

## Members & Pending Invitations

Under **Settings → Members**, admins and owners can:

- Review every workspace member and their role (`owner`, `admin`, `member`, or `guest`).
- Invite new collaborators by email with a selected workspace role (**Invite**).
- Update member roles inline or remove members from the workspace.
- Manage **Pending invitations**, including regenerating invite links or revoking unused invitations.

![Members settings showing workspace roles and pending invitations](/assets/screenshots/members-settings.png)

See [Permissions and Roles](/guides/permissions-and-roles/) for a full breakdown of how workspace roles interact with open spaces, private spaces, and page inheritance.

## Developer Settings

Admins and owners also manage three developer integrations from the **Developer** section of the Settings sidebar:

- **[API Keys & MCP](/developers/rest-api/)** (`/<workspaceSlug>/settings/api-keys`) — Create and revoke scoped `ngp_` Bearer tokens and view the workspace's `/api/mcp` endpoint and available MCP tools.
- **[Webhooks](/integrations/webhooks/)** (`/<workspaceSlug>/settings/webhooks`) — Configure up to 10 HTTPS webhook endpoints across 17 workspace event types, rotate signing secrets, send test deliveries, and inspect delivery logs.
- **[GitHub Sync](/integrations/github-sync/)** (`/<workspaceSlug>/settings/github`) — Connect a Git-backed workspace to a `github.com` repository for scheduled and on-demand one-way Markdown mirroring.
