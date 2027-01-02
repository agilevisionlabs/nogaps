# AGENTS.md

Instructions for developers and coding agents working in the NoGaps repository.

## Quality Checks & Tests

Before pushing a branch or opening a pull request, run the repository quality checks:

```bash
pnpm format:check       # Prettier formatting
pnpm lint               # ESLint across apps, packages, and scripts
pnpm knip               # Dead-code and unused dependency check
pnpm typecheck          # TypeScript strict type-checking across all workspaces
pnpm build              # Production build of all apps and packages
pnpm test:security:unit # Self-contained security & unit tests (no DB required)
pnpm test:contrast      # Theme contrast accessibility tests
```

To auto-format files before committing:

```bash
pnpm format
```

## Container Builds

Pull requests verify both production container images for `linux/amd64` in `.github/workflows/quality.yml`. When modifying Dockerfiles, lockfiles, workspace packaging, or build configuration, verify both images build locally:

```bash
docker build -f Dockerfile.web .
docker build -f Dockerfile.collab .
```

## Guidelines

- Never commit `.env*` files, secrets, or credentials.
- Keep pull requests focused and run the relevant checks above before pushing.
- See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, database migrations, and full security/E2E test suites.
