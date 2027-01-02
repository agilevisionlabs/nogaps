<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./apps/web/public/logo-horizontal-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./apps/web/public/logo-horizontal.svg" />
    <img alt="NoGaps" src="./apps/web/public/logo-horizontal.svg" height="48" />
  </picture>
</p>

<p align="center">
  <strong>Open-source, Markdown-first team knowledge base backed by Git or S3.</strong>
</p>

<p align="center">
  <a href="https://nogaps.ai/"><img src="https://img.shields.io/badge/docs-nogaps.ai-7f77dd.svg" alt="Documentation: nogaps.ai" /></a>
  <a href="https://github.com/agilevisionlabs/nogaps/actions/workflows/quality.yml"><img src="https://github.com/agilevisionlabs/nogaps/actions/workflows/quality.yml/badge.svg" alt="Quality" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
</p>

---

## User Documentation

New to NoGaps? Start with the [User Documentation Hub](./docs/index.md) or jump directly to a task-oriented guide:

- [Getting Started](./docs/guides/getting-started.md) — Sign in at `/login`, select a workspace on `/dashboard`, and create your first page.
- [Spaces and Navigation](./docs/guides/spaces-and-navigation.md) — Open and private spaces, drag-and-drop page tree reordering, and the `Cmd+K` / `Ctrl+K` command palette.
- [Editor and Markdown](./docs/guides/editor-and-markdown.md) — All 11 slash commands, `[[` internal page links, image uploads (up to 25 MiB) and layout controls, 16 code block languages, Mermaid diagrams, and table hover menus.
- [Collaboration and Comments](./docs/guides/collaboration-and-comments.md) — Real-time Yjs multi-user editing and docked or inline threaded comments.
- [Version History and Export](./docs/guides/version-history-and-export.md) — Revision diff, preview, and restore plus workspace and space ZIP exports.

## Features

- **Markdown-first WYSIWYG editor** — Built on [Milkdown](https://milkdown.dev/) (ProseMirror, CommonMark + GFM), with Markdown shortcuts, interactive tables, Mermaid diagrams, slash commands, and portable page/attachment links.
- **Git & S3 storage backends** — Store pages, frontmatter, and attachments in Git repositories (with full revision history and diffs) or S3-compatible object storage (AWS S3 / RustFS).
- **Real-time collaboration** — Multi-user live editing powered by Yjs and Hocuspocus with HKDF-scoped WebSocket authentication.
- **Multi-tenant access control** — PostgreSQL Row-Level Security (RLS) across all tenant tables, workspace roles (`owner`, `admin`, `member`, `guest`), open & private spaces, and hierarchical page permissions ([Permissions and Roles guide](./docs/guides/permissions-and-roles.md)).
- **Publishing & sharing** — Publish pages to clean, SEO-ready static HTML URLs (`/pub/...`) or share privately via expiring, optionally password-protected links ([Publishing and Sharing guide](./docs/guides/publishing-and-sharing.md)).
- **AI & developer integrations** —
  - **[MCP Server](./docs/developers/mcp-server.md)** (`/api/mcp`, Streamable HTTP) for AI agents to search, inspect outlines, grep, read, create, and patch pages.
  - **[REST API v1](./docs/developers/rest-api.md)** (`/api/v1/*`) with scoped API keys (`ngp_` prefix, SHA-256 hashed) and Redis/Valkey-backed rate limiting.
  - **Webhooks** with HMAC signing, SSRF-hardened DNS-pinned delivery, and BullMQ retries.
  - **GitHub workspace sync** to push workspace Markdown and attachments to a GitHub repository.
- **Flexible authentication** — Passwordless magic-link sign-in (Console, SMTP, or AWS SES) and optional Google OAuth via Auth.js.

## Quick Start (Local Development)

### Prerequisites

- **Node.js** `>= 20.16.0` (Node 22 LTS recommended)
- **pnpm** `9.15.0` (`corepack enable pnpm`)
- **Docker** with Docker Compose v2

### Bootstrap in One Command

```bash
git clone https://github.com/agilevisionlabs/nogaps.git
cd nogaps
pnpm install
pnpm dev:local
```

`pnpm dev:local` will:

1. Generate `apps/web/.env.local` with random local secrets (if missing).
2. Start PostgreSQL 17, RustFS (S3-compatible), and Valkey (Redis-compatible) via `docker/docker-compose.yml`.
3. Apply Drizzle migrations and PostgreSQL RLS policies.
4. Seed multi-tenant, multi-role demo workspaces (`demo` and `acme`).
5. Launch the Next.js web app (`http://localhost:4000`) and Hocuspocus collab server (`ws://localhost:3001`).

With `EMAIL_PROVIDER=console` (the default in dev), magic sign-in links are printed directly to your terminal.

## Self-Hosting (Docker Compose + Tailscale)

NoGaps ships with a zero-public-port production Compose stack (`docker/docker-compose.vps.yml`) that exposes the app privately inside your Tailscale tailnet with automatic HTTPS.

Before starting, enable **MagicDNS** and **HTTPS Certificates** in Tailscale Admin and create a reusable or tagged auth key. Then run:

```bash
git clone https://github.com/agilevisionlabs/nogaps.git
cd nogaps
bash scripts/vps-setup.sh
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps pull
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d
```

To also run RustFS for optional S3-backed workspaces, pass `--profile s3` before the subcommand:

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 pull
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 up -d
```

- Prebuilt multi-arch (`linux/amd64` & `linux/arm64`) images are published to `ghcr.io/agilevisionlabs/nogaps-web` and `ghcr.io/agilevisionlabs/nogaps-collab`.
- See the [Docker Compose + Tailscale Self-Hosting Guide](./docs/self-hosting/docker-tailscale.md) for Tailscale prerequisites, email setup (Console, SMTP, AWS SES), Google OAuth, Git vs. S3 storage, backups, and upgrades.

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
docs/             Self-hosting and configuration documentation
scripts/          Local bootstrap, seeding & VPS setup scripts
tests/            Security regression tests & Playwright E2E suites
```

## Documentation

- [Permissions and Roles](./docs/guides/permissions-and-roles.md) — Workspace roles (`owner`, `admin`, `member`, `guest`), role-capability matrix, open vs. private spaces, recursive page inheritance, breadcrumb filtering, and guest restrictions.
- [Publishing and Sharing](./docs/guides/publishing-and-sharing.md) — Member grants, admin-only email invites, private `/pub/link/[token]` share links (passwords, expiration, rate limits), public publishing (`/pub/...`), 60-second ISR caching, and SEO rules.

## Environment Variables

See the [Configuration Reference](./docs/self-hosting/configuration.md) for every runtime and deployment variable, [`.env.example`](./.env.example) for local development, and [`docker/.env.vps.example`](./docker/.env.vps.example) for production VPS deployments.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening a pull request.

## Security

If you discover a security vulnerability, please report it privately following the instructions in [SECURITY.md](./SECURITY.md).

## License

NoGaps is licensed under the **GNU Affero General Public License v3.0** (`AGPL-3.0-only`). See [LICENSE](./LICENSE) for details.
