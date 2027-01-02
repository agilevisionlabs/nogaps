---
title: Webhooks
parent: Integrations
nav_order: 1
description: Configure HMAC-SHA256 signed, SSRF-hardened HTTPS webhook endpoints for 17 workspace events with BullMQ retries and delivery logs.
---

# Webhooks

NoGaps sends real-time HTTP `POST` notifications to HTTPS endpoints you configure whenever workspace events occur. Deliveries are signed with HMAC-SHA256, protected against Server-Side Request Forgery (SSRF) with DNS pinning, and retried automatically via BullMQ.

## Prerequisites & Access

- **Role required:** Workspace **Owner** or **Admin**.
- **Endpoint limit:** Up to **10** webhook endpoints per workspace.
- **Worker process:** Webhook delivery requires Valkey/Redis (`VALKEY_URL` or `REDIS_URL`, defaulting to `redis://localhost:6379`) and the background worker (enabled by default; controlled by `WEBHOOK_WORKER_ENABLED`).

## Creating a Webhook Endpoint

1. Open your workspace and go to **Settings → Webhooks**.
2. Under **Create Webhook Endpoint**:
   - **Webhook URL:** Enter a public `https://` URL (for example, `https://hooks.example.com/nogaps`).
   - **Description (optional):** Add a short label (up to 200 characters).
   - **Events:** Select the event types you want to receive (all 17 events are selected by default).
3. Click **Create Webhook**.
4. **Copy the signing secret immediately.** NoGaps generates a random 32-byte base64url secret, encrypts it at rest, and displays it **only once**. If you lose it, use **Rotate secret** on the endpoint card to generate a new secret.

![Webhooks settings page showing endpoint URL, event checkboxes, and Create Webhook form](/assets/screenshots/webhooks-settings.png)

### Testing and Inspecting Deliveries

- Click **Test** on any endpoint card to send a signed test delivery (`page.updated` with `"data": { "_test": true }`) immediately and view the HTTP status or error message.
- Click **Deliveries** to view the 20 most recent delivery attempts, including event type, HTTP status or error message, attempt number, and timestamp.

## Event Catalog

NoGaps supports **17** webhook event types:

| Category        | Event Type              | Trigger                                                                 |
| --------------- | ----------------------- | ----------------------------------------------------------------------- |
| **Pages**       | `page.created`          | A new page is created.                                                  |
|                 | `page.updated`          | A page's title or content is updated (also used for test deliveries).   |
|                 | `page.deleted`          | A page is moved to trash / deleted.                                     |
|                 | `page.restored`         | A deleted page is restored.                                             |
|                 | `page.published`        | A page is published to a public URL (`/pub/...`).                       |
|                 | `page.unpublished`      | A published page is unpublished.                                        |
| **Comments**    | `comment.created`       | A new comment or reply is posted on a page.                             |
|                 | `comment.resolved`      | A comment thread is marked resolved.                                    |
|                 | `comment.deleted`       | A comment is deleted.                                                   |
| **Spaces**      | `space.created`         | A new space is created.                                                 |
|                 | `space.updated`         | A space's name, visibility, or settings are updated.                    |
|                 | `space.deleted`         | A space is deleted.                                                     |
| **Members**     | `member.invited`        | A new member is invited to the workspace.                               |
|                 | `member.joined`         | An invited member joins the workspace.                                  |
| **Sharing**     | `share_link.created`    | A private share link is created for a page.                             |
| **GitHub Sync** | `github.sync.succeeded` | A [GitHub workspace sync](./github-sync.md) run completes successfully. |
|                 | `github.sync.failed`    | A [GitHub workspace sync](./github-sync.md) run fails.                  |

### GitHub Sync Event Payloads

When subscribing to GitHub sync notifications:

- **`github.sync.succeeded`** `data` fields:
  - `integration_id` (`string`): Integration UUID.
  - `repo_url` (`string`): Canonical `https://github.com/<owner>/<repo>` URL.
  - `branch` (`string`): Target branch name.
  - `commit_sha` (`string`): Head commit SHA pushed to GitHub.
  - `up_to_date` (`boolean`): `true` if the remote branch already matched the local head and no push was needed.
  - `trigger` (`"scheduled" | "manual" | "initial"`): What initiated the sync run.
