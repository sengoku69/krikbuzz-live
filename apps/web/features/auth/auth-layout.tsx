import * as React from 'react';
import { BrandMark } from '@/components/layout/brand';
import { cn } from '@/lib/utils';

interface AuthLayoutProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  footer: React.ReactNode;
}

/** Split-screen authentication shell shared by login and signup. */
export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden border-r border-border bg-surface-secondary lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              'radial-gradient(700px 400px at 20% 10%, rgb(185 243 107 / 0.12), transparent 60%), radial-gradient(600px 400px at 90% 90%, rgb(84 184 232 / 0.12), transparent 60%)',
          }}
          aria-hidden="true"
        />
        <div className="relative">
          <BrandMark />
        </div>
        <div className="relative max-w-lg space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-live/40 bg-live/10 px-3 py-1 text-xs font-semibold tracking-wider text-live uppercase">
            <span
              className="animate-live-dot h-1.5 w-1.5 rounded-full bg-live"
              aria-hidden="true"
            />
            Live match centre
          </div>
          <h2 className="text-4xl leading-[1.1] font-extrabold tracking-tight text-foreground">
            Every ball.
            <br />
            Every run.
            <br />
            <span className="text-accent">In real time.</span>
          </h2>
          <p className="text-base leading-relaxed text-muted">
            Ball-by-ball scores, over predictions, leaderboards and fan chat — built for Indian
            cricket fans who never miss a moment.
          </p>
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Ball updates', value: '< 1s' },
              { label: 'Prediction buckets', value: '3' },
              { label: 'Fans supported', value: '100k' },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-[14px] border border-border bg-surface/70 p-4"
              >
                <p className="tabular text-2xl font-bold text-accent">{stat.value}</p>
                <p className="mt-1 text-xs text-muted">{stat.label}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="relative text-xs text-muted/70">
          © Krikbuzz Live — Real-time cricket match centre
        </p>
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <BrandMark />
          </div>
          <div className="rounded-[18px] border border-border bg-surface p-6 shadow-[var(--shadow-elevated)] sm:p-8">
            <div className="mb-6 space-y-1.5">
              <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
              <p className="text-sm leading-relaxed text-muted">{subtitle}</p>
            </div>
            {children}
          </div>
          <div className="mt-6 text-center">{footer}</div>
        </div>
      </div>
    </div>
  );
}

export function FormField({
  label,
  htmlFor,
  error,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-2', className)}>
      <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {error && (
        <p role="alert" className="text-xs font-medium text-live">
          {error}
        </p>
      )}
    </div>
  );
}
