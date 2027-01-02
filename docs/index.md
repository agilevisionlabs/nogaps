---
title: Home
nav_order: 1
description: Open-source, Markdown-first team knowledge base backed by Git or S3. Task-oriented user guides, local setup, and self-hosting documentation for NoGaps.
---

# NoGaps

**Open-source, Markdown-first team knowledge base backed by Git or S3.**

NoGaps combines a clean Markdown-first editing experience with real-time collaboration, PostgreSQL Row-Level Security (RLS) multi-tenancy, static publishing, and AI/developer integrations.

[User Guides](/guides/){: .btn .btn-primary .mb-4 .mb-md-0 .mr-2 }
[Local Development](/getting-started/){: .btn .mb-4 .mb-md-0 .mr-2 }
[Self-Hosting Guide](/self-hosting/){: .btn .mb-4 .mb-md-0 }

![NoGaps workspace editor showing the seeded System Architecture page and space navigation sidebar](/assets/screenshots/editor.png)

---

## User Guides

Task-oriented guides walking through everyday workflows for reading, writing, organizing, collaborating, and administering your team's knowledge base:

- **[Getting Started](/guides/getting-started/)** — Sign in at `/login` with a magic link or Google, choose or create a workspace on `/dashboard`, and create your first page.
- **[Spaces and Navigation](/guides/spaces-and-navigation/)** — Organize content with open and private spaces, star key pages, reorder nested pages via drag-and-drop, and search or move pages with `Cmd+K` / `Ctrl+K` or full search.
- **[Editor and Markdown](/guides/editor-and-markdown/)** — Use all 11 slash commands, `[[` internal page links, image uploads (up to 25 MiB) with size and alignment controls, 16 code block languages, Mermaid diagrams, and interactive table hover menus.
- **[Collaboration and Comments](/guides/collaboration-and-comments/)** — Edit pages together in real time and review drafts with docked or inline threaded comments for Viewer and Editor roles.
- **[Version History and Export](/guides/version-history-and-export/)** — Compare revisions with diff and preview views, restore earlier versions, and export workspaces or spaces as ZIP archives.
- **[Permissions and Roles](/guides/permissions-and-roles/)** — Understand workspace roles, open and private spaces, hierarchical page permissions, and guest access rules.
- **[Publishing and Sharing](/guides/publishing-and-sharing/)** — Grant workspace access, create expiring password-protected share links, and publish pages to the public web.
- **[Workspace Settings](/guides/workspace-settings/)** — Manage workspace details, spaces, members, API keys, webhooks, and GitHub sync from Settings.

## Integrations & Developers

- **[Webhooks](/integrations/webhooks/)** — Receive HMAC-SHA256 signed, SSRF-hardened real-time notifications for 17 workspace events with BullMQ retries.
- **[GitHub Workspace Sync](/integrations/github-sync/)** — Mirror Git-backed workspaces to a GitHub repository on an hourly or daily schedule and on demand.
- **[REST API v1](/developers/rest-api/)** — Programmatically manage pages, spaces, comments, members, search, API keys, and webhooks with `ngp_` scoped Bearer keys.
- **[MCP Server](/developers/mcp-server/)** — Connect AI agents (Claude Code, Cursor, Claude Desktop) over Streamable HTTP (`/api/mcp`).

## Self-Hosting & Deployment

- **[Self-Hosting Overview](/self-hosting/)** — Deploy the zero-public-port production Compose stack with automatic HTTPS over Tailscale.
- **[Docker Compose & Tailscale Guide](/self-hosting/docker-tailscale/)** — Full VPS deployment walkthrough including email, OAuth, S3/RustFS, backups, and upgrades.
- **[Configuration Reference](/self-hosting/configuration/)** — Complete reference of every environment variable across `web`, `collab`, and VPS Compose.

## Features

- **Markdown-first WYSIWYG editor** — Built on [Milkdown](https://milkdown.dev/) (ProseMirror, CommonMark + GFM), with Markdown shortcuts, interactive tables, Mermaid diagrams, slash commands, and portable page/attachment links.
- **Git & S3 storage backends** — Store pages, frontmatter, and attachments in Git repositories (with full revision history and diffs) or S3-compatible object storage (AWS S3 / RustFS).
- **Real-time collaboration** — Multi-user live editing powered by Yjs and Hocuspocus with HKDF-scoped WebSocket authentication.
- **Multi-tenant access control** — PostgreSQL Row-Level Security (RLS) across all tenant tables, workspace roles (`owner`, `admin`, `member`, `guest`), open & private spaces, and hierarchical page permissions.
- **Publishing & sharing** — Publish pages to clean, SEO-ready static HTML URLs (`/pub/...`) or share privately via expiring, optionally password-protected links.
- **Flexible authentication** — Passwordless magic-link sign-in (Console, SMTP, or AWS SES) and optional Google OAuth via Auth.js.

## Contributing & Security

- Read [CONTRIBUTING.md](https://github.com/agilevisionlabs/nogaps/blob/main/CONTRIBUTING.md) and our [Code of Conduct](https://github.com/agilevisionlabs/nogaps/blob/main/CODE_OF_CONDUCT.md) before opening a pull request.
- Report security vulnerabilities privately following [SECURITY.md](https://github.com/agilevisionlabs/nogaps/blob/main/SECURITY.md).
- NoGaps is licensed under the **GNU Affero General Public License v3.0** (`AGPL-3.0-only`). See [LICENSE](https://github.com/agilevisionlabs/nogaps/blob/main/LICENSE) for details.
