---
title: Local Development
nav_order: 2
description: Run NoGaps locally with PostgreSQL, RustFS, Valkey, Next.js, and Hocuspocus in one command, including seeded multi-role demo accounts.
---

# Local Development

Run NoGaps locally with PostgreSQL, RustFS (S3-compatible), Valkey (Redis-compatible), the Next.js web app, and the Hocuspocus collaboration server.

## Prerequisites

- **Node.js** `>= 26.0.0` (Node 26 pinned in [`.nvmrc`](https://github.com/agilevisionlabs/nogaps/blob/main/.nvmrc), e.g. `nvm use`)
- **pnpm** `9.15.0` (`npm install -g pnpm@9.15.0` — Node 26 does not ship Corepack)
- **Docker** with Docker Compose v2

## Bootstrap in One Command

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

## Seeded Demo Accounts

Open `http://localhost:4000/login` and sign in with any of the seven seeded accounts from `scripts/seed-local.ts`:

| Account                   | Workspace & Role         | Access Summary                                                    |
| ------------------------- | ------------------------ | ----------------------------------------------------------------- |
| `owner@demo.local`        | `demo` — Owner           | Full workspace access including the private Executive space       |
| `admin@demo.local`        | `demo` — Admin           | Full workspace access including the private Executive space       |
| `member@demo.local`       | `demo` — Member          | Open spaces only (`Executive (Private)` is hidden)                |
| `guest@demo.local`        | `demo` — Guest           | Zero grants — restricted empty state                              |
| `guest-shared@demo.local` | `demo` — Guest           | Explicit grants: viewer on Product, editor on System Architecture |
| `invitee@demo.local`      | `demo` — Pending invitee | Pending member invitation to `demo`                               |
| `owner@acme.local`        | `acme` — Owner           | Isolated second tenant for PostgreSQL RLS checks                  |

Ready-to-test seeded URLs:

- **Published page:** `http://localhost:4000/pub/demo/company/team-handbook`
- **Password-protected share link:** `http://localhost:4000/pub/link/local-demo-secret-link` (password: `nogaps-demo-pass`)
- **Pending workspace invitation:** `http://localhost:4000/invite/local-demo-invite-token` (sign in as `invitee@demo.local`)

## Environment Configuration

Review the [Configuration Reference](/self-hosting/configuration/) and [`.env.example`](https://github.com/agilevisionlabs/nogaps/blob/main/.env.example) for all supported environment variables, including database, email provider, storage backend, and optional Google OAuth settings.

## Next Steps

- Walk through everyday workflows in the [User Guides](/guides/).
- Deploy to a private VPS with the [Self-Hosting Guide](/self-hosting/).
- Read [CONTRIBUTING.md](https://github.com/agilevisionlabs/nogaps/blob/main/CONTRIBUTING.md) for quality checks, database migrations, and test commands.
