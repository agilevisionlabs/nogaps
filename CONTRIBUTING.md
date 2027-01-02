# Contributing to NoGaps

Thank you for your interest in contributing to NoGaps!

## Prerequisites

- **Node.js** `>= 26.0.0` (Node 26 pinned in [`.nvmrc`](./.nvmrc), e.g. `nvm use`)
- **pnpm** `9.15.0` (`npm install -g pnpm@9.15.0` — Node 26 does not ship Corepack)
- **Docker** with Docker Compose v2 (for PostgreSQL, Valkey, and RustFS)

## Local Setup

```bash
git clone https://github.com/agilevisionlabs/nogaps.git
cd nogaps
pnpm install
pnpm dev:local
```

This creates `apps/web/.env.local`, starts the local backing services, applies database migrations (including PostgreSQL RLS policies), seeds demo data, and launches both `@nogaps/web` (`http://localhost:4000`) and `@nogaps/collab` (`ws://localhost:3001`).

To bootstrap the database and seed without starting the dev servers:

```bash
bash scripts/dev-local.sh --seed-only
```

## Quality Checks & Tests

Before opening a pull request, please ensure the following checks pass:

```bash
pnpm format:check       # Prettier formatting
pnpm lint               # ESLint across apps, packages, and scripts
pnpm knip               # Dead-code and unused dependency check
pnpm typecheck          # TypeScript strict type-checking across all workspaces
pnpm build              # Production build of all apps and packages
pnpm test:security:unit # Self-contained security & unit tests (no DB required)
pnpm test:contrast      # Theme accessibility contrast checks
```

### Full Security & E2E Suites

With local services running (via `pnpm dev:local` or `bash scripts/dev-local.sh --seed-only`):

```bash
pnpm test:security      # Full security regression suite (PostgreSQL RLS, webhooks, storage)
ALLOW_E2E_LOGIN=true pnpm e2e  # Playwright end-to-end tests
```

## Pull Request Guidelines

1. Fork the repository and create a descriptive feature or fix branch off `main`.
2. Keep pull requests focused and small when possible.
3. Add or update tests for new behavior, permission rules, or security fixes.
4. Run `pnpm format` and verify all CI checks pass.
5. Never commit `.env*` files, secrets, or real credentials.

## Database Migrations

- Schema definitions live in `packages/db/src/schema/`.
- Generate new migrations with `pnpm db:generate` and apply them with `pnpm db:migrate`.
- Any new tenant-scoped table **must** include `workspace_id`, appropriate composite foreign keys, and PostgreSQL Row-Level Security (RLS) policies.

## License

By contributing to NoGaps, you agree that your contributions will be licensed under the repository's **AGPL-3.0-only** license.
