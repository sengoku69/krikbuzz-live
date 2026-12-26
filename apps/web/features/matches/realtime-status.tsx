'use client';

import * as React from 'react';
import { Wifi, WifiOff, RefreshCw, CloudOff, TriangleAlert } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { LiveConnectionStatus } from '@/hooks/use-live-match-socket';

const STATUS_META: Record<
  LiveConnectionStatus,
  {
    label: string;
    className: string;
    icon: React.ComponentType<{ className?: string }>;
    spin?: boolean;
  }
> = {
  live: {
    label: 'LIVE',
    className: 'border-live/40 bg-live/10 text-live',
    icon: Wifi,
  },
  syncing: {
    label: 'SYNCING',
    className: 'border-info/40 bg-info/10 text-info',
    icon: RefreshCw,
    spin: true,
  },
  connecting: {
    label: 'CONNECTING',
    className: 'border-info/40 bg-info/10 text-info',
    icon: RefreshCw,
    spin: true,
  },
  reconnecting: {
    label: 'RECONNECTING',
    className: 'border-warning/40 bg-warning/10 text-warning',
    icon: RefreshCw,
    spin: true,
  },
  degraded: {
    label: 'DEGRADED',
    className: 'border-warning/40 bg-warning/10 text-warning',
    icon: TriangleAlert,
  },
  disconnected: {
    label: 'DISCONNECTED',
    className: 'border-border bg-surface-elevated text-muted',
    icon: CloudOff,
  },
};

/**
 * Compact realtime connection indicator using the existing badge language.
 * LIVE = WebSocket connected and synchronised; SYNCING = replaying missed
 * balls; RECONNECTING = connection lost, retrying with backoff; DEGRADED =
 * Redis realtime transport impaired (database still authoritative);
 * DISCONNECTED = no connection.
 */
export function ConnectionStatusBadge({
  status,
  lastEventAt,
  reconnectAttempt,
  className,
}: {
  status: LiveConnectionStatus;
  lastEventAt?: number | null;
  reconnectAttempt?: number;
  className?: string;
}) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span
      role="status"
      aria-live="polite"
      data-testid="realtime-status"
      data-status={status}
      title={
        lastEventAt ? `Last ball received ${new Date(lastEventAt).toLocaleTimeString()}` : undefined
      }
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wider uppercase',
        meta.className,
        className,
      )}
    >
      {status === 'live' ? (
        <span className="animate-live-dot h-1.5 w-1.5 rounded-full bg-live" aria-hidden="true" />
      ) : (
        <Icon className={cn('h-3 w-3', meta.spin && 'animate-spin')} aria-hidden="true" />
      )}
      {meta.label}
      {status === 'reconnecting' && reconnectAttempt && reconnectAttempt > 1
        ? ` (${reconnectAttempt})`
        : ''}
    </span>
  );
}

/** Small footer note describing the realtime transport. */
export function RealtimeTransportNote({ status }: { status: LiveConnectionStatus }) {
  const text =
    status === 'live'
      ? 'Native WebSocket stream — every committed ball is delivered in sequence.'
      : status === 'syncing'
        ? 'Replaying missed deliveries from the server…'
        : status === 'degraded'
          ? 'Realtime transport impaired — deliveries are recovered from the database.'
          : status === 'disconnected'
            ? 'Live connection unavailable. Retrying automatically.'
            : 'Connecting to the live ball feed…';
  return (
    <p className="flex items-center gap-1.5 text-[11px] text-muted" data-testid="realtime-note">
      {status === 'disconnected' ? (
        <WifiOff className="h-3 w-3" aria-hidden="true" />
      ) : (
        <Wifi className="h-3 w-3" aria-hidden="true" />
      )}
      {text}
    </p>
  );
}
