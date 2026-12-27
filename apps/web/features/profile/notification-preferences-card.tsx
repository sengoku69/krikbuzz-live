'use client';

import * as React from 'react';
import { Bell, BellOff, BellRing, Loader2, Send } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { NotificationPreferences } from '@krikbuzz/shared';
import { toast } from 'sonner';
import { ApiError } from '@/services/api-client';
import { sendTestNotification, updateNotificationPreferences } from '@/services/profile.service';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const PREFERENCE_ROWS: Array<{
  key: keyof NotificationPreferences;
  label: string;
  description: string;
}> = [
  { key: 'wickets', label: 'Wickets', description: 'When a wicket falls in the live match.' },
  {
    key: 'boundaries',
    label: 'Boundaries',
    description: 'When a four or six is scored in the live match.',
  },
  {
    key: 'overCompleted',
    label: 'Over completed',
    description: 'At the end of every over (quiet by default).',
  },
  {
    key: 'matchCompleted',
    label: 'Match completed',
    description: 'When a match cycle finishes with a result.',
  },
  {
    key: 'predictions',
    label: 'Prediction results',
    description: 'When your over prediction is scored.',
  },
  {
    key: 'summaries',
    label: 'AI innings summaries',
    description: 'When an AI summary for a completed innings is ready (off by default).',
  },
];

function Toggle({
  checked,
  onChange,
  disabled,
  label,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  id: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'border-accent/60 bg-accent/30' : 'border-border bg-surface-elevated',
      )}
    >
      <span
        className={cn(
          'inline-block h-4 w-4 rounded-full bg-foreground transition-transform',
          checked ? 'translate-x-[22px] bg-accent' : 'translate-x-[3px]',
        )}
        aria-hidden="true"
      />
    </button>
  );
}

/**
 * Push notification controls (Profile page): opt-in device registration,
 * per-event preferences and a test notification. Permission is only requested
 * from the explicit "Enable" button — never automatically.
 */
export function NotificationPreferencesCard({
  preferences: initial,
  subscriptions: initialSubscriptions,
  pushConfigured,
}: {
  preferences: NotificationPreferences;
  subscriptions: number;
  pushConfigured: boolean;
}) {
  const queryClient = useQueryClient();
  const push = usePushNotifications(true);
  const [prefs, setPrefs] = React.useState<NotificationPreferences>(initial);
  const [subscriptions, setSubscriptions] = React.useState(initialSubscriptions);
  const [savingKey, setSavingKey] = React.useState<string | null>(null);
  const [testing, setTesting] = React.useState(false);

  const patch = async (key: keyof NotificationPreferences, value: boolean) => {
    const previous = prefs;
    setPrefs((p) => ({ ...p, [key]: value }));
    setSavingKey(key);
    try {
      const res = await updateNotificationPreferences({ [key]: value });
      setPrefs(res.preferences);
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
    } catch (err) {
      setPrefs(previous);
      toast.error(
        err instanceof ApiError ? err.message : 'Could not save your notification preference.',
      );
    } finally {
      setSavingKey(null);
    }
  };

  const handleEnable = async () => {
    const ok = await push.enable();
    if (ok) {
      setSubscriptions((n) => Math.max(1, n + 1));
      toast.success('Notifications enabled on this device');
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
    } else if (push.support === 'denied') {
      toast.error('Notifications are blocked in your browser settings.');
    }
  };

  const handleDisable = async () => {
    await push.disable();
    setSubscriptions((n) => Math.max(0, n - 1));
    toast.success('Notifications turned off on this device');
    void queryClient.invalidateQueries({ queryKey: ['profile'] });
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await sendTestNotification();
      toast.success(
        `Test notification queued for ${res.subscriptions} ${res.subscriptions === 1 ? 'device' : 'devices'}.`,
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Could not queue a test notification.');
    } finally {
      setTesting(false);
    }
  };

  const supportMessage: Record<string, string> = {
    unsupported:
      'This browser does not support Web Push notifications. You can still follow every ball live in the app.',
    'not-configured':
      'Push notifications are not configured on this server yet. All other features work normally.',
    denied:
      'Notifications are blocked for this site. Allow them in your browser settings to receive match alerts.',
  };

  const message =
    push.support === 'unsupported' || push.support === 'not-configured' || push.support === 'denied'
      ? supportMessage[push.support]
      : null;

  return (
    <Card id="notifications" data-testid="notification-preferences">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
            <BellRing className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <CardTitle className="text-base">Match notifications</CardTitle>
            <CardDescription>
              Opt in to browser push alerts for wickets, boundaries, results and your predictions.
            </CardDescription>
          </div>
        </div>
        <Badge variant={push.subscribed ? 'success' : 'default'}>
          {push.subscribed ? 'On for this device' : 'Off on this device'}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-5">
        {message && (
          <p
            role="status"
            className="rounded-[10px] border border-border bg-surface-secondary/60 px-3 py-2 text-xs leading-relaxed text-muted"
            data-testid="push-support-message"
          >
            {message}
          </p>
        )}
        {push.error && (
          <p
            role="alert"
            className="rounded-[10px] border border-live/40 bg-live/10 px-3 py-2 text-xs text-live"
          >
            {push.error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {push.support !== 'unsupported' && push.support !== 'not-configured' && (
            <>
              {!push.subscribed ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={push.busy || push.support === 'denied'}
                  onClick={() => void handleEnable()}
                  data-testid="push-enable"
                >
                  {push.busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Bell className="h-4 w-4" aria-hidden="true" />
                  )}
                  Enable on this device
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={push.busy}
                  onClick={() => void handleDisable()}
                  data-testid="push-disable"
                >
                  <BellOff className="h-4 w-4" aria-hidden="true" />
                  Turn off on this device
                </Button>
              )}
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={testing || subscriptions === 0}
            onClick={() => void handleTest()}
            data-testid="push-test"
          >
            {testing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            Send test notification
          </Button>
          <span className="text-xs text-muted">
            {subscriptions} {subscriptions === 1 ? 'device' : 'devices'} registered
            {pushConfigured ? '' : ' · server push not configured'}
          </span>
        </div>

        <div className="space-y-1 rounded-[10px] border border-border bg-surface-secondary/40 p-3">
          <div className="flex items-center justify-between gap-3 px-1 pb-2">
            <div>
              <p className="text-sm font-medium text-foreground">All notifications</p>
              <p className="text-xs text-muted">Master switch for every alert below.</p>
            </div>
            <Toggle
              id="pref-enabled"
              label="All notifications"
              checked={prefs.enabled}
              disabled={savingKey !== null}
              onChange={(next) => void patch('enabled', next)}
            />
          </div>
          <div className="h-px bg-border" />
          <ul className="divide-y divide-border">
            {PREFERENCE_ROWS.map((row) => (
              <li key={row.key} className="flex items-center justify-between gap-3 px-1 py-2.5">
                <label htmlFor={`pref-${row.key}`} className="min-w-0 cursor-pointer">
                  <span className="block text-sm font-medium text-foreground">{row.label}</span>
                  <span className="block text-xs text-muted">{row.description}</span>
                </label>
                <Toggle
                  id={`pref-${row.key}`}
                  label={row.label}
                  checked={prefs[row.key]}
                  disabled={savingKey !== null || !prefs.enabled}
                  onChange={(next) => void patch(row.key, next)}
                />
              </li>
            ))}
          </ul>
        </div>
        <p className="text-[11px] leading-relaxed text-muted">
          We only ask for notification permission when you press “Enable on this device”, and never
          send more than the events you choose above.
        </p>
      </CardContent>
    </Card>
  );
}
