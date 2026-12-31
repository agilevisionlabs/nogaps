-- ─── GitHub Integrations ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "github_integrations" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id"        uuid NOT NULL REFERENCES "workspaces" ("id") ON DELETE CASCADE,
  "repo_owner"          text NOT NULL,
  "repo_name"           text NOT NULL,
  "repo_url"            text NOT NULL,
  "branch"              text NOT NULL DEFAULT 'main',
  "encrypted_token"     text NOT NULL,
  "token_last_four"     text NOT NULL,
  "token_scopes"        jsonb,
  "enabled"             boolean NOT NULL DEFAULT true,
  "cadence"             text NOT NULL DEFAULT 'hourly',
  "last_synced_at"      timestamptz,
  "last_sync_status"    text,
  "last_sync_error"     text,
  "last_pushed_sha"     text,
  "created_by"          uuid NOT NULL REFERENCES "users" ("id") ON DELETE RESTRICT,
  "created_at"          timestamptz NOT NULL DEFAULT now(),
  "updated_at"          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "github_integrations_workspace_id_uniq"
  ON "github_integrations" ("workspace_id");

-- ─── GitHub Sync Runs ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "github_sync_runs" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "integration_id"      uuid NOT NULL REFERENCES "github_integrations" ("id") ON DELETE CASCADE,
  "workspace_id"        uuid NOT NULL REFERENCES "workspaces" ("id") ON DELETE CASCADE,
  "trigger"             text NOT NULL,
  "status"              text NOT NULL,
  "error"               text,
  "commit_from_sha"     text,
  "commit_to_sha"       text,
  "started_at"          timestamptz NOT NULL DEFAULT now(),
  "finished_at"         timestamptz
);

CREATE INDEX IF NOT EXISTS "github_sync_runs_integration_id_idx"
  ON "github_sync_runs" ("integration_id");
CREATE INDEX IF NOT EXISTS "github_sync_runs_workspace_id_idx"
  ON "github_sync_runs" ("workspace_id");
CREATE INDEX IF NOT EXISTS "github_sync_runs_started_at_idx"
  ON "github_sync_runs" ("started_at");
