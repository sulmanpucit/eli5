import { defineConfig } from 'drizzle-kit';

// `pnpm db:generate` only diffs src/db/schema.ts against ./drizzle; it never needs a live DB.
export default defineConfig({
  dialect: 'turso',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env.TURSO_DATABASE_URL ?? 'file:../../.data/state.db',
    authToken: process.env.TURSO_AUTH_TOKEN,
  },
});
