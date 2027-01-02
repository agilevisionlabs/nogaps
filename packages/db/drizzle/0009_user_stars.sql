-- ─── Per-User Starred Pages (RLS) ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "user_stars" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "public"."workspaces"("id") ON DELETE CASCADE,
  "user_id"      uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE CASCADE,
  "page_id"      uuid NOT NULL REFERENCES "public"."pages"("id") ON DELETE CASCADE,
  "sort_order"   integer NOT NULL DEFAULT 0,
  "created_at"   timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_stars_workspace_user_page_idx"
  ON "user_stars" ("workspace_id", "user_id", "page_id");

CREATE INDEX IF NOT EXISTS "user_stars_workspace_user_sort_idx"
  ON "user_stars" ("workspace_id", "user_id", "sort_order", "created_at");

ALTER TABLE "user_stars"
  DROP CONSTRAINT IF EXISTS "user_stars_workspace_page_fk";
ALTER TABLE "user_stars"
  ADD CONSTRAINT "user_stars_workspace_page_fk"
  FOREIGN KEY ("workspace_id", "page_id")
  REFERENCES "public"."pages" ("workspace_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "user_stars" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nogaps_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "user_stars" TO nogaps_app;

    DROP POLICY IF EXISTS workspace_isolation ON "user_stars";
    CREATE POLICY workspace_isolation ON "user_stars"
      AS PERMISSIVE FOR ALL TO nogaps_app
      USING (workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
      WITH CHECK (workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
  END IF;
END
$$;
