#!/usr/bin/env node
/**
 * Generates a fresh Web Push VAPID key pair (Phase 7).
 *
 *   npm run push:keys
 *
 * Prints the two values to paste into your local `.env` (or your hosting
 * provider's secret manager):
 *   PUSH_VAPID_PUBLIC_KEY=...
 *   PUSH_VAPID_PRIVATE_KEY=...
 *
 * The public key is safe to expose to browsers (served by GET /api/push/config).
 * The private key is a secret — never commit it, never prefix it with NEXT_PUBLIC_.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const webpush = require('web-push');

const keys = webpush.generateVAPIDKeys();
console.log('Generated VAPID keys for Krikbuzz Live Web Push:\n');
console.log(`PUSH_VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`PUSH_VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log('\nKeep PUSH_VAPID_PRIVATE_KEY secret. Never commit it.');
