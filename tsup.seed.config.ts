import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsup';

const root = path.dirname(fileURLToPath(import.meta.url));

/**
 * Bundles `prisma/seed.ts` for the production container image so seeding can
 * run with plain Node (`node apps/server/dist/seed.mjs`) without dev tooling.
 * Built as part of `npm run build:server` (run from any workspace cwd).
 * Dependencies (including the generated Prisma client) stay external and
 * resolve from node_modules.
 */
export default defineConfig({
  entry: { seed: path.join(root, 'prisma/seed.ts') },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: path.join(root, 'apps/server/dist'),
  outExtension: () => ({ js: '.mjs' }),
  clean: false,
  sourcemap: false,
  splitting: false,
  dts: false,
  // Keep npm dependencies and workspace packages external (resolved at runtime).
  noExternal: [],
  skipNodeModulesBundle: true,
});
