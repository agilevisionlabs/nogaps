-- ─── Space Visibility (Open / Private Spaces) ──────────────────────────────

ALTER TABLE "spaces"
  ADD COLUMN IF NOT EXISTS "visibility" text NOT NULL DEFAULT 'open';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'spaces_visibility_check'
  ) THEN
    ALTER TABLE "spaces"
      ADD CONSTRAINT "spaces_visibility_check"
      CHECK ("visibility" IN ('open', 'private'));
  END IF;
END
$$;

-- ─── Row-Level Security for space_members ──────────────────────────────────
-- Ensure tenant isolation on space_members when nogaps_app role exists.

ALTER TABLE "space_members" ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nogaps_app')
     AND NOT EXISTS (
       SELECT 1
       FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'space_members'
         AND policyname = 'workspace_isolation'
     ) THEN
    CREATE POLICY workspace_isolation ON "space_members"
      AS PERMISSIVE FOR ALL TO nogaps_app
      USING (workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid)
      WITH CHECK (workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid);
  END IF;
END
$$;
