# syntax=docker/dockerfile:1.7
# ── Krikbuzz Live API + WebSocket server (and optional standalone worker) ────
#
# Multi-stage build:
#   deps       → installs the full workspace (dev deps needed to build)
#   build      → builds shared packages, generates the Prisma client, bundles the
#                server + worker + seed with tsup
#   prod-deps  → prunes to production dependencies
#   runner     → minimal runtime: production node_modules only, non-root user,
#                no source, no build tools, no secrets baked in.
#
# One image, several roles (see docker-compose.prod.yml and docs/DEPLOYMENT.md):
#   API     : node apps/server/dist/server.js     (WORKERS_ENABLED=false when a worker runs)
#   WORKER  : node apps/server/dist/worker.js     (SIMULATOR_AUTOSTART=true on exactly one)
#   MIGRATE : npx prisma migrate deploy           (one-shot; prisma CLI is a prod dependency)
#   SEED    : node apps/server/dist/seed.mjs      (one-shot; optional admin provisioning)

FROM node:22-bookworm-slim AS base
WORKDIR /app

# ── deps: full workspace install (cached on manifests only) ──────────────────
FROM base AS deps
ENV NODE_ENV=development
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/cricket-engine/package.json packages/cricket-engine/package.json
RUN npm ci

# ── build: compile everything the runtime needs ──────────────────────────────
FROM deps AS build
ENV NODE_ENV=development
# Build-time ONLY placeholder so `prisma generate` can load prisma.config.ts
# (which reads DATABASE_URL) without a database. It is never used to connect,
# exists only in this build stage and is NOT copied into the runner image —
# the runtime requires a real DATABASE_URL at container start.
ENV DATABASE_URL="postgresql://build:build@localhost:5432/krikbuzz_build?schema=public"
COPY . .
# Prisma client output is gitignored (apps/server/src/generated) — generate it.
RUN npx prisma generate
RUN npm run build:packages && npm run build:server

# Prune to production dependencies for the runner (keeps the workspace links).
FROM deps AS prod-deps
ENV NODE_ENV=production
RUN npm prune --omit=dev

# ── runner: minimal runtime ──────────────────────────────────────────────────
FROM base AS runner
ENV NODE_ENV=production \
    PORT=4000 \
    WORKER_HEALTH_PORT=4100

RUN groupadd --system --gid 1001 krikbuzz \
 && useradd --system --uid 1001 --gid krikbuzz --home-dir /app --shell /usr/sbin/nologin krikbuzz \
 && apt-get update \
 && apt-get install -y --no-install-recommends curl ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Production node_modules (hoisted workspace dependencies, no dev tooling).
# The @krikbuzz/* entries are relative symlinks to ../../packages/* and
# ../../apps/server created by npm ci, so they resolve once the dirs are copied.
COPY --from=prod-deps --chown=krikbuzz:krikbuzz /app/node_modules ./node_modules
COPY --from=build --chown=krikbuzz:krikbuzz /app/package.json ./package.json
COPY --from=build --chown=krikbuzz:krikbuzz /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build --chown=krikbuzz:krikbuzz /app/packages/shared/dist ./packages/shared/dist
COPY --from=build --chown=krikbuzz:krikbuzz /app/packages/cricket-engine/package.json ./packages/cricket-engine/package.json
COPY --from=build --chown=krikbuzz:krikbuzz /app/packages/cricket-engine/dist ./packages/cricket-engine/dist
# Server bundle (server, worker, seed) + generated Prisma client.
COPY --from=build --chown=krikbuzz:krikbuzz /app/apps/server/package.json ./apps/server/package.json
COPY --from=build --chown=krikbuzz:krikbuzz /app/apps/server/dist ./apps/server/dist
COPY --from=build --chown=krikbuzz:krikbuzz /app/apps/server/src/generated ./apps/server/src/generated
# Prisma schema, migrations and CLI config for `migrate deploy`.
COPY --from=build --chown=krikbuzz:krikbuzz /app/prisma ./prisma
COPY --from=build --chown=krikbuzz:krikbuzz /app/prisma.config.ts ./prisma.config.ts
COPY --from=build --chown=krikbuzz:krikbuzz /app/tsconfig.base.json ./tsconfig.base.json

USER krikbuzz
EXPOSE 4000 4100

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/health" || exit 1

# Default role: API + WebSocket server. Override `command` for the worker
# (`node apps/server/dist/worker.js`) or one-shot migrate/seed jobs.
CMD ["node", "apps/server/dist/server.js"]
