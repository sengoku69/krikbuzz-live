import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NextConfig } from 'next';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const monorepoRoot = path.join(dirname, '../..');

// The `/api/*` proxy is implemented in `app/api/[...path]/route.ts`, which
// reads BACKEND_URL at request time so one built image works in every
// environment. Next.js rewrites are intentionally not used for /api because
// their destination is baked in at build time.

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Self-contained production server for container images (set NEXT_OUTPUT=standalone
  // in the Docker build). Local builds keep the regular `.next` output so
  // `next start` (used by e2e) works unchanged.
  ...(process.env.NEXT_OUTPUT === 'standalone'
    ? { output: 'standalone' as const, outputFileTracingRoot: monorepoRoot }
    : {}),
  transpilePackages: ['@krikbuzz/shared'],
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/manifest.webmanifest',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=3600' }],
      },
    ];
  },
};

export default nextConfig;
