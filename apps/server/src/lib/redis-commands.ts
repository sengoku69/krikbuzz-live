import { createClient, type RedisClientType } from 'redis';
import { createModuleLogger } from '../config/logger.js';
import { ServiceUnavailableError } from '../utils/errors.js';

const log = createModuleLogger('redis-commands');

/** Command connection used for rate limiting (separate from Pub/Sub clients). */
let client: RedisClientType | null = null;
let configuredUrl = '';

export function configureRedisCommands(url: string): void {
  configuredUrl = url || configuredUrl;
}

async function getClient(): Promise<RedisClientType> {
  const url = configuredUrl || process.env.REDIS_URL || 'redis://localhost:6379';
  if (!client) {
    client = createClient({
      url,
      socket: {
        reconnectStrategy: (retries: number) => Math.min(200 + retries * 200, 3000),
        connectTimeout: 3000,
      },
    });
    client.on('error', (err: Error) => {
      log.debug({ err: err.message }, 'Redis command client error');
    });
  }
  if (!client.isOpen) {
    try {
      await client.connect();
    } catch {
      // fall through to readiness wait
    }
  }
  if (!client.isReady) {
    const deadline = Date.now() + 1500;
    while (!client.isReady && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  if (!client.isReady) {
    throw new ServiceUnavailableError(
      'Rate limiting service is temporarily unavailable',
      'REDIS_UNAVAILABLE',
    );
  }
  return client;
}

/** Atomic sliding-window limiter backed by a Redis sorted set (Lua script). */
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryMs = window
  if oldest and oldest[2] then
    retryMs = tonumber(oldest[2]) + window - now
  end
  if retryMs < 1 then retryMs = 1 end
  return {0, tostring(retryMs), count}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, '0', count + 1}
`;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Consumes one unit from a distributed sliding window.
 * Shared across all API instances through Redis.
 */
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<RateLimitResult> {
  const redis = await getClient();
  const now = Date.now();
  const member = `${now}-${Math.random().toString(36).slice(2, 10)}`;
  const raw = (await redis.eval(SLIDING_WINDOW_LUA, {
    keys: [key],
    arguments: [String(now), String(windowMs), String(limit), member],
  })) as Array<string | number>;
  const allowed = Number(raw[0]) === 1;
  const retryMs = Number(raw[1] ?? 0);
  const count = Number(raw[2] ?? 0);
  return {
    allowed,
    remaining: Math.max(0, limit - count),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(retryMs / 1000)),
  };
}

export async function closeRedisCommands(): Promise<void> {
  if (client) {
    try {
      if (client.isOpen) await client.quit();
    } catch {
      try {
        await client.disconnect();
      } catch {
        // ignore
      }
    }
    client = null;
  }
}
