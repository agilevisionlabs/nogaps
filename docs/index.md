---
title: Home
nav_order: 1
description: Open-source, Markdown-first team knowledge base backed by Git or S3. Task-oriented user guides, local setup, and self-hosting documentation for NoGaps.
---

# NoGaps

**Open-source, Markdown-first team knowledge base backed by Git or S3.**

NoGaps combines a clean Markdown-first editing experience with real-time collaboration, PostgreSQL Row-Level Security (RLS) multi-tenancy, static publishing, and AI/developer integrations.

[Get Started](/getting-started/){: .btn .btn-primary .fs-5 .mb-4 .mb-md-0 .mr-2 }
[Self-Hosting Guide](/self-hosting/){: .btn .fs-5 .mb-4 .mb-md-0 }

---

## User Guides

Task-oriented guides walking through everyday workflows for reading, writing, organizing, and backing up your team's knowledge base:

- **[Getting Started](/guides/getting-started/)** — Sign in at `/login` with a magic link or Google, choose or create a workspace on `/dashboard`, and create your first page.
- **[Spaces and Navigation](/guides/spaces-and-navigation/)** — Organize content with open and private spaces, reorder nested pages via drag-and-drop, and search or move pages with `Cmd+K` / `Ctrl+K`.
- **[Editor and Markdown](/guides/editor-and-markdown/)** — Use all 11 slash commands, `[[` internal page links, image uploads (up to 25 MiB) with size and alignment controls, 16 code block languages, Mermaid diagrams, and interactive table hover menus.
- **[Collaboration and Comments](/guides/collaboration-and-comments/)** — Edit pages together in real time and review drafts with docked or inline threaded comments for Viewer and Editor roles.
- **[Version History and Export](/guides/version-history-and-export/)** — Compare revisions with diff and preview views, restore earlier versions, and export workspaces or spaces as ZIP archives.
- **[Permissions and Roles](/guides/permissions-and-roles/)** — Understand workspace roles, open and private spaces, hierarchical page permissions, and guest access rules.
- **[Publishing and Sharing](/guides/publishing-and-sharing/)** — Grant workspace access, create expiring password-protected share links, and publish pages to the public web.

## Self-Hosting & Configuration

- **[Self-Hosting Overview](/self-hosting/)** — Quick start for deploying NoGaps on a private VPS with zero public ports.
- **[Docker Compose + Tailscale Guide](/self-hosting/docker-tailscale/)** — Step-by-step Tailscale sidecar setup, email providers (Console, SMTP, AWS SES), Google OAuth, Git vs. S3 storage, backups, and upgrades.
- **[Configuration Reference](/self-hosting/configuration/)** — Complete reference of every runtime and deployment environment variable.

## Developer Integrations

- **[REST API v1](/developers/rest-api/)** — Manage pages, spaces, comments, members, search, API keys, and webhooks over `/api/v1/*`.
- **[MCP Server](/developers/mcp-server/)** — Connect AI agents (Claude Code, Cursor, Claude Desktop) to your workspace over Streamable HTTP (`/api/mcp`).

## Features

- **Markdown-first WYSIWYG editor** — Built on [Milkdown](https://milkdown.dev/) (ProseMirror, CommonMark + GFM), with Markdown shortcuts, interactive tables, Mermaid diagrams, slash commands, and portable page/attachment links.
- **Git & S3 storage backends** — Store pages, frontmatter, and attachments in Git repositories (with full revision history and diffs) or S3-compatible object storage (AWS S3 / RustFS).
- **Real-time collaboration** — Multi-user live editing powered by Yjs and Hocuspocus with HKDF-scoped WebSocket authentication.
- **Multi-tenant access control** — PostgreSQL Row-Level Security (RLS) across all tenant tables, workspace roles (`owner`, `admin`, `member`, `guest`), open & private spaces, and hierarchical page permissions.
- **Publishing & sharing** — Publish pages to clean, SEO-ready static HTML URLs (`/pub/...`) or share privately via expiring, optionally password-protected links.
- **AI & developer integrations** —
  - **MCP Server** (`/api/mcp`, Streamable HTTP) for AI agents to search, inspect outlines, grep, read, create, and patch pages.
  - **REST API v1** (`/api/v1/*`) with scoped API keys (`ngp_` prefix, SHA-256 hashed) and Redis/Valkey-backed rate limiting.
  - **Webhooks** with HMAC signing, SSRF-hardened DNS-pinned delivery, and BullMQ retries.
  - **GitHub workspace sync** to push workspace Markdown and attachments to a GitHub repository.
- **Flexible authentication** — Passwordless magic-link sign-in (Console, SMTP, or AWS SES) and optional Google OAuth via Auth.js.

## Repository Structure

```text
apps/
  web/            Next.js 16 + React 19 app, tRPC v11, REST API v1, MCP server
  collab/         Hocuspocus Yjs WebSocket collaboration server
packages/
  auth/           Auth.js v5 configuration & email transports (SES / SMTP / console)
  db/             Drizzle ORM schema, migrations, RLS helpers
  markdown/       Markdown frontmatter parsing, serialization & HTML rendering
  permissions/    Workspace, space & page RBAC engine
  shared/         Shared types, validation & AES-256-GCM secret encryption
  storage/        Unified StorageBackend interface (Git & S3)
docker/           Local dev & Tailscale VPS Docker Compose stacks
docs/             User guides, self-hosting, and developer documentation
scripts/          Local bootstrap, seeding & VPS setup scripts
tests/            Security regression tests & Playwright E2E suites
```

## Environment Variables

See [`.env.example`](https://github.com/agilevisionlabs/nogaps/blob/main/.env.example) for local development and [`docker/.env.vps.example`](https://github.com/agilevisionlabs/nogaps/blob/main/docker/.env.vps.example) for production VPS deployments.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](https://github.com/agilevisionlabs/nogaps/blob/main/CONTRIBUTING.md) and our [Code of Conduct](https://github.com/agilevisionlabs/nogaps/blob/main/CODE_OF_CONDUCT.md) before opening a pull request.

## Security

If you discover a security vulnerability, please report it privately following the instructions in [SECURITY.md](https://github.com/agilevisionlabs/nogaps/blob/main/SECURITY.md).

## License

NoGaps is licensed under the **GNU Affero General Public License v3.0** (`AGPL-3.0-only`). See [LICENSE](https://github.com/agilevisionlabs/nogaps/blob/main/LICENSE) for details.
