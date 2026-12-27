import { z } from 'zod';

const booleanish = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  AUTH_COOKIE_NAME: z.string().min(1).default('krikbuzz_session'),
  AUTH_COOKIE_SECURE: booleanish,

  ADMIN_NAME: z.string().default('Krikbuzz Admin'),
  ADMIN_EMAIL: z.string().default('admin@example.com'),
  ADMIN_PASSWORD: z.string().optional().default(''),

  BACKEND_URL: z.string().default('http://localhost:4000'),
  NEXT_PUBLIC_API_URL: z.string().optional().default(''),
  NEXT_PUBLIC_WS_URL: z.string().optional().default(''),

  AI_PROVIDER: z.string().optional().default(''),
  AI_API_KEY: z.string().optional().default(''),
  AI_API_KEY_SECRET: z.string().optional().default(''),
  AI_MODEL: z.string().optional().default(''),
  AI_BASE_URL: z.string().optional().default(''),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(8000),
  AI_MAX_RETRIES: z.coerce.number().int().min(1).max(5).default(2),
  AI_REGION: z.string().optional().default(''),
  AWS_ACCESS_KEY_ID: z.string().optional().default(''),
  AWS_SECRET_ACCESS_KEY: z.string().optional().default(''),
  AWS_SESSION_TOKEN: z.string().optional().default(''),
  AWS_REGION: z.string().optional().default(''),
  COMMENTARY_WORKER_INTERVAL_MS: z.coerce.number().int().min(100).default(700),
  COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(4),

  SIMULATION_INTERVAL_MS: z.coerce.number().int().min(500).default(3000),
  SIMULATOR_LOCK_KEY: z.coerce.number().int().min(1).max(2_147_483_647).default(727001),
  /** Set to "false" to stop the demo simulator from auto-starting (tests/CI). */
  SIMULATOR_AUTOSTART: z
    .string()
    .optional()
    .transform((v) => v !== 'false' && v !== '0'),
  /** Redis URL used for realtime Pub/Sub. Optional in Phase 2; required for multi-instance realtime. */
  REDIS_URL: z.string().optional().default(''),
  /** Interval for the periodic PostgreSQL reconciliation of active WebSocket subscriptions (ms). */
  REALTIME_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(250).default(5000),
  /** WebSocket heartbeat interval (ms). */
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).default(30000),
  /** Interval for reconciling pending predictions on completed overs (ms). */
  PREDICTION_RECONCILE_INTERVAL_MS: z.coerce.number().int().min(1000).default(15000),
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | null = null;

/** Loads and validates environment variables. Throws with a readable message on failure. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export function getEnv(): Env {
  if (!cached) cached = loadEnv();
  return cached;
}

/** Test-only helper: replace the cached environment. */
export function setEnvForTests(env: Env | null): void {
  cached = env;
}
