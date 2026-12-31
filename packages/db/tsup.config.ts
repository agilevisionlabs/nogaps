import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: ['esm'],
    dts: true,
  },
  {
    entry: ['src/migrate.ts'],
    format: ['cjs'],
    // Bundle all JS runtime dependencies (drizzle-orm, pg, etc.) so
    // dist/migrate.cjs can run inside minimal Docker images without
    // relying on pnpm node_modules resolution.
    noExternal: [/.*/],
    external: ['pg-native'],
  },
]);
