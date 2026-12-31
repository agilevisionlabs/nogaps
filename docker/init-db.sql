-- Create application role (RLS enforced)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nogaps_app') THEN
    CREATE ROLE nogaps_app LOGIN PASSWORD 'nogaps';
  END IF;
END
$$;

-- Grant permissions
GRANT CONNECT ON DATABASE nogaps TO nogaps_app;
GRANT USAGE ON SCHEMA public TO nogaps_app;
-- Future tables (if init-db.sql runs BEFORE migrations)
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nogaps_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO nogaps_app;
-- Existing tables (if init-db.sql runs AFTER migrations)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nogaps_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nogaps_app;

-- nogaps_admin already exists as the superuser, it inherently bypasses RLS.
-- Row-Level Security policies are managed by Drizzle migrations (0004_rls_and_constraints.sql).
