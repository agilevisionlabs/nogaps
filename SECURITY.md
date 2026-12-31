# Security Policy

## Reporting a Vulnerability

We take security seriously, especially given NoGaps' multi-tenant architecture and support for private workspaces, API keys, webhooks, and AI agent integrations.

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, please report them privately using GitHub Security Advisories:

- **GitHub Private Vulnerability Reporting:** [Report a vulnerability](https://github.com/agilevisionlabs/nogaps/security/advisories/new)

Please include as much of the following as possible:

- A clear description of the vulnerability and its potential impact
- Steps to reproduce or a proof-of-concept
- Affected endpoints, components, or commit SHA
- Any suggested mitigations (optional)

We aim to acknowledge reports within **3 business days** and coordinate a fix and disclosure timeline with you.

## Security Architecture Highlights

- **Tenant isolation:** PostgreSQL Row-Level Security (RLS) enforced across tenant tables via a dedicated non-superuser `nogaps_app` role and transaction-scoped `withWorkspace()` helper.
- **Secret protection:** Stored integration credentials, OAuth tokens, and webhook signing secrets are encrypted at rest with AES-256-GCM + AAD (`packages/shared/src/secret-box.ts`) with key-rotation support.
- **SSRF defense:** Webhook delivery uses DNS-pinned connections and blocks private, loopback, link-local, metadata, and reserved IPv4/IPv6 ranges.
- **Session & collab auth:** Database-backed Auth.js sessions; Hocuspocus collaboration tokens use HKDF-derived keys and re-verify live workspace/page edit permissions on connect.
- **Production hardening:** E2E test routes (`/api/dev/*`) are disabled whenever `NODE_ENV=production` or `ALLOW_E2E_LOGIN !== 'true'`.
