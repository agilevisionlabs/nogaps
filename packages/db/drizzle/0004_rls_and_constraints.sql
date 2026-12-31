-- ─── Workspace Invitations (M-1) ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "workspace_invitations" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "workspace_id" uuid NOT NULL REFERENCES "public"."workspaces"("id") ON DELETE CASCADE,
  "email"       text NOT NULL,
  "role"        text NOT NULL,
  "token_hash"  text NOT NULL UNIQUE,
  "invited_by"  uuid REFERENCES "public"."users"("id") ON DELETE SET NULL,
  "expires_at"  timestamptz NOT NULL,
  "accepted_at" timestamptz,
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "workspace_invitations_role_check" CHECK ("role" IN ('admin', 'member', 'guest'))
);

CREATE INDEX IF NOT EXISTS "workspace_invitations_workspace_id_idx"
  ON "workspace_invitations" ("workspace_id");
CREATE INDEX IF NOT EXISTS "workspace_invitations_email_idx"
  ON "workspace_invitations" ("email");

-- ─── Fix Composite Self/Nullable FKs with PG 15+ Column-List ON DELETE (M-7) ─

ALTER TABLE "pages" DROP CONSTRAINT IF EXISTS "pages_workspace_parent_page_fk";
ALTER TABLE "pages" ADD CONSTRAINT "pages_workspace_parent_page_fk"
  FOREIGN KEY ("workspace_id", "parent_page_id")
  REFERENCES "public"."pages" ("workspace_id", "id")
  ON DELETE SET NULL ("parent_page_id") ON UPDATE NO ACTION;

ALTER TABLE "comments" DROP CONSTRAINT IF EXISTS "comments_workspace_parent_fk";
ALTER TABLE "comments" ADD CONSTRAINT "comments_workspace_parent_fk"
  FOREIGN KEY ("workspace_id", "parent_id")
  REFERENCES "public"."comments" ("workspace_id", "id")
  ON DELETE SET NULL ("parent_id") ON UPDATE NO ACTION;

ALTER TABLE "attachments" DROP CONSTRAINT IF EXISTS "attachments_workspace_page_fk";
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_workspace_page_fk"
  FOREIGN KEY ("workspace_id", "page_id")
  REFERENCES "public"."pages" ("workspace_id", "id")
  ON DELETE SET NULL ("page_id") ON UPDATE NO ACTION;

-- ─── Tenant Composite FKs on Webhooks & GitHub Sync (M-7) ───────────────────

CREATE UNIQUE INDEX IF NOT EXISTS "webhook_endpoints_workspace_id_id_idx"
  ON "webhook_endpoints" ("workspace_id", "id");

CREATE UNIQUE INDEX IF NOT EXISTS "github_integrations_workspace_id_id_idx"
  ON "github_integrations" ("workspace_id", "id");

