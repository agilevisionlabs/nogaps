import { config } from 'dotenv';
import { defineConfig } from 'drizzle-kit';

// Load env from the monorepo root .env.local first, then fall back to
// apps/web/.env.local (the legacy location). Either may be absent.
config({ path: '../../.env.local' });
config({ path: '../../apps/web/.env.local' });

export default defineConfig({
  schema: './src/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_ADMIN_URL ??
      (() => {
        throw new Error('DATABASE_ADMIN_URL environment variable is required');
      })(),
  },
});