- **`github.sync.failed`** `data` fields:
  - `integration_id` (`string`): Integration UUID.
  - `error` (`string`): Failure message (truncated to 500 characters).
  - `trigger` (`"scheduled" | "manual" | "initial"`): What initiated the sync run.

## Payload Format & Delivery Headers

Every webhook delivery is an HTTP `POST` request with a JSON body matching the `WebhookPayload` schema:

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "github.sync.succeeded",
  "created_at": "2027-01-01T12:00:00.000Z",
  "workspace_id": "123e4567-e89b-12d3-a456-426614174000",
  "data": {
    "integration_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    "repo_url": "https://github.com/example-org/example-docs",
    "branch": "main",
    "commit_sha": "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
    "up_to_date": false,
    "trigger": "scheduled"
  }
}
```

### Payload Fields

| Field          | Type                | Description                                                                      |
| -------------- | ------------------- | -------------------------------------------------------------------------------- |
| `id`           | `string` (UUID)     | Unique identifier for the event. Stable across retry attempts for deduplication. |
| `type`         | `string`            | One of the 17 event types listed above.                                          |
| `created_at`   | `string` (ISO 8601) | UTC timestamp when the event was emitted.                                        |
| `workspace_id` | `string` (UUID)     | Identifier of the workspace that emitted the event.                              |
| `data`         | `object`            | Event-specific JSON payload.                                                     |

### HTTP Headers

| Header               | Example / Value                        | Description                                                                                |
| -------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `Content-Type`       | `application/json`                     | Request body is UTF-8 JSON.                                                                |
| `X-Nogaps-Signature` | `sha256=<64-char-hex>`                 | HMAC-SHA256 digest of the raw JSON request body, keyed with the endpoint's signing secret. |
| `X-Nogaps-Event`     | `page.updated`                         | The event type (same as `payload.type`).                                                   |
| `X-Nogaps-Delivery`  | `7c9e6679-7425-40de-944b-e07fc1f90ae7` | Unique UUID for this specific delivery attempt.                                            |
| `User-Agent`         | `Nogaps-Webhook/1.0`                   | Identifies the NoGaps webhook client.                                                      |

## Verifying Signatures (HMAC-SHA256)

Always verify `X-Nogaps-Signature` against the **raw, unparsed request body bytes** using a constant-time comparison before processing the event. Re-serializing parsed JSON can alter key ordering or whitespace and cause valid signatures to fail verification.

### Node.js

```js
import crypto from 'node:crypto';

/**
 * Verify a NoGaps webhook signature against the raw request body.
 *
 * @param {string | Buffer} rawBody - Exact raw HTTP request body
 * @param {string | undefined} signatureHeader - Value of the X-Nogaps-Signature header
 * @param {string} signingSecret - Endpoint signing secret from NoGaps
 * @returns {boolean}
 */
export function verifyNogapsSignature(rawBody, signatureHeader, signingSecret) {
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const expected = `sha256=${crypto
    .createHmac('sha256', signingSecret)
    .update(rawBody)
    .digest('hex')}`;

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureHeader, 'utf8');

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}
```

### Python

```python
import hashlib
import hmac


