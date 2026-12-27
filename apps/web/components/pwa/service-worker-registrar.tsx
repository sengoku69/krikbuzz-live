'use client';

import * as React from 'react';

/**
 * Registers the PWA service worker (`/sw.js`) after the page has loaded, so
 * it never competes with first paint or the realtime socket. Registration is
 * skipped in development (hot reload conflicts with caching) and where the
 * browser does not support service workers.
 */
export function ServiceWorkerRegistrar() {
  React.useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const onLoad = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Registration failure (private mode, unsupported browser) is non-fatal.
      });
    };
    if (document.readyState === 'complete') onLoad();
    else window.addEventListener('load', onLoad, { once: true });
    return () => window.removeEventListener('load', onLoad);
  }, []);
  return null;
}
