---
title: REST API v1
parent: Developers
nav_order: 1
description: Workspace-scoped REST API v1 reference covering authentication, rate limits, pages, spaces, comments, members, search, API keys, and webhooks.
---

# REST API v1 Reference

NoGaps exposes a workspace-scoped REST API under `/api/v1/*` for managing pages, spaces, comments, workspace members, search, API keys, and webhooks.

All request and response bodies use JSON (`Content-Type: application/json`), and every endpoint enforces PostgreSQL Row-Level Security (RLS) scoped to the workspace bound to your API key.

## Authentication

Every REST API v1 endpoint requires an `Authorization` header with a Bearer token:

```http
Authorization: Bearer ngp_<token>
```

### API Key Format & Storage

- **Prefix**: Keys start with `ngp_` followed by 32 random bytes encoded as URL-safe Base64 (`base64url`).
- **Visible prefix**: Only the first 8 characters (for example, `ngp_aB3d`) are stored in plaintext for display in the UI and API responses.
- **Hashing**: Keys are hashed with **SHA-256** before being stored in PostgreSQL. The raw key is shown only once at creation time and cannot be retrieved later.
- **Lifecycle**: Keys can optionally have an expiration timestamp (`expiresAt`) and can be revoked at any time. Revoked or expired keys are rejected with `401 Unauthorized`. Each valid request updates `lastUsedAt` asynchronously.

Create keys from **Settings -> API Keys** (`/<workspaceSlug>/settings/api-keys`) or via `POST /api/v1/api-keys`.

![API Keys settings page showing key creation form and MCP server setup](/assets/screenshots/api-keys.png)

### Workspace Role Inheritance

An API key is bound to both a single workspace and the user who created it:

- Each request inherits the creator's **current** workspace role (`owner`, `admin`, `member`, or `guest`) from `workspace_members`.
- If the creator's role changes, the key's effective permissions change immediately.
- If the creator is removed from the workspace, the key stops authenticating (`401`).
- Space visibility (`open` vs. `private`) and per-page permissions are enforced on every request.
- Administrative endpoints (`members`, `api-keys`, `webhooks`, and `POST /api/v1/spaces`) require at least the `admin` role (`owner` or `admin`).

## Rate Limits

Rate limiting is backed by Redis/Valkey (with a bounded in-memory fallback when Redis is unavailable):

| Scope                      | Limit                                  | Window     | Bucket Key       |
| -------------------------- | -------------------------------------- | ---------- | ---------------- |
| Authentication failures    | **20 requests / minute** per client IP | 60 seconds | `auth-fail:<ip>` |
| Authenticated API requests | **600 requests / minute** per API key  | 60 seconds | `api:<keyId>`    |

When either limit is exceeded, the API responds with HTTP `429 Too Many Requests`:

```json
{
  "error": "Rate limit exceeded"
}
```

## Error Responses

All errors return a JSON object with a single `error` string field:

```json
{
  "error": "Human-readable error message"
}
```

### Common HTTP Status Codes

| Status | Meaning                                                                                                 | Example Error Messages                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `400`  | Bad Request (invalid UUID, missing/invalid query param, Zod validation error, or domain rule violation) | `"Invalid page ID"`, `"Query parameter 'q' must be 1-200 characters"`                                              |
| `401`  | Unauthorized (missing/malformed header, or invalid/revoked/expired key)                                 | `"Missing Authorization header"`, `"Authorization header must be: Bearer <token>"`, `"Invalid or expired API key"` |
| `403`  | Forbidden (insufficient workspace role or page/space permission)                                        | `"Admin role required"`, `"Admin role required to create spaces"`                                                  |
| `404`  | Not Found (resource does not exist in the workspace or is not accessible to the caller)                 | `"Page not found"`, `"Space not found"`, `"Webhook not found"`, `"API key not found"`                              |
| `429`  | Too Many Requests (auth failure or per-key rate limit exceeded)                                         | `"Rate limit exceeded"`                                                                                            |
| `500`  | Internal Server Error                                                                                   | `"Internal Server Error"`                                                                                          |

---

## Endpoint Summary

