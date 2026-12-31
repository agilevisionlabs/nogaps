-- ─── Page Slug History (F-01) ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "page_slug_history" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id"  uuid NOT NULL REFERENCES "public"."workspaces"("id") ON DELETE CASCADE,
  "page_id"       uuid NOT NULL REFERENCES "public"."pages"("id") ON DELETE CASCADE,
  "old_file_path" text NOT NULL,
  "created_at"    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "page_slug_history_workspace_old_path_idx"
  ON "page_slug_history" ("workspace_id", "old_file_path");

CREATE INDEX IF NOT EXISTS "page_slug_history_page_id_idx"
  ON "page_slug_history" ("page_id");

ALTER TABLE "page_slug_history" DROP CONSTRAINT IF EXISTS "page_slug_history_workspace_page_fk";
ALTER TABLE "page_slug_history" ADD CONSTRAINT "page_slug_history_workspace_page_fk"
  FOREIGN KEY ("workspace_id", "page_id")
  REFERENCES "public"."pages" ("workspace_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

-- ─── Comment Tombstones (F-14) ───────────────────────────────────────────────

ALTER TABLE "comments"
  ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz;

-- ─── Encrypted Pending Invitation Tokens (F-12) ─────────────────────────────

ALTER TABLE "workspace_invitations"
  ADD COLUMN IF NOT EXISTS "encrypted_token" text;

-- ─── Row-Level Security for page_slug_history ────────────────────────────────

ALTER TABLE "page_slug_history" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nogaps_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "page_slug_history" TO nogaps_app;

    DROP POLICY IF EXISTS workspace_isolation ON "page_slug_history";
    CREATE POLICY workspace_isolation ON "page_slug_history"
      AS PERMISSIVE FOR ALL TO nogaps_app
      USING (workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
      WITH CHECK (workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
  END IF;
END
$$;
