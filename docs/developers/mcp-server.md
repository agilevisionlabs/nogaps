---
title: MCP Server
parent: Developers
nav_order: 2
description: Connect AI agents such as Claude Code, Cursor, and Claude Desktop to your NoGaps workspace over Streamable HTTP (/api/mcp).
---

# MCP Server Reference

NoGaps includes a built-in [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server so AI agents such as Claude Code, Cursor, and Claude Desktop can search, inspect, read, create, patch, and delete pages in a workspace.

## Transport & Endpoint

- **Endpoint**: `POST /api/mcp` (for example, `https://your-nogaps-host/api/mcp`)
- **Transport**: Streamable HTTP (JSON-RPC payloads sent via HTTP `POST`)
- **Server info**: `name: "nogaps"`, `version: "0.1.0"`
- **Capabilities**: `tools` (`maxSubscriptions: 0`)
- **Execution timeout**: 60 seconds per request (`maxDuration = 60`)

## Authentication, Role Scopes, and Rate Limits

### Authentication

The MCP server uses the same workspace API keys (`ngp_` prefix, SHA-256 hashed) as the [REST API v1](./rest-api.md):

```http
Authorization: Bearer ngp_<token>
```

Create a key in **Settings -> API Keys** (`/<workspaceSlug>/settings/api-keys`). Keys are bound to the workspace and inherit the creating user's current workspace role (`owner`, `admin`, `member`, or `guest`).

![API Keys and MCP server settings showing the /api/mcp endpoint and available MCP tools](/assets/screenshots/api-keys.png)

### Role-Based Scopes

When a Bearer token is verified, the MCP auth layer assigns scopes based on the user's workspace role:

| Workspace Role             | Assigned MCP Scopes           | Effective Access                                                                           |
| -------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| `guest`                    | `nogaps:read`                 | Read-only access to spaces and pages permitted by space/page RBAC                          |
| `member`, `admin`, `owner` | `nogaps:read`, `nogaps:write` | Read and write access subject to space/page RBAC (`view_page`, `edit_page`, `delete_page`) |

Every tool call executes inside PostgreSQL Row-Level Security (`withWorkspace`) and checks fine-grained space and page permissions before reading or mutating data.

### Rate Limits

Rate limits are enforced via Redis/Valkey (with a bounded in-memory fallback):

| Scope                      | Limit                                  | Window     | Bucket Key       |
| -------------------------- | -------------------------------------- | ---------- | ---------------- |
| Authentication failures    | **20 requests / minute** per client IP | 60 seconds | `auth-fail:<ip>` |
| Authenticated MCP requests | **600 requests / minute** per API key  | 60 seconds | `mcp:<keyId>`    |

Note that authenticated MCP requests use the `mcp:<keyId>` bucket, separate from REST API v1's `api:<keyId>` bucket, while failed authentication attempts share the per-IP `auth-fail:<ip>` bucket.

---

## Client Configuration

Replace `https://your-nogaps-host` with your NoGaps URL (for local development, `http://localhost:4000`) and `YOUR_API_KEY` with an `ngp_` API key.

### Claude Code

Add NoGaps directly via the Claude Code CLI:

```bash
claude mcp add --transport http nogaps "https://your-nogaps-host/api/mcp" \
  --header "Authorization: Bearer YOUR_API_KEY"
```

### Cursor

Add the following entry to `.cursor/mcp.json` (project-level) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "nogaps": {
      "url": "https://your-nogaps-host/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}
```

### Claude Desktop

Add the following entry to your `claude_desktop_config.json`:

- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`

```json
{
  "mcpServers": {
    "nogaps": {
      "url": "https://your-nogaps-host/api/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_API_KEY"
      }
    }
  }
}
```

If your Claude Desktop version requires a stdio bridge for remote Streamable HTTP servers with custom headers, you can use `mcp-remote`:

```json
{
  "mcpServers": {
    "nogaps": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://your-nogaps-host/api/mcp",
        "--header",
        "Authorization: Bearer YOUR_API_KEY"
      ]
    }
  }
}
```

---

## Response & Error Conventions

- Successful tool calls return MCP text content (`content: [{ type: "text", text: "<JSON string>" }]`).
- Domain, validation, or permission errors return `{ content: [{ type: "text", text: "<error message>" }], isError: true }`.
- Write tools (`create_page`, `update_page`, `patch_page`, `delete_page`) persist changes through the workspace storage backend (Git or S3), update full-text search indexes, revalidate published page slugs, reset active collaboration docs (on updates/patches), and emit `page.created`, `page.updated`, or `page.deleted` webhooks.

---

## Available Tools (15)

| Tool                 | Group     | Read-Only        | Description                                                                 |
| -------------------- | --------- | ---------------- | --------------------------------------------------------------------------- |
| `get_workspace_info` | Workspace | Yes              | Return metadata for the workspace bound to the token                        |
| `list_spaces`        | Spaces    | Yes              | List all spaces accessible to the caller                                    |
| `list_pages`         | Pages     | Yes              | List accessible pages (metadata only), optionally by space or parent        |
| `get_page`           | Pages     | Yes              | Fetch a single page with full Markdown content and frontmatter              |
| `create_page`        | Pages     | No               | Create a new page in a space (optionally under a parent page)               |
| `update_page`        | Pages     | No               | Update a page's title and/or replace its full Markdown content              |
| `patch_page`         | Pages     | No               | Apply atomic exact-text replacements without rewriting the full page        |
| `delete_page`        | Pages     | No (destructive) | Soft-delete a page (restorable via the UI)                                  |
| `search_pages`       | Search    | Yes              | Full-text search across accessible pages, ranked by relevance               |
| `page_head`          | Search    | Yes              | Read the first `N` lines of a page                                          |
| `page_tail`          | Search    | Yes              | Read the last `N` lines of a page                                           |
| `page_section`       | Search    | Yes              | Read a 1-indexed inclusive line range from a page                           |
| `page_outline`       | Search    | Yes              | List all Markdown headings with nesting paths and line ranges               |
| `page_grep`          | Search    | Yes              | Regex (RE2) or literal line search inside a page with context and structure |
| `page_search`        | Search    | Yes              | Substring search returning character offsets and line numbers               |

---

## Workspace Tools

### `get_workspace_info`

Returns metadata about the workspace bound to the current MCP token. Use this to verify the connection target.

- **Annotations**: `readOnlyHint: true`
- **Input**: None (`{}`)
- **Returns**: `{ id, name, slug, icon, storageBackend, apiKeyId }`

---

## Space Tools

### `list_spaces`

Lists all spaces accessible to the caller in the workspace. Returned space IDs are required when calling `create_page`.

- **Annotations**: `readOnlyHint: true`
- **Input**: None (`{}`)
- **Returns**: Array of `{ id, name, slug, icon, description, visibility, sortOrder, createdAt }`

---

## Page Tools

### `list_pages`

Lists accessible, non-deleted pages in the workspace, ordered by `sortOrder`. Returns metadata only; use `get_page` (or `page_outline` / `page_section`) for content.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `spaceId` (UUID string, optional): Filter to pages in this space.
  - `parentPageId` (UUID string, optional): Filter to direct children of this parent page.
  - `limit` (integer, optional, `1`–`500`, default `200`): Maximum number of pages to return.
- **Returns**: Array of `{ id, spaceId, parentPageId, filePath, title, sortOrder, lastModifiedAt, createdAt }`.
- **Errors**: Returns `isError: true` (`"Space not found"`) if `spaceId` is inaccessible or does not exist.

### `get_page`

Fetches a single page including its full Markdown content and parsed frontmatter.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
- **Returns**: `{ id, spaceId, parentPageId, title, filePath, sortOrder, lastModifiedAt, createdAt, frontmatter, content }`.

### `create_page`

Creates a new page in the given space, optionally as a child of an existing page. Writes Markdown with YAML frontmatter to the workspace storage backend and emits `page.created`.

- **Input**:
  - `title` (string, required, 1–200 chars): Page title.
  - `spaceId` (UUID string, required): Target space ID.
  - `parentPageId` (UUID string, optional): Parent page ID (must belong to `spaceId`).
  - `content` (string, optional, max 2,000,000 chars, default `""`): Markdown body excluding frontmatter.
- **Returns**: The created page database record.
- **Errors**: Fails if the caller lacks `edit_page` access or if `parentPageId` belongs to a different space.

### `update_page`

Updates a page's title and/or replaces its full Markdown body. Resets active collaboration docs, revalidates published slugs, and emits `page.updated`.

- **Input**:
  - `id` (UUID string, required): Page ID.
  - `title` (string, optional, 1–200 chars): New page title.
  - `content` (string, optional, max 2,000,000 chars): Full new Markdown body (excluding frontmatter).
- **Returns**: The updated page database record.

### `patch_page`

Applies one or more targeted exact-text replacements to a page without rewriting the full Markdown body. Prefer `patch_page` over `update_page` when editing specific sections or table rows.

Edits are applied sequentially in memory and **fail atomically** if any `oldText` is missing, ambiguous (matches multiple times when `replaceAll` is `false`), or pushes total content past 2,000,000 characters. On success, writes a single revision, resets active collaboration docs, revalidates published slugs, and emits `page.updated`.

- **Input**:
  - `id` (UUID string, required): Page ID.
  - `edits` (array of 1–50 objects, required):
    - `oldText` (string, required, min 1 char): Exact substring in the page Markdown to replace.
    - `newText` (string, required): Replacement text (empty string `""` to delete).
    - `replaceAll` (boolean, optional, default `false`): Replace every occurrence of `oldText` instead of requiring a unique match.
  - `title` (string, optional, 1–200 chars): Optional new page title.
- **Returns**: `{ id, title, filePath, lastRevisionId, lastModifiedAt, appliedEdits, replacements }`.

### `delete_page`

Soft-deletes a page (`deletedAt = now()`). Revalidates published slugs and emits `page.deleted`. The page can be restored via the web UI.

- **Annotations**: `destructiveHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
- **Returns**: `{ success: true, id }`.

---

## Search & Navigation Tools

For large pages, combine `page_outline` or `page_grep` with `page_section` and `patch_page` to navigate and edit without loading the entire document.

### `search_pages`

Full-text search across accessible page titles and content in the workspace using PostgreSQL `plainto_tsquery('english', q)`, ordered by `ts_rank` descending.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `q` (string, required, 1–200 chars): Plain-text search query.
  - `spaceId` (UUID string, optional): Limit search to a single space.
  - `limit` (integer, optional, `1`–`100`, default `20`): Maximum results.
- **Returns**: Array of `{ id, title, spaceId, filePath, lastModifiedAt, rank }`.

### `page_head`

Reads the first `N` lines of a page. Useful for previewing without loading full content.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
  - `lines` (integer, optional, `1`–`2000`, default `50`): Number of lines to read from the start.
- **Returns**: `{ id, title, totalLines, lines }`.

### `page_tail`

Reads the last `N` lines of a page.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
  - `lines` (integer, optional, `1`–`2000`, default `50`): Number of lines to read from the end.
- **Returns**: `{ id, title, totalLines, lines }`.

### `page_section`

Reads a specific 1-indexed, inclusive line range from a page. Use this after locating a section with `page_outline` or `page_grep`.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
  - `startLine` (integer, required, min `1`): 1-indexed start line.
  - `endLine` (integer, required, min `1`): 1-indexed end line (must be `>= startLine`, range max `2000` lines).
- **Returns**: `{ id, title, totalLines, startLine, endLine, lines }`.

### `page_outline`

Lists all Markdown headings (`#` through `######`, ignoring headings inside fenced code blocks) with their nesting path and 1-indexed `startLine`/`endLine` ranges.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
- **Returns**: `{ id, title, totalLines, headings }`, where each heading has `{ level, text, headingPath, startLine, endLine }`.

### `page_grep`

Searches within a single page using a literal string or RE2 regular expression and returns matching lines with optional surrounding context, heading path, parsed GFM table row headers (`tableRow`), and fenced code block language (`codeLanguage`).

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
  - `pattern` (string, required, 1–200 chars): Literal string or RE2 regex pattern.
  - `regex` (boolean, optional, default `false`): Treat `pattern` as an RE2 regex when `true`; otherwise literal match.
  - `ignoreCase` (boolean, optional, default `true`): Case-insensitive matching.
  - `contextLines` (integer, optional, `0`–`20`, default `0`): Lines of context before and after each match.
  - `maxMatches` (integer, optional, `1`–`500`, default `50`): Maximum matching lines to return.
- **Returns**: `{ id, title, totalLines, matchCount, truncated, matches }`.

### `page_search`

Finds all occurrences of a substring within a page and returns 0-indexed character offsets plus the 1-indexed line number each match falls on. Use `page_grep` for line-oriented matches with surrounding context.

- **Annotations**: `readOnlyHint: true`
- **Input**:
  - `id` (UUID string, required): Page ID.
  - `query` (string, required, min 1 char): Substring to find.
  - `ignoreCase` (boolean, optional, default `true`): Case-insensitive matching.
  - `maxMatches` (integer, optional, `1`–`500`, default `100`): Maximum matches to return.
- **Returns**: `{ id, title, matchCount, truncated, matches }`, where each match has `{ offset, lineNumber }`.