| Group    | Method   | Path                                 | Min Role / Permission                     |
| -------- | -------- | ------------------------------------ | ----------------------------------------- |
| Pages    | `GET`    | `/api/v1/pages`                      | Accessible pages (`view_page`)            |
| Pages    | `POST`   | `/api/v1/pages`                      | `edit_page` on target space / parent page |
| Pages    | `GET`    | `/api/v1/pages/:id`                  | `view_page` on page                       |
| Pages    | `PATCH`  | `/api/v1/pages/:id`                  | `edit_page` on page                       |
| Pages    | `DELETE` | `/api/v1/pages/:id`                  | `delete_page` on page                     |
| Spaces   | `GET`    | `/api/v1/spaces`                     | Accessible spaces                         |
| Spaces   | `POST`   | `/api/v1/spaces`                     | `admin`                                   |
| Comments | `GET`    | `/api/v1/comments`                   | `view_page` on `pageId`                   |
| Comments | `POST`   | `/api/v1/comments`                   | `comment` on `pageId`                     |
| Members  | `GET`    | `/api/v1/members`                    | `admin`                                   |
| Search   | `GET`    | `/api/v1/search`                     | Accessible pages                          |
| API Keys | `GET`    | `/api/v1/api-keys`                   | `admin`                                   |
| API Keys | `POST`   | `/api/v1/api-keys`                   | `admin`                                   |
| API Keys | `POST`   | `/api/v1/api-keys/:id/revoke`        | `admin`                                   |
| Webhooks | `GET`    | `/api/v1/webhooks`                   | `admin`                                   |
| Webhooks | `POST`   | `/api/v1/webhooks`                   | `admin`                                   |
| Webhooks | `GET`    | `/api/v1/webhooks/:id`               | `admin`                                   |
| Webhooks | `PATCH`  | `/api/v1/webhooks/:id`               | `admin`                                   |
| Webhooks | `DELETE` | `/api/v1/webhooks/:id`               | `admin`                                   |
| Webhooks | `GET`    | `/api/v1/webhooks/:id/deliveries`    | `admin`                                   |
| Webhooks | `POST`   | `/api/v1/webhooks/:id/rotate-secret` | `admin`                                   |
| Webhooks | `POST`   | `/api/v1/webhooks/:id/test`          | `admin`                                   |

---

## Pages

### List Pages

`GET /api/v1/pages`

Returns non-deleted pages accessible to the authenticated user in the workspace, ordered by `sortOrder`. Returns metadata only; use `GET /api/v1/pages/:id` to retrieve Markdown content.

**Query Parameters**

| Parameter | Type        | Required | Description                       |
| --------- | ----------- | -------- | --------------------------------- |
| `spaceId` | UUID string | No       | Filter results to a single space. |

**Response (`200 OK`)**

```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "spaceId": "11111111-1111-1111-1111-111111111111",
    "parentPageId": null,
    "filePath": "engineering/getting-started.md",
    "title": "Getting Started",
    "sortOrder": 0,
    "lastModifiedAt": "2026-04-01T12:00:00.000Z",
    "createdAt": "2026-03-20T09:30:00.000Z"
  }
]
```

**Errors**

- `400`: Invalid `spaceId` UUID (`"Invalid spaceId"`).
- `404`: `spaceId` was provided but does not exist or is not accessible (`"Space not found"`).

### Create Page

`POST /api/v1/pages`

Creates a new Markdown page in the workspace storage backend (Git or S3), indexes it for full-text search, and emits a `page.created` webhook event.

**Permissions**: Requires `edit_page` on `spaceId` (or on `parentPageId` when creating a child page).

**Request Body**

| Field          | Type        | Required | Constraints                                                                |
| -------------- | ----------- | -------- | -------------------------------------------------------------------------- |
| `title`        | string      | Yes      | 1–200 characters                                                           |
| `spaceId`      | UUID string | Yes      | Target space ID                                                            |
| `parentPageId` | UUID string | No       | Optional parent page ID (must belong to `spaceId`)                         |
| `content`      | string      | No       | Markdown body without frontmatter, max 2,000,000 characters (default `""`) |

**Example**

