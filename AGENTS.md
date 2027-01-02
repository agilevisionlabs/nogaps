# AGENTS.md

Instructions for coding agents and contributors working in the **NoGaps** repository.

## Runtime & Package Manager

- **Node.js**: Pinned to Node `26` in `.nvmrc` (`>=26.0.0` in `package.json`). Use `nvm use` (or ensure `node -v` reports `v26.x`).
- **pnpm**: Pinned to `pnpm@9.15.0` in `package.json` (`packageManager`). Install globally with `npm install -g pnpm@9.15.0` — do **not** run `corepack enable pnpm`, because Node 26 removed Corepack.
- **Runtime parity**: `.nvmrc`, `package.json` (`engines.node`), `Dockerfile.web`, `Dockerfile.collab`, and `@types/node` across workspace packages must stay on the same Node.js major version. This is enforced automatically by `tests/unit/node-runtime-parity.test.ts`.
- **Docker**: Docker with Docker Compose v2 is required for PostgreSQL 17, Valkey 8, and RustFS S3-compatible storage when running full integration or E2E suites.

Install workspace dependencies before running any checks:

```bash
pnpm install --frozen-lockfile
```

## Reproducing All CI Checks Locally

The `.github/workflows/quality.yml` workflow runs on every pull request and push to `main`. Run the matching commands below before pushing changes.

### 1. Static Checks, Build & Unit Tests (no Docker required)

```bash
pnpm format:check       # Prettier formatting check (job: format; auto-fix with `pnpm format`)
pnpm lint               # ESLint across apps, packages, and scripts (job: lint)
pnpm knip               # Unused files, exports, and dependencies (job: knip)
pnpm typecheck          # TypeScript type-checking across all workspaces (job: typecheck)
pnpm build              # Production build of all apps and packages (job: build)
pnpm test:security:unit # Self-contained security & unit tests (job: unit-tests)
pnpm test:contrast      # Theme contrast accessibility tests (job: unit-tests)
```

### 2. Start Backing Services (PostgreSQL, Valkey, RustFS)

Bootstrap `apps/web/.env.local`, start the Docker Compose services (`docker/docker-compose.yml`), ensure the `nogaps_app` PostgreSQL role from `docker/init-db.sql` exists, run Drizzle migrations (`pnpm db:migrate`), and seed demo workspaces (`pnpm db:seed`) without starting the dev servers:

```bash
bash scripts/dev-local.sh --seed-only
```

If you prefer running the database steps manually against already-running services:

```bash
psql "$DATABASE_ADMIN_URL" -v ON_ERROR_STOP=1 -f docker/init-db.sql
pnpm db:migrate
pnpm db:seed
```

### 3. Security Integration Tests (job: `security-integration`)

With PostgreSQL (`127.0.0.1:5433`), Valkey (`127.0.0.1:6379`), and RustFS (`127.0.0.1:9000`) running via `bash scripts/dev-local.sh --seed-only`, run the full security suite:

```bash
S3_ENDPOINT=http://127.0.0.1:9000 \
S3_ACCESS_KEY=nogaps \
S3_SECRET_KEY=nogapsdev \
S3_BUCKET=nogaps \
pnpm test:security
```

(`tests/security/_env.ts` defaults to `127.0.0.1:5433` for PostgreSQL and `127.0.0.1:6379` for Redis/Valkey, and defaults `S3_ENDPOINT` to `https://127.0.0.1:9297` for `aws-emulator` unless overridden as above for local RustFS.)

### 4. Playwright E2E Tests (job: `e2e`, currently non-blocking)

1. Ensure Chromium is installed for Playwright (one-time setup):

   ```bash
   pnpm exec playwright install --with-deps chromium
   ```

2. Ensure backing services are running and seeded:

   ```bash
   bash scripts/dev-local.sh --seed-only
   ```

3. Start `@nogaps/web` (`http://localhost:4000`, readiness at `/api/health`) and `@nogaps/collab` (`ws://localhost:3001`) with the development-only E2E login endpoint enabled:

   ```bash
   ALLOW_E2E_LOGIN=true NODE_ENV=development pnpm dev
   ```

   (Or start them separately with `ALLOW_E2E_LOGIN=true NODE_ENV=development pnpm --filter @nogaps/web dev` and `pnpm --filter @nogaps/collab dev`.)

4. In another terminal, run the Playwright suite:

   ```bash
   ALLOW_E2E_LOGIN=true \
   S3_ENDPOINT=http://127.0.0.1:9000 \
   S3_ACCESS_KEY=nogaps \
   S3_SECRET_KEY=nogapsdev \
   S3_BUCKET=nogaps \
   pnpm e2e
   ```

   HTML test reports are written to `playwright-report/`.

### 5. Container Builds (job: `docker-build`)

Pull requests verify both production container images for `linux/amd64` in `.github/workflows/quality.yml`. When modifying Dockerfiles, lockfiles, workspace packaging, or build configuration, verify both images build locally:

```bash
docker build -f Dockerfile.web .
docker build -f Dockerfile.collab .
```

## Guardrails

- **Never enable `ALLOW_E2E_LOGIN=true` in production builds or release workflows.** `/api/dev/login`, `/api/dev/test-workspace`, and `/api/dev/test-page` are strictly development/test endpoints guarded by `NODE_ENV !== 'production' && ALLOW_E2E_LOGIN === 'true'`.
- **Multi-tenant RLS:** Any new tenant-scoped table in `packages/db/src/schema/` must include `workspace_id`, appropriate composite foreign keys, and PostgreSQL Row-Level Security policies compatible with the `nogaps_app` role (`docker/init-db.sql`).
- **CI job stability:** Preserve existing CI job IDs and display names in `.github/workflows/quality.yml`.
- **No secrets in git:** Never commit `.env.local`, `.env*` files, or real credentials.
- See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, database migrations, and full security/E2E test suites.
