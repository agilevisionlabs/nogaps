---
title: Self-Hosting
nav_order: 4
has_children: true
---

# Self-Hosting (Docker Compose + Tailscale)

NoGaps ships with a zero-public-port production Compose stack (`docker/docker-compose.vps.yml`) that exposes the app privately inside your Tailscale tailnet with automatic HTTPS.

For detailed setup instructions and every environment variable, see:

- **[Docker Compose + Tailscale Guide](/self-hosting/docker-tailscale/)** — Tailscale prerequisites, email setup (Console, SMTP, AWS SES), Google OAuth, Git vs. S3 storage, backups, and upgrades.
- **[Configuration Reference](/self-hosting/configuration/)** — Complete reference of every runtime and deployment environment variable.

## Deployment Steps

```bash
git clone https://github.com/agilevisionlabs/nogaps.git
cd nogaps
bash scripts/vps-setup.sh
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps pull
docker compose -f docker/docker-compose.vps.yml --env-file docker/.env.vps up -d
```

## Container Images & Configuration

- Prebuilt multi-arch (`linux/amd64` & `linux/arm64`) images are published to `ghcr.io/agilevisionlabs/nogaps-web` and `ghcr.io/agilevisionlabs/nogaps-collab`.
- Review [`docker/.env.vps.example`](https://github.com/agilevisionlabs/nogaps/blob/main/docker/.env.vps.example) and your generated `docker/.env.vps` to configure `TS_AUTHKEY`, `AUTH_URL`, `EMAIL_PROVIDER` (`console`, `smtp`, or `ses`), and optional Google OAuth credentials.
- Add `--profile s3` to also run RustFS for S3-backed workspaces.

## Security

For production security details and private vulnerability reporting, see [SECURITY.md](https://github.com/agilevisionlabs/nogaps/blob/main/SECURITY.md).
