'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  Bot,
  House,
  LogIn,
  LogOut,
  Bell,
  MessageSquare,
  Shield,
  Target,
  Trophy,
  UserPlus,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { BrandMark } from '@/components/layout/brand';
import { Button } from '@/components/ui/button';
import { ConnectivityBanner } from '@/components/pwa/connectivity-banner';

interface NavItem {
  href: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  liveDot?: boolean;
  /** Shown in the desktop sidebar for signed-in users only (kept out of the mobile bar). */
  signedInOnly?: boolean;
}

const PRIMARY_NAV: NavItem[] = [
  { href: '/', label: 'Home / Matches', shortLabel: 'Home', icon: House },
  {
    href: '/matches/demo',
    label: 'Live Match Centre',
    shortLabel: 'Live',
    icon: Activity,
    liveDot: true,
  },
  { href: '/predictions', label: 'Predictions', shortLabel: 'Predict', icon: Target },
  { href: '/leaderboard', label: 'Leaderboard', shortLabel: 'Ranks', icon: Trophy },
  { href: '/chat', label: 'Fan Chat', shortLabel: 'Chat', icon: MessageSquare },
  { href: '/ask', label: 'Ask the Match', shortLabel: 'Ask', icon: Bot },
];

const ACCOUNT_NAV: NavItem[] = [
  {
    href: '/profile',
    label: 'Profile & alerts',
    shortLabel: 'Profile',
    icon: UserRound,
    signedInOnly: true,
  },
];

const ADMIN_NAV: NavItem[] = [
  { href: '/admin', label: 'Admin Dashboard', shortLabel: 'Admin', icon: Shield, adminOnly: true },
];

function isActive(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-sm font-medium transition-all duration-200',
        active
          ? 'bg-accent/10 text-accent'
          : 'text-muted hover:bg-surface-elevated/60 hover:text-foreground',
      )}
    >
      {active && (
        <span
          className="absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-full bg-accent"
          aria-hidden="true"
        />
      )}
      <Icon
        className={cn(
          'h-[18px] w-[18px] shrink-0',
          active ? 'text-accent' : 'text-muted group-hover:text-foreground',
        )}
        aria-hidden="true"
      />
      <span className="truncate">{item.label}</span>
      {item.liveDot && (
        <span
          className="animate-live-dot ml-auto h-2 w-2 rounded-full bg-live"
          aria-hidden="true"
        />
      )}
    </Link>
  );
}

function SidebarUserArea() {
  const { user, isLoading, logout } = useAuth();
  const [busy, setBusy] = React.useState(false);

  if (isLoading) {
    return (
      <div
        className="h-10 animate-pulse rounded-[10px] bg-surface-elevated/60"
        aria-hidden="true"
      />
    );
  }

  if (!user) {
    return (
      <div className="grid gap-2">
        <Link
          href="/login"
          className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] border border-border bg-surface-elevated px-4 text-sm font-medium text-foreground transition-colors hover:border-accent/50"
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          Log in
        </Link>
        <Link
          href="/signup"
          className="inline-flex h-10 items-center justify-center gap-2 rounded-[10px] bg-accent px-4 text-sm font-semibold text-accent-foreground transition-all hover:brightness-105"
        >
          <UserPlus className="h-4 w-4" aria-hidden="true" />
          Sign up
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Link
        href="/profile"
        className="flex items-center gap-3 rounded-[10px] border border-border bg-surface-elevated/50 px-3 py-2.5 transition-colors hover:border-accent/40"
      >
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-bold text-accent"
          aria-hidden="true"
        >
          {user.name.slice(0, 2).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
          <p className="truncate text-xs text-muted">
            {user.role === 'ADMIN' ? 'Administrator' : 'Fan'} · View profile
          </p>
        </div>
      </Link>
      <Button
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await logout();
          setBusy(false);
        }}
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        {busy ? 'Logging out…' : 'Log out'}
      </Button>
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const isAuthPage = pathname === '/login' || pathname === '/signup';

  const navItems = React.useMemo(() => {
    if (user?.role === 'ADMIN') return [...PRIMARY_NAV, ...ADMIN_NAV];
    return PRIMARY_NAV;
  }, [user]);

  const sidebarItems = React.useMemo(() => {
    const account = user ? ACCOUNT_NAV : [];
    if (user?.role === 'ADMIN') return [...PRIMARY_NAV, ...account, ...ADMIN_NAV];
    return [...PRIMARY_NAV, ...account];
  }, [user]);

  const skipLink = (
    <a
      href="#main-content"
      className="sr-only rounded-[10px] bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
    >
      Skip to main content
    </a>
  );

  if (isAuthPage) {
    return (
      <>
        {skipLink}
        <main id="main-content" className="min-h-dvh">
          {children}
        </main>
      </>
    );
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1600px]">
      {skipLink}
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[264px] flex-col border-r border-border bg-surface-secondary/80 backdrop-blur-xl lg:flex">
        <div className="flex h-16 items-center border-b border-border px-5">
          <BrandMark />
        </div>
        <nav aria-label="Primary" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          <p className="px-3 pb-2 text-[11px] font-semibold tracking-[0.14em] text-muted/70 uppercase">
            Match Centre
          </p>
          {sidebarItems.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} />
          ))}
        </nav>
        <div className="border-t border-border p-4">
          <SidebarUserArea />
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[264px]">
        {/* Top bar */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-border bg-background/85 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <BrandMark compact />
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
              Krikbuzz Live — Match Centre
            </span>
          </div>
          <div className="flex items-center gap-2">
            {user ? (
              <>
                <Link
                  href="/profile#notifications"
                  aria-label="Notification preferences"
                  title="Notification preferences"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-[10px] border border-border bg-surface text-muted transition-colors hover:border-accent/50 hover:text-foreground"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/profile"
                  className="hidden items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-accent/50 sm:inline-flex"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent/15 text-[10px] font-bold text-accent">
                    {user.name.slice(0, 2).toUpperCase()}
                  </span>
                  {user.name}
                </Link>
                <Button
                  variant="ghost"
                  size="sm"
                  className="lg:hidden"
                  onClick={() => void logout()}
                >
                  Log out
                </Button>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex h-9 items-center rounded-[10px] border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:border-accent/50"
                >
                  Log in
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex h-9 items-center rounded-[10px] bg-accent px-3 text-sm font-semibold text-accent-foreground transition-all hover:brightness-105"
                >
                  Sign up
                </Link>
              </>
            )}
          </div>
        </header>

        {/* Content */}
        <main id="main-content" className="flex-1 px-4 pt-6 pb-28 sm:px-6 lg:px-8 lg:pb-10">
          <ConnectivityBanner />
          {children}
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Mobile primary"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface-secondary/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
      >
        <div
          className={cn(
            'grid',
            navItems.length > PRIMARY_NAV.length ? 'grid-cols-7' : 'grid-cols-6',
          )}
        >
          {navItems.map((item) => {
            const active = isActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex flex-col items-center gap-1 px-1 py-2.5 text-[10px] font-medium transition-colors',
                  active ? 'text-accent' : 'text-muted',
                )}
              >
                {active && (
                  <span
                    className="absolute top-0 h-[2px] w-8 rounded-full bg-accent"
                    aria-hidden="true"
                  />
                )}
                <Icon className="h-5 w-5" aria-hidden="true" />
                {item.shortLabel}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