def verify_nogaps_signature(
    raw_body: bytes,
    signature_header: str | None,
    signing_secret: str,
) -> bool:
    """Verify a NoGaps webhook signature against the raw request body bytes."""
    if not signature_header or not signature_header.startswith("sha256="):
        return False

    digest = hmac.new(
        signing_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()
    expected = f"sha256={digest}"

    return hmac.compare_digest(expected, signature_header)
```

## Delivery Rules, Retries & Worker Configuration

- **Success criteria:** Any `2xx` HTTP status (`200`–`299`) is treated as a successful delivery. Non-2xx responses and network errors are recorded as failed attempts.
- **Timeout:** Each delivery request enforces a **10-second** timeout (`AbortSignal.timeout(10_000)`). Acknowledge webhooks quickly (for example, enqueue work asynchronously and return `200 OK`).
- **Redirects rejected:** Requests are sent with `redirect: 'error'`. Endpoints returning `301`, `302`, `307`, or `308` redirects fail immediately and are not followed.
- **Response body cap:** NoGaps reads up to 10 KB (`10,240` bytes) of the response body and stores up to `10,000` characters in delivery logs.
- **BullMQ retries:** Failed jobs on the `nogaps-webhook-delivery` queue are retried up to **5 total attempts** with **5-second exponential backoff** (delays of 5s, 10s, 20s, and 40s between retries). Worker concurrency is `5`.
- **Worker toggle:** Set `WEBHOOK_WORKER_ENABLED=false` in the web server environment to disable the background webhook worker (for example, on web replicas that should not process queue jobs). Any other value (or unset) enables the worker.

## SSRF Target Validation & Local Development

To prevent Server-Side Request Forgery (SSRF), NoGaps validates every target URL both when saving an endpoint and immediately before every delivery attempt:

- **HTTPS required:** Only `https://` URLs are accepted by default. Non-HTTP(S) schemes are always rejected.
- **No embedded credentials:** URLs containing a username or password (such as `https://user:pass@example.com/hook`) are rejected.
- **Localhost blocked:** `localhost` and any `*.localhost` hostname are rejected.
- **DNS pinning:** NoGaps resolves `A` and `AAAA` records and connects using a DNS-pinned Undici dispatcher that re-validates resolved IPs at socket connection time to prevent DNS rebinding attacks. If **any** resolved IP is non-public, the entire target is rejected.
- **Blocked IPv4 ranges** (and any non-unicast IPv4 address):
  - `0.0.0.0/8` (current network)
  - `10.0.0.0/8` (private RFC 1918)
  - `100.64.0.0/10` (carrier-grade NAT)
  - `127.0.0.0/8` (loopback)
  - `169.254.0.0/16` (link-local / cloud metadata)
  - `172.16.0.0/12` (private RFC 1918)
  - `192.0.0.0/24` (IETF protocol assignments)
  - `192.168.0.0/16` (private RFC 1918)
  - `198.18.0.0/15` (benchmarking)
  - `224.0.0.0/4` (multicast)
  - `240.0.0.0/4` (reserved)
- **Blocked IPv6 ranges** (plus IPv4-mapped IPv6 addresses checked against the IPv4 list, and any non-unicast IPv6 address):
  - `::/128` (unspecified)
  - `::1/128` (loopback)
  - `::/96` (IPv4-compatible)
  - `fc00::/7` (unique local)
  - `fe80::/10` (link-local)
  - `64:ff9b::/96` (NAT64 well-known prefix)
  - `ff00::/8` (multicast)

### Local Development Overrides

When testing webhooks locally against a non-production receiver, you can set the following server environment variables:

| Environment Variable           | Effect                                                                 | Production Behavior                                                                                      |
| ------------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `ALLOW_INSECURE_WEBHOOKS=true` | Permits `http://` webhook URLs on the server.                          | Honored if explicitly set; **do not enable in production**.                                              |
| `ALLOW_LOCAL_WEBHOOKS=true`    | Permits `localhost`, `*.localhost`, and private/reserved IP addresses. | **Ignored when `NODE_ENV=production`** — private and localhost targets are always blocked in production. |

> **Note:** The **Settings → Webhooks** UI form validates that the URL begins with `https://`. For local testing without modifying the UI, use an HTTPS tunnel (such as Tailscale Funnel or a reverse proxy with TLS) or configure a local HTTPS endpoint alongside `ALLOW_LOCAL_WEBHOOKS=true`.

## Troubleshooting

- **Signature verification fails:** Confirm your handler reads the raw request body bytes before JSON parsing, strips no trailing whitespace, and uses the current secret (rotating a secret invalidates the previous one immediately).
- **`redirect` error in delivery logs:** Your receiver URL returned a `3xx` redirect (for example, trailing-slash or HTTP-to-HTTPS redirect). Update the webhook URL to the final canonical `https://` endpoint.
- **Timeout after 10 seconds:** Move slow downstream work (database writes, external API calls) into a background job and return `200 OK` immediately after verifying the signature.
- **`URL resolves to a private or reserved IP address` or `Localhost URLs are not allowed`:** Ensure the endpoint hostname resolves only to public unicast IP addresses, or enable `ALLOW_LOCAL_WEBHOOKS=true` in a non-production environment.
- **Events are not delivered at all:** Verify that the endpoint is **Active** (not disabled), subscribed to the event type, Valkey/Redis is reachable, and `WEBHOOK_WORKER_ENABLED` is not set to `false`.
