-- ─── API Keys ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "api_keys" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id"  uuid NOT NULL REFERENCES "workspaces" ("id") ON DELETE CASCADE,
  "user_id"       uuid NOT NULL REFERENCES "users" ("id") ON DELETE CASCADE,
  "name"          text NOT NULL,
  "key_prefix"    text NOT NULL,
  "key_hash"      text NOT NULL UNIQUE,
  "expires_at"    timestamptz,
  "revoked_at"    timestamptz,
  "last_used_at"  timestamptz,
  "created_at"    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "api_keys_workspace_id_idx" ON "api_keys" ("workspace_id");
CREATE INDEX IF NOT EXISTS "api_keys_key_hash_idx" ON "api_keys" ("key_hash");

-- ─── Webhook Endpoints ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "webhook_endpoints" (
  "id"              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id"    uuid NOT NULL REFERENCES "workspaces" ("id") ON DELETE CASCADE,
  "url"             text NOT NULL,
  "signing_secret"  text NOT NULL,
  "description"     text DEFAULT '',
  "events"          text[] NOT NULL,
  "enabled"         boolean NOT NULL DEFAULT true,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "updated_at"      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "webhook_endpoints_workspace_id_idx" ON "webhook_endpoints" ("workspace_id");

-- ─── Webhook Deliveries ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "webhook_deliveries" (
  "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "workspace_id"          uuid NOT NULL REFERENCES "workspaces" ("id") ON DELETE CASCADE,
  "webhook_endpoint_id"   uuid NOT NULL REFERENCES "webhook_endpoints" ("id") ON DELETE CASCADE,
  "event_type"            text NOT NULL,
  "event_id"              uuid NOT NULL,
  "payload"               jsonb NOT NULL,
  "response_status"       integer,
  "response_body"         text,
  "error_message"         text,
  "attempt"               integer NOT NULL DEFAULT 1,
  "delivered_at"          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "webhook_deliveries_workspace_id_idx" ON "webhook_deliveries" ("workspace_id");
CREATE INDEX IF NOT EXISTS "webhook_deliveries_endpoint_id_idx" ON "webhook_deliveries" ("webhook_endpoint_id");
CREATE INDEX IF NOT EXISTS "webhook_deliveries_event_id_idx" ON "webhook_deliveries" ("event_id");
