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
  <a href="https://nogaps.ai/">Website &amp; Docs</a>
  &nbsp;&middot;&nbsp;
  <a href="#quick-start-local-development">Quick Start</a>
  &nbsp;&middot;&nbsp;
  <a href="#self-hosting-docker-compose--tailscale">Self-Hosting</a>
</p>

<p align="center">
  <a href="https://github.com/agilevisionlabs/nogaps/actions/workflows/quality.yml"><img src="https://github.com/agilevisionlabs/nogaps/actions/workflows/quality.yml/badge.svg" alt="Quality" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
  <a href="https://nogaps.ai/"><img src="https://img.shields.io/badge/docs-nogaps.ai-0f766e.svg" alt="Documentation: nogaps.ai" /></a>
</p>

<p align="center">
  <img src="./docs/assets/screenshots/editor.png" alt="NoGaps Markdown-first workspace editor showing the seeded System Architecture page and space navigation sidebar" width="100%" />
</p>

---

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

### Sign In & Seeded Demo Accounts

Open [`http://localhost:4000/login`](http://localhost:4000/login) and sign in with any of the seven seeded accounts from `scripts/seed-local.ts` (magic links print directly to the terminal):

| Account                   | Workspace & Role         | Access Summary                                                    |
| ------------------------- | ------------------------ | ----------------------------------------------------------------- |
| `owner@demo.local`        | `demo` — Owner           | Full workspace access including the private Executive space       |
| `admin@demo.local`        | `demo` — Admin           | Full workspace access including the private Executive space       |
| `member@demo.local`       | `demo` — Member          | Open spaces only (`Executive (Private)` is hidden)                |
| `guest@demo.local`        | `demo` — Guest           | Zero grants — restricted empty state                              |
| `guest-shared@demo.local` | `demo` — Guest           | Explicit grants: viewer on Product, editor on System Architecture |
| `invitee@demo.local`      | `demo` — Pending invitee | Pending member invitation to `demo`                               |
| `owner@acme.local`        | `acme` — Owner           | Isolated second tenant for PostgreSQL RLS checks                  |

Ready-to-test seeded public and invitation links:

- **Published page:** [`/pub/demo/company/team-handbook`](http://localhost:4000/pub/demo/company/team-handbook)
- **Password-protected share link:** [`/pub/link/local-demo-secret-link`](http://localhost:4000/pub/link/local-demo-secret-link) (password: `nogaps-demo-pass`)
- **Pending workspace invitation:** [`/invite/local-demo-invite-token`](http://localhost:4000/invite/local-demo-invite-token) (sign in as `invitee@demo.local`)

### Regenerating Documentation Screenshots

With the seeded local app running under `ALLOW_E2E_LOGIN=true`, regenerate all six PNG screenshots in `docs/assets/screenshots/`:

```bash
ALLOW_E2E_LOGIN=true pnpm dev
# In another terminal:
pnpm docs:screenshots
```

For full user guides and deployment documentation, visit [nogaps.ai](https://nogaps.ai/).

## Self-Hosting (Docker Compose + Tailscale)

NoGaps ships with a zero-public-port production Compose stack (`docker/docker-compose.vps.yml`) that exposes the app privately inside your Tailscale tailnet with automatic HTTPS:

```bash
git clone https://github.com/agilevisionlabs/nogaps.git
cd nogaps
bash scripts/vps-setup.sh
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps pull
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d
```

- Prebuilt multi-arch (`linux/amd64` & `linux/arm64`) images are published to `ghcr.io/agilevisionlabs/nogaps-web` and `ghcr.io/agilevisionlabs/nogaps-collab`.
- Review `docker/.env.vps` to configure `TS_AUTHKEY`, `AUTH_URL`, `EMAIL_PROVIDER` (`console`, `smtp`, or `ses`), and optional Google OAuth credentials.
- Add `--profile s3` to also run RustFS for S3-backed workspaces.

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
docs/             User documentation assets and automated UI screenshots
scripts/          Local bootstrap, seeding, screenshot capture & VPS setup scripts
tests/            Test suites: a11y, e2e (Playwright), security & unit
```

## Environment Variables

- **Local development:** `scripts/dev-local.sh` automatically generates and reads `apps/web/.env.local` on first run. `scripts/seed-local.ts` loads `apps/web/.env.local` before falling back to root `.env.local`. See [`.env.example`](./.env.example) for the full list of supported variables.
- **Production VPS deployments:** See [`docker/.env.vps.example`](./docker/.env.vps.example) and the deployment guide at [nogaps.ai](https://nogaps.ai/).

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and our [Code of Conduct](./CODE_OF_CONDUCT.md) before opening a pull request.

## Security

If you discover a security vulnerability, please report it privately following the instructions in [SECURITY.md](./SECURITY.md).

## License

NoGaps is licensed under the **GNU Affero General Public License v3.0** (`AGPL-3.0-only`). See [LICENSE](./LICENSE) for details.
