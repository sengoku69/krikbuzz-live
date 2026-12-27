import type { Env } from '../../config/env.js';
import { createModuleLogger } from '../../config/logger.js';

const log = createModuleLogger('push-config');

export interface PushConfig {
  /** True only when VAPID keys are present and structurally valid. */
  enabled: boolean;
  publicKey: string;
  privateKey: string;
  subject: string;
  /** Deliver a fan's own prediction score back as a push notification. */
  predictionResults: boolean;
  workerIntervalMs: number;
}

export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export type PushTransport = (
  target: PushTarget,
  payload: string,
) => Promise<{ statusCode: number }>;

let current: PushConfig = {
  enabled: false,
  publicKey: '',
  privateKey: '',
  subject: 'mailto:admin@krikbuzz.local',
  predictionResults: true,
  workerIntervalMs: 500,
};

let transportOverride: PushTransport | null = null;
let realTransport: PushTransport | null = null;

/** Validates a base64url VAPID key by decoded byte length. */
function decodedLength(value: string): number {
  try {
    return Buffer.from(value, 'base64url').length;
  } catch {
    return 0;
  }
}

/**
 * Resolves push configuration from env. Never throws: missing or malformed
 * keys simply disable push notifications without affecting the rest of the app.
 */
export function resolvePushConfig(env: Env): PushConfig {
  const publicKey = env.PUSH_VAPID_PUBLIC_KEY.trim();
  const privateKey = env.PUSH_VAPID_PRIVATE_KEY.trim();
  const base = {
    publicKey,
    privateKey,
    subject: env.PUSH_VAPID_SUBJECT || 'mailto:admin@krikbuzz.local',
    predictionResults: env.PUSH_PREDICTION_RESULTS,
    workerIntervalMs: env.PUSH_WORKER_INTERVAL_MS,
  };
  if (!publicKey || !privateKey) {
    return { ...base, enabled: false };
  }
  // VAPID public keys are 65-byte uncompressed P-256 points; private keys are 32 bytes.
  if (decodedLength(publicKey) !== 65 || decodedLength(privateKey) !== 32) {
    log.error('Invalid PUSH_VAPID_* key format — push notifications disabled');
    return { ...base, enabled: false };
  }
  return { ...base, enabled: true };
}

export function configurePush(env: Env): PushConfig {
  current = resolvePushConfig(env);
  realTransport = null;
  if (current.enabled) log.info('Web Push enabled (VAPID configured)');
  return current;
}

export function getPushConfig(): PushConfig {
  return current;
}

/** Test helper: override push configuration and optionally the delivery transport. */
export function configurePushForTests(
  patch: Partial<PushConfig>,
  transport: PushTransport | null = null,
): void {
  current = { ...current, ...patch };
  transportOverride = transport;
}

export function resetPushForTests(): void {
  current = {
    enabled: false,
    publicKey: '',
    privateKey: '',
    subject: 'mailto:admin@krikbuzz.local',
    predictionResults: true,
    workerIntervalMs: 500,
  };
  transportOverride = null;
  realTransport = null;
}

/** True when push delivery is available (real VAPID keys or a test transport). */
export function isPushAvailable(): boolean {
  return transportOverride !== null || current.enabled;
}

/**
 * Returns the delivery transport: the test override when set, otherwise
 * `web-push` configured with the VAPID details. The dependency is imported
 * lazily so the API can boot and serve every non-push feature without it.
 */
export async function getPushTransport(): Promise<PushTransport | null> {
  if (transportOverride) return transportOverride;
  if (!current.enabled) return null;
  if (realTransport) return realTransport;
  const webpush = await import('web-push');
  const config = current;
  webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  realTransport = async (target, payload) => {
    const result = await webpush.sendNotification(
      { endpoint: target.endpoint, keys: target.keys },
      payload,
      { TTL: 600, urgency: 'normal' },
    );
    return { statusCode: result.statusCode };
  };
  return realTransport;
}

/** Generates a fresh VAPID key pair (used by `npm run push:keys`). */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const webpush = await import('web-push');
  return webpush.generateVAPIDKeys();
}
