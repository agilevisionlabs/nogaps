---
title: GitHub Workspace Sync
parent: Integrations
nav_order: 2
description: Mirror Git-backed NoGaps workspaces to a GitHub repository on an hourly or daily schedule and on demand.
---

# GitHub Workspace Sync

GitHub Workspace Sync mirrors a NoGaps workspace's Markdown pages, frontmatter, and attachments to a repository on `github.com` on an hourly or daily schedule and on demand.

> **Push only:** Sync is strictly **one-way** from NoGaps to GitHub (`force: false`). Changes made directly on GitHub are never pulled back into NoGaps and will cause subsequent pushes to fail with `NOT_FAST_FORWARD`.

## Prerequisites

- **Role required:** Workspace **Owner** or **Admin**.
- **Storage backend:** The workspace **must** use the `git` storage backend (`workspace.storageBackend === 'git'`).
  - Workspaces backed by S3 / RustFS cannot use GitHub sync and display a **"Not available for this workspace"** notice on **Settings → GitHub Sync**.
  - To use GitHub sync, create or provision the workspace with the `git` storage backend.
- **Target repository:** An existing repository hosted on `github.com` (empty or already tracking the workspace's Git history). GitHub Enterprise Server and custom hosts are not supported.
- **Worker process:** Scheduled and manual syncs run on the BullMQ queue `nogaps-github-sync` backed by Valkey/Redis (`VALKEY_URL` or `REDIS_URL`) and require the GitHub sync worker (enabled by default; controlled by `GITHUB_SYNC_WORKER_ENABLED`).

## Creating a Personal Access Token (PAT)

NoGaps authenticates to `https://api.github.com` and pushes over HTTPS using a GitHub Personal Access Token. Tokens are validated on connect/rotation and encrypted at rest using `INTEGRATION_ENCRYPTION_KEY`.

Choose either token type:

1. **Fine-grained PAT (recommended):**
   - Go to **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
   - Restrict **Repository access** to **Only select repositories** and choose your target mirror repository.
   - Under **Repository permissions**, grant **Contents: Read and write** (which provides `push` access verified by NoGaps).
2. **Classic PAT:**
   - Go to **GitHub → Settings → Developer settings → Personal access tokens → Tokens (classic)**.
   - Select the **`repo`** scope. NoGaps verifies the `X-OAuth-Scopes` response header includes `repo` and that the token has `push` permission on the target repository.

## Connecting a Repository

1. Open your workspace and go to **Settings → GitHub Sync**.
2. Fill in **Connect a repository**:
   - **Repository:** Enter either a full HTTPS URL (`https://github.com/your-org/your-docs-repo`, with or without `.git` or trailing slash) or the `owner/repo` shorthand (`your-org/your-docs-repo`).
     - Must use `https://` on `github.com` with no custom port, no query parameters or fragments, and no embedded credentials.
   - **Branch (optional):** Target branch name (up to 100 characters, valid Git ref name). Defaults to the repository's default branch (or `main` if empty).
   - **Personal access token:** Paste your classic (`ghp_...`) or fine-grained (`github_pat_...`) token.
3. Click **Connect**.

![GitHub Sync settings page showing repository URL, branch, and Personal Access Token form](/assets/screenshots/github-sync-settings.png)

On connect, NoGaps validates the token and repository permissions via the GitHub API, registers the recurring schedule, and immediately enqueues an **initial** sync run.

## Schedules, Manual Sync & History

- **Recurring schedules (UTC):**
  - **Hourly** (default): cron `0 * * * *` (top of every hour).
  - **Daily:** cron `0 6 * * *` (`06:00 UTC`).
- **Pause / Resume:** Click **Pause auto-sync** to unregister the recurring schedule without disconnecting the repository. Click **Resume auto-sync** to re-register it.
- **Manual sync:** Click **Sync now** to trigger an on-demand push. Manual syncs are rate-limited to **once every 30 seconds** and cannot be started while another sync is already running.
- **Token rotation:** Click **Rotate token** to replace an expiring or compromised PAT. NoGaps validates the new token against the configured repository before saving it.
- **Run history limit:** NoGaps retains the **50 most recent sync runs** per integration in the database (`RUN_HISTORY_LIMIT = 50`) and displays the latest 10 in the **Recent syncs** panel.
- **Worker toggle:** Set `GITHUB_SYNC_WORKER_ENABLED=false` to disable the GitHub sync worker on a given web process (concurrency is `2` when enabled).

## One-Way Fast-Forward Push Behavior

- Every push runs with `force: false` — NoGaps never force-pushes or overwrites remote commits.
- Before pushing, NoGaps inspects the remote branch head. If the remote head SHA already matches the local workspace branch head, the push round-trip is skipped and the run succeeds with `up_to_date: true`.
- Each completed run emits a webhook event (`github.sync.succeeded` or `github.sync.failed`). You can subscribe to these events in **Settings → Webhooks** — see the [Webhooks guide](./webhooks.md) for payload fields and signature verification.

## Troubleshooting & Error Recovery

When a push fails, NoGaps prefixes the error message with a `GithubPushError` code (for example, `[NOT_FAST_FORWARD] ...`) and displays it on the **Settings → GitHub Sync** card as well as in `github.sync.failed` webhook payloads.

### Permanent vs. Transient Errors

- **Permanent errors** (`AUTH_FAILED`, `NOT_FAST_FORWARD`, `EMPTY_LOCAL_REPO`, `NO_LOCAL_BRANCH`) are marked unrecoverable and **skip BullMQ retries** because retrying without fixing the underlying issue will continue to fail.
- **Transient errors** (`NETWORK`, `UNKNOWN`) are automatically retried by BullMQ up to **3 total attempts** with **10-second exponential backoff** (`delay: 10_000`).

### Error Code Reference

| Error Code         | Retry Behavior               | Cause                                                                                                                                                                                                                                                               | Recovery Steps                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_FAILED`      | Permanent (no retry)         | GitHub returned `401`/`403` or rejected authentication (expired, revoked, or under-scoped PAT).                                                                                                                                                                     | Generate a new classic PAT with `repo` scope or fine-grained PAT with **Contents: Read and write** on the target repo, click **Rotate token** in **Settings → GitHub Sync**, and click **Sync now**.                                                                                                                                                                                  |
| `NOT_FAST_FORWARD` | Permanent (no retry)         | The remote branch on GitHub contains commits not present in the workspace's local Git history (for example, a README initialized on GitHub or a direct commit pushed to the branch). Because pushes use `force: false`, NoGaps refuses to overwrite remote history. | Back up any commits on the GitHub branch that you want to keep, then either:<br>1. Point GitHub sync to a fresh empty branch or empty repository (disconnect and reconnect, or update the branch), **or**<br>2. Delete the diverged remote branch on GitHub (or reset it to match the last pushed workspace commit) so NoGaps can fast-forward push cleanly, then click **Sync now**. |
| `EMPTY_LOCAL_REPO` | Permanent (no retry)         | The workspace's local Git directory does not contain a `.git` repository yet.                                                                                                                                                                                       | Create or edit at least one page in the workspace to initialize the local Git repository, or verify `GIT_REPOS_PATH` points to the persistent volume holding workspace repos, then click **Sync now**.                                                                                                                                                                                |
| `NO_LOCAL_BRANCH`  | Permanent (no retry)         | The configured branch name is invalid or does not exist in the workspace's local Git repository (for example, the workspace repo uses `main` while the integration is configured for `master`).                                                                     | Confirm the local workspace repository's branch name (typically `main`) and ensure at least one commit exists on it. Disconnect and reconnect the integration with the matching branch name.                                                                                                                                                                                          |
| `NETWORK`          | Transient (up to 3 attempts) | Temporary DNS, connection, or timeout failure (`ENOTFOUND`, `ECONNREFUSED`, `ECONNRESET`, `ETIMEDOUT`, `fetch failed`) reaching `github.com`.                                                                                                                       | Wait for the automatic BullMQ retry or verify outbound HTTPS connectivity and DNS resolution from the NoGaps server to `github.com`, then click **Sync now**.                                                                                                                                                                                                                         |
| `UNKNOWN`          | Transient (up to 3 attempts) | GitHub rejected the push for another reason (for example, branch protection rules, repository size limits, or an unexpected transport error).                                                                                                                       | Inspect the full error message on **Settings → GitHub Sync**. Check GitHub branch protection rules or rulesets on the target branch to ensure the PAT user is allowed to push, then click **Sync now**.                                                                                                                                                                               |
