'use client';

import * as React from 'react';
import Link from 'next/link';
import { CloudOff, RefreshCw, Wifi } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * Offline fallback (served by the service worker when a navigation fails and
 * no cached copy exists). Never shows cached scores as if they were live.
 */
export function OfflineView() {
  const online = useOnlineStatus();
  const [lastSync, setLastSync] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!online) return;
    let cancelled = false;
    void fetch('/api/health', { cache: 'no-store' })
      .then((res) => {
        if (res.ok && !cancelled) setLastSync(new Date().toLocaleTimeString());
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [online]);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-lg flex-col justify-center">
      <Card data-testid="offline-card">
        <CardHeader className="items-center text-center">
          <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl border border-warning/30 bg-warning/10 text-warning">
            <CloudOff className="h-5 w-5" aria-hidden="true" />
          </span>
          <CardTitle>{online ? 'Reconnecting…' : 'You are offline'}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-center">
          <p className="text-sm leading-relaxed text-muted">
            Krikbuzz Live needs a connection to show live scores. Cached scores are never shown as
            live — when you are back online the app reconnects, replays any missed balls and
            refreshes the scoreboard, predictions and chat.
          </p>
          <p
            className="flex items-center justify-center gap-1.5 text-xs text-muted"
            role="status"
            aria-live="polite"
          >
            <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            {online
              ? lastSync
                ? `Server reachable · checked at ${lastSync}`
                : 'Checking the server…'
              : 'Waiting for network connection'}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" onClick={() => window.location.reload()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </Button>
            <Button asChild variant="secondary">
              <Link href="/">Go to matches</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
