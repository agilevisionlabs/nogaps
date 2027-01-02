---
title: Docker Compose & Tailscale
parent: Self-Hosting
nav_order: 1
description: Step-by-step guide to deploying NoGaps on a single VPS using Docker Compose and Tailscale Serve with automatic HTTPS and zero public ports.
---

# Self-Hosting NoGaps with Docker Compose and Tailscale

This guide walks through deploying NoGaps on a single VPS using the production Docker Compose stack (`docker/docker-compose.vps.yml`). NoGaps runs behind a [Tailscale](https://tailscale.com/) sidecar with **zero public ports** exposed to the internet and automatic HTTPS inside your tailnet.

For a complete reference of every runtime and deployment environment variable, see the [Configuration Reference](./configuration.md).

## Architecture Overview

The VPS stack runs on an internal Docker bridge network (`nogaps`):

- **`tailscale`**: Joins your tailnet in userspace networking mode and runs Tailscale Serve using `docker/tailscale-serve.json` (`AllowFunnel: false`), proxying `/` to `http://127.0.0.1:3000` (`web`) and `/collab` to `http://127.0.0.1:3001` (`collab`) over automatic HTTPS.
- **`web`** (`ghcr.io/agilevisionlabs/nogaps-web:latest`): Next.js web app, tRPC API, REST API v1, MCP server, and background workers. Shares the `tailscale` container's network namespace.
- **`collab`** (`ghcr.io/agilevisionlabs/nogaps-collab:latest`): Hocuspocus Yjs WebSocket collaboration server. Shares the `tailscale` container's network namespace.
- **`migrate`**: One-shot container that runs Drizzle migrations and PostgreSQL Row-Level Security (RLS) role setup (`node packages/db/dist/migrate.cjs`) before `web` and `collab` start.
- **`postgres`**: PostgreSQL 17 (`postgres:17-alpine`) storing users, workspaces, spaces, page metadata, permissions, comments, webhooks, and API keys.
- **`valkey`**: Valkey 8 (`valkey/valkey:8-alpine`) with AOF persistence for BullMQ job queues and API rate limiting.
- **`rustfs`** _(optional, `--profile s3`)_: RustFS (`rustfs/rustfs:1.0.7`) S3-compatible object storage for S3-backed workspaces.

Prebuilt multi-arch images (`linux/amd64` and `linux/arm64`) are published to GitHub Container Registry (GHCR), so small VPSs do not need to build Next.js locally.

## Prerequisites

### On Your VPS

- **Docker** with **Docker Compose v2** (`docker compose version`)
- **`git`** and **`openssl`** (used by `scripts/vps-setup.sh` to generate secrets)

### In Tailscale Admin (Required Before Starting)

Complete these steps in the [Tailscale Admin Console](https://login.tailscale.com/admin) before launching the stack:

1. **Enable MagicDNS**: Go to **DNS** and enable **MagicDNS**. Note your tailnet DNS suffix (for example, `tail1234.ts.net`).
2. **Enable HTTPS Certificates**: On the same **DNS** page, enable **HTTPS Certificates** so Tailscale Serve can automatically provision TLS certificates for `https://<TS_HOSTNAME>.<your-tailnet>.ts.net`.
3. **Create an Auth Key**: Go to **Settings → Keys** (`https://login.tailscale.com/admin/settings/keys`) and generate a **Reusable** auth key—or a **Tagged** auth key if you manage node ACLs with tags (pass `--advertise-tags=tag:nogaps` via `TS_EXTRA_ARGS` in `docker/.env.vps`).
4. **Disable Key Expiry** _(recommended)_: After the node joins your tailnet, disable key expiry for the NoGaps machine in **Machines** so the container does not lose tailnet connectivity after 180 days.

## Step 1: Clone and Run `scripts/vps-setup.sh`

Clone the repository onto your VPS and run the interactive setup script:

```bash
git clone https://github.com/agilevisionlabs/nogaps.git
cd nogaps
bash scripts/vps-setup.sh
```

`scripts/vps-setup.sh` prompts for:

- **Tailscale node hostname** (`TS_HOSTNAME`, default `nogaps`)
- **Tailscale tailnet DNS suffix** (e.g., `tail1234.ts.net`), which it combines with `TS_HOSTNAME` to set `AUTH_URL=https://<TS_HOSTNAME>.<your-tailnet>.ts.net`
- **Tailscale auth key** (`TS_AUTHKEY`, or leave blank to edit `docker/.env.vps` later)

It then creates `docker/.env.vps` with `chmod 600` permissions and generates cryptographically random secrets for `POSTGRES_ADMIN_PASSWORD`, `POSTGRES_APP_PASSWORD`, `REDIS_PASSWORD`, `S3_SECRET_KEY`, `AUTH_SECRET`, and `INTEGRATION_ENCRYPTION_KEY`. If `docker/.env.vps` already exists, the script leaves it untouched.

Review `docker/.env.vps` before starting the stack—especially `TS_AUTHKEY`, `AUTH_URL`, `TS_EXTRA_ARGS` (if using a tagged key), email transport settings, and optional Google OAuth credentials.

## Step 2: Start the Stack

### Standard Deployment (Git-Backed Workspaces)

Pull the prebuilt images and start the stack:

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps pull
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d
```

To build the `web` and `collab` images directly on the VPS instead of pulling from GHCR:

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d --build
```

### Deployment with Optional RustFS S3 Storage (`--profile s3`)

If you want to run the bundled RustFS service for S3-backed workspaces, place `--profile s3` **after** `-f` and `--env-file` and **before** the Compose subcommand (`pull`, `up`, `down`, etc.):

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 pull
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 up -d
```

> **Note:** Placing `--profile s3` after `up` or `pull` will fail because `--profile` is a top-level `docker compose` flag, not a subcommand flag.

### Verify Startup

Check container status and watch the Tailscale sidecar and web server logs:

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps ps
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps logs -f tailscale web
```

Once `migrate` exits with status `0` and `web`, `collab`, and `tailscale` are healthy, open `https://<TS_HOSTNAME>.<your-tailnet>.ts.net` from any device on your tailnet.

## Email Configuration (Magic-Link Sign-In)

NoGaps uses passwordless magic links for email sign-in. The email transport in `packages/auth/src/email.ts` resolves the active provider in this order:

1. Explicit `EMAIL_PROVIDER` (`console`, `smtp`, or `ses`).
2. If `EMAIL_PROVIDER` is unset, `smtp` is selected automatically when `SMTP_URL` or `SMTP_HOST` is non-empty.
3. Otherwise, `ses` is selected when `NODE_ENV=production` and `console` in non-production environments.

Because `docker/docker-compose.vps.yml` sets `EMAIL_PROVIDER: ${EMAIL_PROVIDER:-console}`, the VPS stack defaults to `console` until you choose `smtp` or `ses` in `docker/.env.vps`.

### Option A: Console (Zero-Config for Small Tailnets)

```dotenv
EMAIL_PROVIDER=console
AUTH_EMAIL_FROM=NoGaps <login@nogaps.app>
```

Magic sign-in links are printed directly to the `web` container logs:

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps logs -f web
```

### Option B: SMTP

Set `EMAIL_PROVIDER=smtp` and configure **either** a single `SMTP_URL` **or** discrete `SMTP_*` variables (if `SMTP_URL` is set, it takes precedence over `SMTP_HOST`/`SMTP_PORT`):

```dotenv
EMAIL_PROVIDER=smtp
AUTH_EMAIL_FROM=NoGaps <login@your-domain.com>

# Option 1: Single connection URL
SMTP_URL=smtps://user:pass@smtp.example.com:465

# Option 2: Discrete settings (used when SMTP_URL is empty)
# SMTP_HOST=smtp.example.com
# SMTP_PORT=587
# SMTP_SECURE=false
# SMTP_USER=your-smtp-username
# SMTP_PASS=your-smtp-password
```

- `SMTP_PORT` defaults to `587` when omitted.
- `SMTP_SECURE` accepts `true` or `false`; when omitted, it defaults to `true` for port `465` and `false` for all other ports (STARTTLS).
- `SMTP_USER` and `SMTP_PASS` are optional if your SMTP relay allows unauthenticated submissions.
- Set `AUTH_EMAIL_FROM` to a sender address authorized by your SMTP provider.

Apply changes by recreating the `web` container:

```bash
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d web
```

### Option C: AWS SES

Set `EMAIL_PROVIDER=ses` and a verified SES sender address in `docker/.env.vps`:

```dotenv
EMAIL_PROVIDER=ses
AUTH_EMAIL_FROM=NoGaps <login@your-verified-domain.com>
```

NoGaps instantiates `new SESClient({})` from `@aws-sdk/client-ses`, which relies on the standard AWS SDK v3 credential provider chain:

- **IAM Instance Role (EC2 / ECS)**: If your VPS runs on AWS with an attached IAM role granting `ses:SendEmail` permission, set `AWS_REGION` for the `web` service.
- **Static IAM Credentials**: On a non-AWS VPS, pass `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` (and `AWS_SESSION_TOKEN` if using temporary credentials) into the `web` container—or mount a read-only `~/.aws` directory.

Because `docker/docker-compose.vps.yml` does not forward `AWS_*` variables by default, create a Compose override file (for example, `docker/docker-compose.ses.yml`):

```yaml
services:
  web:
    environment:
      AWS_REGION: ${AWS_REGION:-us-east-1}
      AWS_ACCESS_KEY_ID: ${AWS_ACCESS_KEY_ID}
      AWS_SECRET_ACCESS_KEY: ${AWS_SECRET_ACCESS_KEY}
```

Add `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and `AWS_SECRET_ACCESS_KEY` to `docker/.env.vps`, then start the stack with both Compose files:

```bash
docker compose -f docker/docker-compose.vps.yml -f docker/docker-compose.ses.yml --env-file docker/.env.vps up -d
```

Make sure the `AUTH_EMAIL_FROM` domain or email address is verified in AWS SES, and request production access if your SES account is still in sandbox mode.

## Optional Google OAuth Setup

Google OAuth works with Tailscale HTTPS URLs (`https://<TS_HOSTNAME>.<your-tailnet>.ts.net`) without exposing your server publicly because the OAuth redirect happens in the user's browser on the tailnet.

1. Open [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
2. Create an **OAuth 2.0 Client ID** with application type **Web application**.
3. Add your Tailscale URL under **Authorized JavaScript origins**:
   ```text
   https://<TS_HOSTNAME>.<your-tailnet>.ts.net
   ```
4. Add the Auth.js callback URL under **Authorized redirect URIs**:
   ```text
   https://<TS_HOSTNAME>.<your-tailnet>.ts.net/api/auth/callback/google
   ```
5. Copy the Client ID and Client Secret into `docker/.env.vps`:
   ```dotenv
   AUTH_GOOGLE_ID=your-google-client-id.apps.googleusercontent.com
   AUTH_GOOGLE_SECRET=your-google-client-secret
   ```
6. Recreate the `web` service:
   ```bash
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d web
   ```

Stored OAuth access and refresh tokens are encrypted at rest using `INTEGRATION_ENCRYPTION_KEY`.

## Workspace Storage: Git vs. S3

NoGaps supports two workspace storage backends:

| Backend             | When to Choose                                                                                                                                                                            | How It Is Configured                                                                                                                                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Git** _(default)_ | Best for most single-VPS deployments. Stores Markdown pages, frontmatter, and attachments in bare Git repositories with full revision history and diffs, with no extra services required. | Automatically enabled on the shared `workspace-data` volume (`GIT_REPOS_PATH=/data/repos` in both `web` and `collab`).                                                                                                                                                             |
| **S3** _(optional)_ | Useful if you prefer S3-compatible object storage (either self-hosted RustFS or an external provider such as AWS S3, Cloudflare R2, or MinIO).                                            | Launch with `--profile s3` to use the bundled RustFS service (`S3_ENDPOINT=http://rustfs:9000`), or point `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, and `S3_REGION` in `docker/.env.vps` at an external S3-compatible service without enabling `--profile s3`. |

## Persistent Volumes, Backups, Restore, and Upgrades

### Persistent Volumes

`docker/docker-compose.vps.yml` declares six named Docker volumes (prefixed with the Compose project name, typically `docker_` when invoked with `-f docker/docker-compose.vps.yml`):

| Volume            | Mounted In                | Path                       | Contents                                                                                                     |
| ----------------- | ------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `tailscale-state` | `tailscale`               | `/var/lib/tailscale`       | Tailscale node identity, machine keys, and TLS certificate state                                             |
| `postgres-data`   | `postgres`                | `/var/lib/postgresql/data` | PostgreSQL 17 database (users, workspaces, spaces, page metadata, permissions, comments, webhooks, API keys) |
| `valkey-data`     | `valkey`                  | `/data`                    | Valkey AOF persistence (BullMQ webhook/GitHub sync queues and rate-limit state)                              |
| `workspace-data`  | `web`, `collab`           | `/data`                    | Bare Git repositories (`/data/repos`) and workspace files                                                    |
| `rustfs-data`     | `rustfs` (`--profile s3`) | `/data`                    | RustFS S3 bucket objects                                                                                     |
| `rustfs-logs`     | `rustfs` (`--profile s3`) | `/app/logs`                | RustFS operational logs                                                                                      |

Verify the exact volume names on your host before running backup commands:

```bash
{% raw %}docker volume ls --filter name=nogaps --format '{{.Name}}'{% endraw %}
# Or list all volumes created by the Compose project:
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps config --volumes
```

In the commands below, set `PROJECT` to your Compose project prefix (by default `docker`, so volumes are named `docker_postgres-data`, `docker_workspace-data`, etc.).

### Backing Up Persistent Data

1. **Create a timestamped backup directory** and back up `docker/.env.vps` separately in a secure location (it contains `AUTH_SECRET` and `INTEGRATION_ENCRYPTION_KEY`, which are required to decrypt stored tokens and secrets):

   ```bash
   BACKUP_DIR="$HOME/nogaps-backups/$(date -u +%Y%m%dT%H%M%SZ)"
   PROJECT="docker"
   mkdir -p "$BACKUP_DIR"
   ```

2. **Create a logical PostgreSQL dump** while `postgres` is running:

   ```bash
   set -a && source docker/.env.vps && set +a
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps exec -T postgres \
     pg_dump -U "${POSTGRES_ADMIN_USER:-nogaps_admin}" -d "${POSTGRES_DB:-nogaps}" -Fc \
     > "$BACKUP_DIR/postgres.dump"
   ```

3. **Stop writers (`web`, `collab`, and `rustfs` if enabled)** for consistent filesystem snapshots, then archive the Docker volumes:

   ```bash
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 stop web collab rustfs

   for vol in tailscale-state postgres-data valkey-data workspace-data rustfs-data rustfs-logs; do
     if docker volume inspect "${PROJECT}_${vol}" >/dev/null 2>&1; then
       docker run --rm \
         -v "${PROJECT}_${vol}:/source:ro" \
         -v "$BACKUP_DIR:/backup" \
         alpine tar czf "/backup/${vol}.tar.gz" -C /source .
     fi
   done

   # Restart services (omit `--profile s3` if you do not run RustFS)
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps start web collab
   # Or with RustFS:
   # docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 start web collab rustfs
   ```

   > **Tip:** `postgres.dump` provides a portable logical backup across PostgreSQL minor/major versions, while `postgres-data.tar.gz` provides a raw volume snapshot. `rustfs-logs` contains only operational logs and is optional to retain long-term.

### Restoring from Backup

1. **Stop the application stack** (keeping `postgres` running only when restoring via `pg_restore`, or stop everything for full volume restores):

   ```bash
   BACKUP_DIR="$HOME/nogaps-backups/<timestamp>"
   PROJECT="docker"
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 stop
   ```

2. **Restore non-database volumes** (`tailscale-state`, `valkey-data`, `workspace-data`, and if using `--profile s3`, `rustfs-data` and `rustfs-logs`):

   ```bash
   for vol in tailscale-state valkey-data workspace-data rustfs-data rustfs-logs; do
     if [[ -f "$BACKUP_DIR/${vol}.tar.gz" ]]; then
       docker volume create "${PROJECT}_${vol}" >/dev/null
       docker run --rm \
         -v "${PROJECT}_${vol}:/target" \
         -v "$BACKUP_DIR:/backup:ro" \
         alpine sh -c "rm -rf /target/* /target/.[!.]* /target/..?* && tar xzf /backup/${vol}.tar.gz -C /target"
     fi
   done
   ```

3. **Restore PostgreSQL from `postgres.dump`**:

   ```bash
   set -a && source docker/.env.vps && set +a
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d postgres
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps exec -T postgres \
     pg_restore -U "${POSTGRES_ADMIN_USER:-nogaps_admin}" -d "${POSTGRES_DB:-nogaps}" --clean --if-exists \
     < "$BACKUP_DIR/postgres.dump"
   ```

4. **Bring the stack back up** (include `--profile s3` if you run RustFS):

   ```bash
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d
   ```

### Upgrading Images

1. **Back up your database and volumes** using the steps above.
2. **Pull the latest repository changes** (for updated Compose files or scripts):
   ```bash
   git pull --ff-only
   ```
3. _(Optional)_ **Pin a specific release** by updating `NOGAPS_WEB_IMAGE` and `NOGAPS_COLLAB_IMAGE` in `docker/.env.vps` (for example, to a specific commit SHA tag on GHCR).
4. **Pull updated images and recreate containers**:

   ```bash
   # Standard (Git-backed) deployment:
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps pull
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d

   # With RustFS S3 storage:
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 pull
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps --profile s3 up -d
   ```

   The one-shot `migrate` service automatically runs before `web` and `collab` start and applies any pending Drizzle schema migrations and RLS updates.

5. **Verify the upgrade**:
   ```bash
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps ps
   docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps logs --tail=50 migrate web collab
   ```
