import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
  /** When true, renders a "coming soon" styled state for future-phase features. */
  comingSoon?: boolean;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
  comingSoon = false,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-[14px] border border-dashed border-border bg-surface/50 px-6 py-12 text-center',
        className,
      )}
    >
      <div
        className={cn(
          'flex h-12 w-12 items-center justify-center rounded-xl border',
          comingSoon
            ? 'border-info/30 bg-info/10 text-info'
            : 'border-border bg-surface-elevated text-muted',
        )}
      >
        <Icon className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
        <p className="mx-auto max-w-md text-sm leading-relaxed text-muted">{description}</p>
      </div>
      {action}
    </div>
  );
}

interface ErrorStateProps {
  title?: string;
  description: string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorState({
  title = 'Something went wrong',
  description,
  onRetry,
  className,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-[14px] border border-live/30 bg-live/5 px-6 py-10 text-center',
        className,
      )}
    >
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="max-w-md text-sm text-muted">{description}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-[10px] border border-border bg-surface-elevated px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-accent/50"
        >
          Try again
        </button>
      )}
    </div>
  );
}
