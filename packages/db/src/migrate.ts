import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const ROLE_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const DB_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_-]*$/;

interface ParsedAppDbTarget {
  role: string;
  password: string;
  database: string;
}

function parseAppDbTarget(
  databaseUrl: string | undefined,
  adminUrl: string
): ParsedAppDbTarget | null {
  if (!databaseUrl) return null;

  const appParsed = new URL(databaseUrl);
  const adminParsed = new URL(adminUrl);

  const role = decodeURIComponent(appParsed.username || '');
  const adminRole = decodeURIComponent(adminParsed.username || '');
  const password = decodeURIComponent(appParsed.password || '');
  const database = decodeURIComponent(
    (appParsed.pathname || adminParsed.pathname || '/nogaps').replace(
      /^\/+/,
      ''
    )
  );

  if (!role || role === adminRole) {
    return null;
  }

  if (!ROLE_NAME_RE.test(role)) {
    throw new Error(`Invalid application DB role name: "${role}"`);
  }
  if (!DB_NAME_RE.test(database)) {
    throw new Error(`Invalid database name: "${database}"`);
  }

  return { role, password, database };
}

async function ensureAppRoleBeforeMigrate(
  client: pg.Client,
  target: ParsedAppDbTarget
): Promise<void> {
  const roleId = client.escapeIdentifier(target.role);
  const dbId = client.escapeIdentifier(target.database);

  const existing = await client.query<{ exists: number }>(
    'SELECT 1 AS exists FROM pg_roles WHERE rolname = $1',
    [target.role]
  );

  if (existing.rowCount === 0) {
    if (target.password) {
      await client.query(
        `CREATE ROLE ${roleId} LOGIN PASSWORD ${client.escapeLiteral(target.password)}`
      );
    } else {
      await client.query(`CREATE ROLE ${roleId} LOGIN`);
    }
    console.log(`[migrate] Created database role "${target.role}"`);
  } else if (target.password) {
    await client.query(
      `ALTER ROLE ${roleId} WITH LOGIN PASSWORD ${client.escapeLiteral(target.password)}`
    );
  }

  await client.query(`GRANT CONNECT ON DATABASE ${dbId} TO ${roleId}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${roleId}`);
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${roleId}`
  );
  await client.query(
    `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${roleId}`
  );
}

async function grantAppRoleAfterMigrate(
  client: pg.Client,
  target: ParsedAppDbTarget
): Promise<void> {
  const roleId = client.escapeIdentifier(target.role);
  await client.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${roleId}`
  );
  await client.query(
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${roleId}`
  );
}

async function main(): Promise<void> {
  const adminUrl = process.env.DATABASE_ADMIN_URL?.trim();
  if (!adminUrl) {
    throw new Error('DATABASE_ADMIN_URL environment variable is required');
  }

  const appTarget = parseAppDbTarget(
    process.env.DATABASE_URL?.trim(),
    adminUrl
  );

  const migrationsFolder =
    process.env.DRIZZLE_MIGRATIONS_DIR?.trim() ||
    path.resolve(__dirname, '../drizzle');

  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();

  try {
    if (appTarget) {
      await ensureAppRoleBeforeMigrate(client, appTarget);
    }

    console.log(
      `[migrate] Applying Drizzle migrations from ${migrationsFolder}`
    );
    const db = drizzle(client);
    await migrate(db, { migrationsFolder });

    if (appTarget) {
      await grantAppRoleAfterMigrate(client, appTarget);
    }

    console.log('[migrate] Database migrations complete.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[migrate] Failed:', err);
  process.exit(1);
});
