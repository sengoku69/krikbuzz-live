'use client';

import * as React from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { cn } from '@/lib/utils';

/**
 * Shows an honest offline / reconnecting banner when the browser loses its
 * network connection. Cached scores are never presented as live: while
 * offline the banner says the data may be out of date and reconnection will
 * replay missed balls.
 */
export function ConnectivityBanner() {
  const online = useOnlineStatus();
  const [recoveredAt, setRecoveredAt] = React.useState<number | null>(null);
  const wasOfflineRef = React.useRef(false);

  // When the connection returns after an outage, show a brief "back online" note.
  React.useEffect(() => {
    if (!online) {
      wasOfflineRef.current = true;
      return;
    }
    if (!wasOfflineRef.current) return;
    wasOfflineRef.current = false;
    const show = setTimeout(() => setRecoveredAt(Date.now()), 0);
    const hide = setTimeout(() => setRecoveredAt(null), 4000);
    return () => {
      clearTimeout(show);
      clearTimeout(hide);
    };
  }, [online]);

  if (online && !recoveredAt) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="connectivity-banner"
      data-state={online ? 'online' : 'offline'}
      className={cn(
        'mx-auto mb-4 flex w-full max-w-[1600px] items-center gap-2 rounded-[10px] border px-4 py-2 text-xs font-medium',
        online
          ? 'border-success/40 bg-success/10 text-success'
          : 'border-warning/40 bg-warning/10 text-warning',
      )}
    >
      {online ? (
        <>
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Back online — reconnecting the live feed and refreshing match data.
        </>
      ) : (
        <>
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          You are offline. Scores shown may be out of date until the connection returns.
        </>
      )}
    </div>
  );
}
