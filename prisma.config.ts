import 'dotenv/config';
import path from 'node:path';
import { defineConfig, env } from 'prisma/config';

/**
 * Prisma 7 configuration.
 *
 * The CLI no longer reads `DATABASE_URL` from the schema file; it is provided
 * here instead. `dotenv/config` loads the root `.env` when running from the
 * repository root (npm scripts always run with cwd = repo root).
 */
export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  datasource: {
    url: env('DATABASE_URL'),
  },
  migrations: {
    path: path.join('prisma', 'migrations'),
    seed: 'tsx prisma/seed.ts',
  },
});