ALTER TABLE "webhook_deliveries" DROP CONSTRAINT IF EXISTS "webhook_deliveries_workspace_endpoint_fk";
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_endpoint_fk"
  FOREIGN KEY ("workspace_id", "webhook_endpoint_id")
  REFERENCES "public"."webhook_endpoints" ("workspace_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

ALTER TABLE "github_sync_runs" DROP CONSTRAINT IF EXISTS "github_sync_runs_workspace_integration_fk";
ALTER TABLE "github_sync_runs" ADD CONSTRAINT "github_sync_runs_workspace_integration_fk"
  FOREIGN KEY ("workspace_id", "integration_id")
  REFERENCES "public"."github_integrations" ("workspace_id", "id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

-- ─── Clean Orphaned space_members & Enforce Workspace Membership FK (M-7) ────

DELETE FROM "space_members" sm
WHERE NOT EXISTS (
  SELECT 1 FROM "workspace_members" wm
  WHERE wm."workspace_id" = sm."workspace_id"
    AND wm."user_id" = sm."user_id"
);

ALTER TABLE "space_members" DROP CONSTRAINT IF EXISTS "space_members_workspace_member_fk";
ALTER TABLE "space_members" ADD CONSTRAINT "space_members_workspace_member_fk"
  FOREIGN KEY ("workspace_id", "user_id")
  REFERENCES "public"."workspace_members" ("workspace_id", "user_id")
  ON DELETE CASCADE ON UPDATE NO ACTION;

-- ─── Explicit ON DELETE Rules on User FKs (M-7) ──────────────────────────────

ALTER TABLE "pages" DROP CONSTRAINT IF EXISTS "pages_last_modified_by_users_id_fk";
ALTER TABLE "pages" ADD CONSTRAINT "pages_last_modified_by_users_id_fk"
  FOREIGN KEY ("last_modified_by")
  REFERENCES "public"."users" ("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "revisions" DROP CONSTRAINT IF EXISTS "revisions_author_id_users_id_fk";
ALTER TABLE "revisions" ADD CONSTRAINT "revisions_author_id_users_id_fk"
  FOREIGN KEY ("author_id")
  REFERENCES "public"."users" ("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "comments" DROP CONSTRAINT IF EXISTS "comments_resolved_by_users_id_fk";
ALTER TABLE "comments" ADD CONSTRAINT "comments_resolved_by_users_id_fk"
  FOREIGN KEY ("resolved_by")
  REFERENCES "public"."users" ("id")
  ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE "attachments" DROP CONSTRAINT IF EXISTS "attachments_uploaded_by_users_id_fk";
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_users_id_fk"
  FOREIGN KEY ("uploaded_by")
  REFERENCES "public"."users" ("id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "share_links" DROP CONSTRAINT IF EXISTS "share_links_created_by_users_id_fk";
ALTER TABLE "share_links" ADD CONSTRAINT "share_links_created_by_users_id_fk"
  FOREIGN KEY ("created_by")
  REFERENCES "public"."users" ("id")
  ON DELETE RESTRICT ON UPDATE NO ACTION;

-- ─── Row-Level Security Across ALL Tenant Tables (C-1, M-7) ─────────────────

ALTER TABLE "workspace_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "workspace_invitations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "spaces" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "revisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "comment_reactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "share_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "page_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "space_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "webhook_endpoints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "webhook_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "github_integrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "github_sync_runs" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  t text;
  tenant_tables text[] := ARRAY[
    'workspace_members',
    'workspace_invitations',
    'spaces',
    'pages',
    'revisions',
    'comments',
    'notifications',
    'share_links',
    'page_permissions',
    'attachments',
    'space_members',
    'api_keys',
    'webhook_endpoints',
    'webhook_deliveries',
    'github_integrations',
    'github_sync_runs'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nogaps_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      "workspace_invitations",
      "space_members",
      "api_keys",
      "webhook_endpoints",
      "webhook_deliveries",
      "github_integrations",
      "github_sync_runs"
    TO nogaps_app;

    FOREACH t IN ARRAY tenant_tables LOOP
      EXECUTE format('DROP POLICY IF EXISTS workspace_isolation ON %I', t);
      EXECUTE format(
        'CREATE POLICY workspace_isolation ON %I AS PERMISSIVE FOR ALL TO nogaps_app '
        || 'USING (workspace_id = NULLIF(current_setting(''app.current_workspace_id'', true), '''')::uuid) '
        || 'WITH CHECK (workspace_id = NULLIF(current_setting(''app.current_workspace_id'', true), '''')::uuid)',
        t
      );
    END LOOP;

    DROP POLICY IF EXISTS workspace_isolation ON "comment_reactions";
    CREATE POLICY workspace_isolation ON "comment_reactions"
      AS PERMISSIVE FOR ALL TO nogaps_app
      USING (comment_id IN (
        SELECT id FROM "comments"
        WHERE workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid
      ))
      WITH CHECK (comment_id IN (
        SELECT id FROM "comments"
        WHERE workspace_id = NULLIF(current_setting('app.current_workspace_id', true), '')::uuid
      ));
  END IF;
END
$$;
