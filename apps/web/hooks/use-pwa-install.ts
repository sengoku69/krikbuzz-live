'use client';

import * as React from 'react';
import { useSyncExternalStore } from 'react';

/** The `beforeinstallprompt` event (not in the standard TS DOM lib yet). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'krikbuzz:pwa-install-dismissed';

export interface PwaInstallState {
  /** True when the browser fired `beforeinstallprompt` and we can show the install button. */
  canInstall: boolean;
  /** True when the app is already running as an installed standalone PWA. */
  isInstalled: boolean;
  /** Shows the browser's install prompt. Resolves with the user's choice. */
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
  /** Hides the install prompt until the next browser session. */
  dismiss: () => void;
  /** True when the user dismissed the prompt (stored in localStorage). */
  dismissed: boolean;
}

const subscribeNoop = () => () => undefined;

/** True on the client after hydration, false during SSR (avoids hydration mismatches). */
function useMounted(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
}

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

function readStandalone(): boolean {
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

/**
 * Progressive Web App installability. Only shows the install prompt when the
 * browser offers it (Chromium-based browsers) — never on page load, and never
 * nagging: a dismissal is remembered.
 */
export function usePwaInstall(): PwaInstallState {
  const [deferred, setDeferred] = React.useState<BeforeInstallPromptEvent | null>(null);
  const [installedEvent, setInstalledEvent] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const mounted = useMounted();

  React.useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferred(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalledEvent(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const promptInstall = React.useCallback(async () => {
    if (!deferred) return 'unavailable' as const;
    await deferred.prompt();
    const choice = await deferred.userChoice;
    setDeferred(null);
    return choice.outcome;
  }, [deferred]);

  const dismiss = React.useCallback(() => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors
    }
  }, []);

  const isInstalled = installedEvent || (mounted && readStandalone());
  const isDismissed = dismissed || (mounted && readDismissed());

  return {
    canInstall: Boolean(deferred) && !isInstalled && !isDismissed,
    isInstalled,
    promptInstall,
    dismiss,
    dismissed: isDismissed,
  };
}
