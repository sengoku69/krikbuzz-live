'use client';

import * as React from 'react';
import { API_ROUTES, type PushConfigResponse } from '@krikbuzz/shared';
import { apiRequest } from '@/services/api-client';
import { subscribeToPush, unsubscribeFromPush } from '@/services/profile.service';

/** Converts a base64url VAPID key to the Uint8Array `pushManager.subscribe` expects. */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) output[i] = raw.charCodeAt(i);
  return output;
}

export type PushSupport =
  'checking' | 'unsupported' | 'not-configured' | 'default' | 'granted' | 'denied';

export interface PushState {
  support: PushSupport;
  /** True when this browser has an active push subscription for the signed-in fan. */
  subscribed: boolean;
  busy: boolean;
  error: string | null;
  /** Requests permission (must be called from a click) and registers the subscription. */
  enable: () => Promise<boolean>;
  /** Removes the subscription from the browser and the server. */
  disable: () => Promise<void>;
}

function browserSupport(): PushSupport {
  if (typeof window === 'undefined') return 'checking';
  if (
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    return 'unsupported';
  }
  return 'default';
}

/**
 * Opt-in Web Push for the signed-in fan. Permission is only requested when the
 * fan clicks "Enable" — never on page load. Handles unsupported browsers,
 * denied permission and server-side configuration honestly.
 */
export function usePushNotifications(enabled: boolean): PushState {
  const [support, setSupport] = React.useState<PushSupport>('checking');
  const [subscribed, setSubscribed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      const base = browserSupport();
      if (base === 'unsupported') {
        if (!cancelled) setSupport('unsupported');
        return;
      }
      try {
        const config = await apiRequest<PushConfigResponse>(API_ROUTES.pushConfig);
        if (cancelled) return;
        if (!config.enabled) {
          setSupport('not-configured');
          return;
        }
        const permission = Notification.permission;
        if (permission === 'denied') {
          setSupport('denied');
          return;
        }
        const registration =
          'serviceWorker' in navigator
            ? await navigator.serviceWorker.getRegistration()
            : undefined;
        const existing = await registration?.pushManager.getSubscription();
        if (cancelled) return;
        setSubscribed(Boolean(existing));
        setSupport(permission === 'granted' ? 'granted' : 'default');
      } catch {
        if (!cancelled) setSupport('unsupported');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const enable = React.useCallback(async (): Promise<boolean> => {
    setError(null);
    setBusy(true);
    try {
      const config = await apiRequest<PushConfigResponse>(API_ROUTES.pushConfig);
      if (!config.enabled || !config.publicKey) {
        setSupport('not-configured');
        return false;
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setSupport(permission === 'denied' ? 'denied' : 'default');
        if (permission === 'denied') {
          setError('Notifications are blocked for this site. Allow them in your browser settings.');
        }
        return false;
      }
      const registration = await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(config.publicKey),
        }));
      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('The browser returned an incomplete push subscription.');
      }
      await subscribeToPush(
        { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } },
        navigator.userAgent.slice(0, 300),
      );
      setSubscribed(true);
      setSupport('granted');
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Could not enable notifications on this device.',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const disable = React.useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await unsubscribeFromPush(subscription.endpoint).catch(() => undefined);
        await subscription.unsubscribe().catch(() => undefined);
      }
      setSubscribed(false);
    } finally {
      setBusy(false);
    }
  }, []);

  return { support, subscribed, busy, error, enable, disable };
}
