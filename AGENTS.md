# Agent Instructions

## Runtime & Package Manager

- **Node.js**: Pinned to Node `26` in `.nvmrc` (`>=26.0.0` in `package.json`). Use `nvm use` (or ensure `node -v` reports `v26.x`).
- **pnpm**: Pinned to `pnpm@9.15.0` in `package.json` (`packageManager`). Install globally with `npm install -g pnpm@9.15.0` — do **not** run `corepack enable pnpm`, because Node 26 removed Corepack.
- **Runtime parity**: `.nvmrc`, `package.json` (`engines.node`), `Dockerfile.web`, `Dockerfile.collab`, and `@types/node` across workspace packages must stay on the same Node.js major version. This is enforced automatically by `tests/unit/node-runtime-parity.test.ts`.

## Local Quality Checks

Run all CI Quality checks (matching `.github/workflows/quality.yml` and `CONTRIBUTING.md`) before pushing changes:

```bash
pnpm format:check       # Prettier formatting (auto-fix with `pnpm format`)
pnpm lint               # ESLint across apps, packages, and scripts
pnpm knip               # Dead-code and unused dependency check
pnpm typecheck          # TypeScript strict type-checking across all workspaces
pnpm build              # Production build of all apps and packages
pnpm test:security:unit # Self-contained security & unit tests (no DB required)
pnpm test:contrast      # Theme accessibility contrast checks
```

## Container Builds

Pull requests verify both production container images for `linux/amd64` in `.github/workflows/quality.yml`. When modifying Dockerfiles, lockfiles, workspace packaging, or build configuration, verify both images build locally:

```bash
docker build -f Dockerfile.web .
docker build -f Dockerfile.collab .
```

## Guardrails

- Never commit `.env*` files, secrets, or real credentials.
- Any new tenant-scoped database table in `packages/db/src/schema/` must include `workspace_id`, appropriate composite foreign keys, and PostgreSQL Row-Level Security (RLS) policies.
- Preserve existing CI job IDs and display names in `.github/workflows/quality.yml`.
- See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, database migrations, and full security/E2E test suites.
