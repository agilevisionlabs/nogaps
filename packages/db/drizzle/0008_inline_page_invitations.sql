-- ─── Inline Page-Scoped Invitations ─────────────────────────────────────────

ALTER TABLE "workspace_invitations"
  ADD COLUMN IF NOT EXISTS "target_page_id" uuid;

ALTER TABLE "workspace_invitations"
  ADD COLUMN IF NOT EXISTS "target_page_level" text;

CREATE INDEX IF NOT EXISTS "workspace_invitations_target_page_id_idx"
  ON "workspace_invitations" ("workspace_id", "target_page_id");

ALTER TABLE "workspace_invitations"
  DROP CONSTRAINT IF EXISTS "workspace_invitations_target_page_level_check";
ALTER TABLE "workspace_invitations"
  ADD CONSTRAINT "workspace_invitations_target_page_level_check"
  CHECK ("target_page_level" IS NULL OR "target_page_level" IN ('editor', 'viewer'));

ALTER TABLE "workspace_invitations"
  DROP CONSTRAINT IF EXISTS "workspace_invitations_target_page_pair_check";
ALTER TABLE "workspace_invitations"
  ADD CONSTRAINT "workspace_invitations_target_page_pair_check"
  CHECK ("target_page_id" IS NULL OR "target_page_level" IS NOT NULL);

ALTER TABLE "workspace_invitations"
  DROP CONSTRAINT IF EXISTS "workspace_invitations_workspace_page_fk";
ALTER TABLE "workspace_invitations"
  ADD CONSTRAINT "workspace_invitations_workspace_page_fk"
  FOREIGN KEY ("workspace_id", "target_page_id")
  REFERENCES "public"."pages" ("workspace_id", "id")
  ON DELETE SET NULL ("target_page_id") ON UPDATE NO ACTION;
