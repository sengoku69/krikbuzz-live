'use client';

import * as React from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BarChart3,
  CalendarClock,
  MessageSquare,
  Save,
  ShieldAlert,
  Target,
  User as UserIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/use-auth';
import { ApiError } from '@/services/api-client';
import { fetchProfile, updateProfileName } from '@/services/profile.service';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState } from '@/components/shared/states';
import { PageSkeleton } from '@/components/shared/loading';
import { NotificationPreferencesCard } from '@/features/profile/notification-preferences-card';
import { formatDateTime } from '@/lib/utils';

function ProfileSkeleton() {
  return <PageSkeleton />;
}

export function ProfileView() {
  const { user, isLoading: authLoading, refresh } = useAuth();
  const queryClient = useQueryClient();

  const profileQuery = useQuery({
    queryKey: ['profile'],
    enabled: Boolean(user),
    queryFn: ({ signal }) => fetchProfile(signal),
    retry: false,
    staleTime: 0,
  });

  // `null` means "follow the server value"; editing sets a local override.
  const [nameOverride, setNameOverride] = React.useState<string | null>(null);
  const name = nameOverride ?? profileQuery.data?.user.name ?? '';
  const setName = setNameOverride;
  const [saving, setSaving] = React.useState(false);
  const [nameError, setNameError] = React.useState<string | null>(null);

  if (authLoading) return <ProfileSkeleton />;

  if (!user) {
    return (
      <div className="space-y-6">
        <div className="space-y-1.5">
          <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Account</p>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            Your profile
          </h1>
        </div>
        <EmptyState
          icon={ShieldAlert}
          title="Log in to view your profile"
          description="Your profile shows your prediction record, notification preferences and account settings."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild size="sm">
                <Link href="/login">Log in</Link>
              </Button>
              <Button asChild size="sm" variant="secondary">
                <Link href="/signup">Sign up</Link>
              </Button>
            </div>
          }
        />
      </div>
    );
  }

  if (profileQuery.isLoading) return <ProfileSkeleton />;
  if (profileQuery.isError || !profileQuery.data) {
    return (
      <ErrorState
        title="Unable to load your profile"
        description="We couldn't load your account details. Please try again."
        onRetry={() => void profileQuery.refetch()}
      />
    );
  }

  const { user: account, stats, preferences, push } = profileQuery.data;
  const isFan = account.role === 'FAN';

  const handleSaveName = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setNameError('Name must be at least 2 characters.');
      return;
    }
    setNameError(null);
    setSaving(true);
    try {
      await updateProfileName(trimmed);
      setNameOverride(null);
      await refresh();
      void queryClient.invalidateQueries({ queryKey: ['profile'] });
      toast.success('Profile updated');
    } catch (err) {
      const message =
        err instanceof ApiError
          ? (err.details?.[0]?.message ?? err.message)
          : 'Could not update your profile.';
      setNameError(message);
    } finally {
      setSaving(false);
    }
  };

  const statsGrid = [
    { icon: Target, label: 'Predictions', value: stats.predictions },
    { icon: BarChart3, label: 'Points', value: stats.points },
    { icon: BarChart3, label: 'Exact predictions', value: stats.exactPredictions },
    { icon: MessageSquare, label: 'Chat messages', value: stats.chatMessages },
  ];

  return (
    <div className="min-w-0 space-y-6" data-testid="profile-view">
      <div className="space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.16em] text-accent uppercase">Account</p>
        <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Your profile
        </h1>
        <p className="text-sm text-muted">
          Your account information, prediction record and notification preferences.
        </p>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader className="flex-row items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
                  <UserIcon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <CardTitle className="text-base">Account information</CardTitle>
                  <CardDescription className="break-all">
                    Signed in as {account.email}
                  </CardDescription>
                </div>
              </div>
              <Badge variant={account.role === 'ADMIN' ? 'accent' : 'info'}>{account.role}</Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={handleSaveName} className="space-y-2" noValidate>
                <label htmlFor="profile-name" className="block text-sm font-medium text-foreground">
                  Display name
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="profile-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={80}
                    autoComplete="name"
                    className="h-10 min-w-0 flex-1 rounded-[10px] border border-border bg-surface-secondary px-3 text-sm text-foreground placeholder:text-muted/60 focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60 disabled:opacity-50"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={saving || name.trim() === account.name || name.trim().length < 2}
                  >
                    <Save className="h-4 w-4" aria-hidden="true" />
                    {saving ? 'Saving…' : 'Save name'}
                  </Button>
                </div>
                {nameError && (
                  <p role="alert" className="text-xs text-live">
                    {nameError}
                  </p>
                )}
              </form>
              <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-2">
                <div className="min-w-0 rounded-[10px] border border-border bg-surface-secondary/50 px-3 py-2">
                  <dt className="text-xs text-muted">Email</dt>
                  <dd className="font-medium break-all text-foreground">{account.email}</dd>
                </div>
                <div className="min-w-0 rounded-[10px] border border-border bg-surface-secondary/50 px-3 py-2">
                  <dt className="flex items-center gap-1.5 text-xs text-muted">
                    <CalendarClock className="h-3 w-3" aria-hidden="true" />
                    Joined
                  </dt>
                  <dd className="font-medium text-foreground">{formatDateTime(stats.joinedAt)}</dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          {isFan && (
            <NotificationPreferencesCard
              preferences={preferences}
              subscriptions={push.subscriptions}
              pushConfigured={push.configured}
            />
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Your activity</CardTitle>
              <CardDescription>Counted from your stored predictions and chat.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                {statsGrid.map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-[10px] border border-border bg-surface-secondary/60 p-3"
                  >
                    <div className="flex items-center gap-1.5 text-xs text-muted">
                      <stat.icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {stat.label}
                    </div>
                    <p className="tabular mt-1 font-mono text-xl font-bold text-foreground">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="secondary">
                  <Link href="/predictions">View predictions</Link>
                </Button>
                <Button asChild size="sm" variant="ghost">
                  <Link href="/leaderboard">Leaderboard</Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Installed app & offline</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed text-muted">
              <p>
                Krikbuzz Live can be installed as an app from the Home page when your browser offers
                it. If you lose connection, the app shows an offline notice and reconnects
                automatically — missed balls are replayed and the scoreboard refreshes.
              </p>
              <p>
                Cached scores are never shown as live, and predictions or chat messages are never
                queued while offline.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