```bash
curl -X POST https://your-nogaps-host/api/v1/pages \
  -H "Authorization: Bearer ngp_YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Release Checklist",
    "spaceId": "11111111-1111-1111-1111-111111111111",
    "content": "# Release Checklist\n\n- Run tests\n- Tag release\n"
  }'
```

**Response (`201 Created`)**: Returns the created page database record (including `id`, `workspaceId`, `spaceId`, `parentPageId`, `filePath`, `title`, `lastRevisionId`, `lastModifiedAt`, `lastModifiedBy`, `createdAt`).

**Errors**

- `400`: Invalid body or `parentPageId` belongs to a different space (`"Parent page must belong to the same space"`).
- `403` / `404`: Caller lacks `edit_page` access or space/parent page does not exist.

### Get Page

`GET /api/v1/pages/:id`

Fetches a single page's metadata along with its parsed Markdown body (`content`) and YAML frontmatter (`frontmatter`) from the workspace storage backend.

**Path Parameters**

| Parameter | Type        | Description |
| --------- | ----------- | ----------- |
| `id`      | UUID string | Page ID     |

**Permissions**: Requires `view_page` on the page.

**Response (`200 OK`)**

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "workspaceId": "22222222-2222-2222-2222-222222222222",
  "spaceId": "11111111-1111-1111-1111-111111111111",
  "parentPageId": null,
  "filePath": "engineering/release-checklist.md",
  "title": "Release Checklist",
  "sortOrder": 0,
  "lastRevisionId": "a1b2c3d4",
  "lastModifiedAt": "2026-04-01T12:00:00.000Z",
  "createdAt": "2026-04-01T12:00:00.000Z",
  "frontmatter": {
    "title": "Release Checklist",
    "authors": ["Ada Lovelace"]
  },
  "content": "# Release Checklist\n\n- Run tests\n- Tag release\n"
}
```

**Errors**

- `400`: Invalid UUID (`"Invalid page ID"`).
- `403` / `404`: Caller lacks `view_page` permission or page does not exist.

### Update Page

`PATCH /api/v1/pages/:id`

Updates a page's `title` and/or replaces its full Markdown `content`, writes a new revision to the workspace storage backend, refreshes full-text search indexes, revalidates published slugs, and emits a `page.updated` webhook event.

**Permissions**: Requires `edit_page` on the page.

**Request Body**

| Field     | Type   | Required | Constraints                                                                                       |
| --------- | ------ | -------- | ------------------------------------------------------------------------------------------------- |
| `title`   | string | No       | 1–200 characters (defaults to existing title)                                                     |
| `content` | string | No       | Full Markdown body excluding frontmatter, max 2,000,000 characters (defaults to existing content) |

**Response (`200 OK`)**: Returns the updated page database record.

**Errors**

- `400`: Invalid page ID or invalid request body.
- `403` / `404`: Caller lacks `edit_page` permission or page does not exist.

### Delete Page

`DELETE /api/v1/pages/:id`

Soft-deletes a page by setting `deletedAt`, revalidates published slugs, and emits a `page.deleted` webhook event. Deleted pages can be restored from the web UI.

**Permissions**: Requires `delete_page` on the page.

**Response (`200 OK`)**

```json
{
  "success": true
}
```

**Errors**

- `400`: Invalid page ID (`"Invalid page ID"`).
- `403` / `404`: Caller lacks `delete_page` permission or page does not exist.

---

## Spaces

### List Spaces

`GET /api/v1/spaces`

Lists all spaces in the workspace accessible to the authenticated user.

**Response (`200 OK`)**

```json
[
  {
    "id": "11111111-1111-1111-1111-111111111111",
    "name": "Engineering",
    "slug": "engineering",
    "icon": "code",
    "description": "Architecture docs and runbooks",
    "visibility": "open",
    "sortOrder": 0,
    "createdAt": "2026-03-01T10:00:00.000Z"
  }
]
```

### Create Space

`POST /api/v1/spaces`

Creates a new space in the workspace and emits a `space.created` webhook event.

**Permissions**: Requires `admin` or `owner` role.

**Request Body**

| Field         | Type                  | Required | Constraints                                                      |
| ------------- | --------------------- | -------- | ---------------------------------------------------------------- |
| `name`        | string                | Yes      | 1–100 characters                                                 |
| `slug`        | string                | Yes      | 1–50 characters, matches `^[a-z0-9-]+$` (also used as `gitPath`) |
| `icon`        | string                | No       | Optional icon identifier                                         |
| `description` | string                | No       | Max 500 characters                                               |
| `visibility`  | `"open" \| "private"` | No       | Defaults to `"open"`                                             |

**Response (`201 Created`)**: Returns the created space database record.

**Errors**

- `400`: Invalid request body.
- `403`: Caller does not have `admin` role (`"Admin role required to create spaces"`).

---

## Comments

### List Comments

`GET /api/v1/comments`

Lists all comments on a page, ordered chronologically by `createdAt`.

**Query Parameters**

| Parameter | Type        | Required | Description    |
| --------- | ----------- | -------- | -------------- |
| `pageId`  | UUID string | Yes      | Target page ID |

**Permissions**: Requires `view_page` on `pageId`.

**Response (`200 OK`)**: Array of comment records (`id`, `workspaceId`, `pageId`, `authorId`, `body`, `blockId`, `parentId`, `resolvedAt`, `createdAt`, `updatedAt`).

**Errors**

- `400`: Missing `pageId` (`"Query parameter 'pageId' is required"`) or invalid UUID (`"Invalid pageId"`).
- `403` / `404`: Caller lacks `view_page` permission or page does not exist.

### Create Comment

`POST /api/v1/comments`

Adds a top-level comment or threaded reply to a page and emits a `comment.created` webhook event.

**Permissions**: Requires `comment` permission on `pageId`.

**Request Body**

| Field      | Type        | Required | Constraints                                                      |
| ---------- | ----------- | -------- | ---------------------------------------------------------------- |
| `pageId`   | UUID string | Yes      | Target page ID                                                   |
| `body`     | string      | Yes      | 1–10,000 characters                                              |
| `blockId`  | string      | No       | Optional editor block anchor ID                                  |
| `parentId` | UUID string | No       | Parent comment ID for replies (must belong to the same `pageId`) |

**Response (`201 Created`)**: Returns the created comment record.

**Errors**

- `400`: Validation error or `parentId` belongs to a different page (`"Replies must belong to the same page"`).
- `403`: Caller lacks `comment` permission.
- `404`: Target page or `parentId` comment not found (`"Parent comment not found"`).

---

## Members

### List Workspace Members

`GET /api/v1/members`

Lists all members in the workspace along with their role and user profile fields.

**Permissions**: Requires `admin` or `owner` role.

**Response (`200 OK`)**

```json
[
  {
    "userId": "33333333-3333-3333-3333-333333333333",
    "role": "owner",
    "joinedAt": "2026-03-01T10:00:00.000Z",
    "name": "Ada Lovelace",
    "email": "ada@example.com"
  }
]
```

**Errors**

- `403`: Caller does not have `admin` role (`"Admin role required"`).

---

## Search

### Full-Text Search

`GET /api/v1/search`

Runs PostgreSQL full-text search (`plainto_tsquery('english', q)`) across accessible, non-deleted page titles and content. Returns up to 50 matching pages.

**Query Parameters**

| Parameter | Type        | Required | Description                                |
| --------- | ----------- | -------- | ------------------------------------------ |
| `q`       | string      | Yes      | Plain-text search query (1–200 characters) |
| `spaceId` | UUID string | No       | Restrict search to a single space          |

**Response (`200 OK`)**

```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "title": "Release Checklist",
    "spaceId": "11111111-1111-1111-1111-111111111111",
    "filePath": "engineering/release-checklist.md",
    "lastModifiedAt": "2026-04-01T12:00:00.000Z"
  }
]
```

**Errors**

- `400`: `q` missing or outside 1–200 characters (`"Query parameter 'q' must be 1-200 characters"`), or invalid `spaceId` UUID (`"Invalid spaceId"`).
- `404`: `spaceId` was provided but does not exist or is not accessible (`"Space not found"`).

---

## API Keys

### List API Keys

`GET /api/v1/api-keys`

Lists all API keys in the workspace, ordered newest first. Raw keys and hashes are never returned.

**Permissions**: Requires `admin` or `owner` role.

**Response (`200 OK`)**

```json
[
  {
    "id": "44444444-4444-4444-4444-444444444444",
    "name": "CI/CD pipeline",
    "keyPrefix": "ngp_aB3d",
    "createdAt": "2026-04-01T10:00:00.000Z",
    "lastUsedAt": "2026-04-02T08:15:00.000Z",
    "expiresAt": null,
    "revokedAt": null
  }
]
```

**Errors**

- `403`: `"Admin role required"`.

### Create API Key

`POST /api/v1/api-keys`

Creates a new `ngp_` API key owned by the authenticated user in the current workspace. The `raw` key is returned only in this response.

**Permissions**: Requires `admin` or `owner` role.

**Request Body**

| Field       | Type                     | Required | Constraints                   |
| ----------- | ------------------------ | -------- | ----------------------------- |
| `name`      | string                   | Yes      | 1–100 characters              |
| `expiresAt` | ISO 8601 datetime string | No       | Optional expiration timestamp |

**Response (`201 Created`)**

```json
{
  "id": "44444444-4444-4444-4444-444444444444",
  "raw": "ngp_...",
  "prefix": "ngp_aB3d"
}
```

**Errors**

- `400`: Invalid request body.
- `403`: `"Admin role required"`.

### Revoke API Key

`POST /api/v1/api-keys/:id/revoke`

Marks an API key as revoked (`revokedAt = now()`). Revoked keys are immediately rejected on subsequent requests.

**Path Parameters**

| Parameter | Type        | Description |
| --------- | ----------- | ----------- |
| `id`      | UUID string | API key ID  |

**Permissions**: Requires `admin` or `owner` role.

**Response (`200 OK`)**

```json
{
  "success": true
}
```

**Errors**

- `400`: Invalid UUID (`"Invalid API key ID"`).
- `403`: `"Admin role required"`.
- `404`: `"API key not found"`.

---

## Webhooks

All webhook endpoints require the `admin` or `owner` role. Each workspace supports up to **10 webhook endpoints**. Target URLs are validated against SSRF rules (private/loopback addresses are rejected) and delivered with DNS pinning and HMAC-SHA256 signatures.

### Supported Webhook Events

- Pages: `page.created`, `page.updated`, `page.deleted`, `page.restored`, `page.published`, `page.unpublished`
- Comments: `comment.created`, `comment.resolved`, `comment.deleted`
- Spaces: `space.created`, `space.updated`, `space.deleted`
- Members: `member.invited`, `member.joined`
- Sharing & Sync: `share_link.created`, `github.sync.succeeded`, `github.sync.failed`

### Delivery Headers & Signature Verification

Each webhook delivery sends an HTTP `POST` with JSON body `{ id, type, created_at, workspace_id, data }` and headers:

- `X-Nogaps-Signature`: `sha256=<hex HMAC-SHA256 of raw request body using signingSecret>`
- `X-Nogaps-Event`: Event type (for example, `page.updated`)
- `X-Nogaps-Delivery`: Unique delivery UUID
- `User-Agent`: `Nogaps-Webhook/1.0`

### List Webhooks

`GET /api/v1/webhooks`

Lists all webhook endpoints configured in the workspace (newest first). Signing secrets are never returned.

**Response (`200 OK`)**

```json
[
  {
    "id": "66666666-6666-6666-6666-666666666666",
    "url": "https://example.com/webhooks/nogaps",
    "description": "Notify docs pipeline",
    "events": ["page.created", "page.updated"],
    "enabled": true,
    "createdAt": "2026-04-01T10:00:00.000Z",
    "updatedAt": "2026-04-01T10:00:00.000Z"
  }
]
```

**Errors**

- `403`: `"Admin role required"`.

### Create Webhook

`POST /api/v1/webhooks`

Creates a webhook endpoint and returns its generated `signingSecret` (shown once).

**Request Body**

| Field         | Type       | Required | Constraints                                    |
| ------------- | ---------- | -------- | ---------------------------------------------- |
| `url`         | URL string | Yes      | Public HTTP/HTTPS URL passing SSRF validation  |
| `events`      | string[]   | Yes      | At least 1 valid event from the supported list |
| `description` | string     | No       | Max 200 characters                             |

**Response (`201 Created`)**

```json
{
  "id": "66666666-6666-6666-6666-666666666666",
  "signingSecret": "..."
}
```

**Errors**

- `400`: Invalid body, disallowed URL, invalid event type, or workspace limit (10 endpoints) reached.
- `403`: `"Admin role required"`.

### Get Webhook

`GET /api/v1/webhooks/:id`

Returns metadata for a single webhook endpoint.

**Response (`200 OK`)**: Same object shape as an item from `GET /api/v1/webhooks`.

**Errors**

- `400`: `"Invalid webhook ID"`.
- `403`: `"Admin role required"`.
- `404`: `"Webhook not found"`.

### Update Webhook

`PATCH /api/v1/webhooks/:id`

Updates an existing webhook endpoint's URL, subscribed events, description, or enabled state.

**Request Body**

| Field         | Type       | Required | Constraints                 |
| ------------- | ---------- | -------- | --------------------------- |
| `url`         | URL string | No       | Must pass SSRF validation   |
| `events`      | string[]   | No       | At least 1 valid event type |
| `description` | string     | No       | Max 200 characters          |
| `enabled`     | boolean    | No       | Enable or pause deliveries  |

**Response (`200 OK`)**

```json
{
  "success": true
}
```

**Errors**

- `400`: Invalid webhook ID, invalid body, disallowed URL, or invalid event type.
- `403`: `"Admin role required"`.
- `404`: `"Webhook not found"`.

### Delete Webhook

`DELETE /api/v1/webhooks/:id`

Deletes a webhook endpoint and its recorded delivery history.

**Response (`200 OK`)**

```json
{
  "success": true
}
```

**Errors**

- `400`: `"Invalid webhook ID"`.
- `403`: `"Admin role required"`.
- `404`: `"Webhook not found"`.

### List Webhook Deliveries

`GET /api/v1/webhooks/:id/deliveries`

Returns recent delivery attempts for a webhook endpoint, ordered newest first.

**Query Parameters**

| Parameter | Type    | Required | Description                                              |
| --------- | ------- | -------- | -------------------------------------------------------- |
| `limit`   | integer | No       | Number of deliveries to return (default `20`, max `100`) |

**Response (`200 OK`)**

```json
[
  {
    "id": "77777777-7777-7777-7777-777777777777",
    "eventType": "page.updated",
    "eventId": "88888888-8888-8888-8888-888888888888",
    "responseStatus": 200,
    "errorMessage": null,
    "attempt": 1,
    "deliveredAt": "2026-04-02T09:00:00.000Z"
  }
]
```

**Errors**

- `400`: `"Invalid webhook ID"`.
- `403`: `"Admin role required"`.
- `404`: `"Webhook not found"`.

### Rotate Webhook Secret

`POST /api/v1/webhooks/:id/rotate-secret`

Generates and stores a new encrypted signing secret for the webhook endpoint. The previous secret is immediately replaced.

**Response (`200 OK`)**

```json
{
  "signing_secret": "..."
}
```

**Errors**

- `400`: `"Invalid webhook ID"`.
- `403`: `"Admin role required"`.
- `404`: `"Webhook not found"`.

### Send Test Webhook

`POST /api/v1/webhooks/:id/test`

Sends a synchronous test `page.updated` delivery (`data: { "_test": true }`) signed with the endpoint's current secret (10-second timeout, no redirects) and records the attempt in delivery history.

**Response (`200 OK`)**

```json
{
  "deliveryId": "99999999-9999-9999-9999-999999999999",
  "status": 200,
  "success": true
}
```

If the target request fails (for example, timeout or network error), the endpoint still returns `200 OK` with `"status": null`, `"success": false`, and an `"error"` string describing the failure.

**Errors**

- `400`: Invalid webhook ID or unexpected test setup error.
- `403`: `"Admin role required"`.
- `404`: `"Webhook endpoint not found"`.
