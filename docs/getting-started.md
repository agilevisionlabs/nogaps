---
title: Getting Started
nav_order: 2
---

# Getting Started (Local Development)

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

## Environment Configuration

Review [`.env.example`](https://github.com/agilevisionlabs/nogaps/blob/main/.env.example) for all supported local development environment variables, including database, email provider, storage backend, and optional Google OAuth settings.

## Next Steps

- Deploy to a private VPS with the [Self-Hosting Guide](/self-hosting/).
- Read [CONTRIBUTING.md](https://github.com/agilevisionlabs/nogaps/blob/main/CONTRIBUTING.md) for quality checks, database migrations, and test commands.
