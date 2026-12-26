'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/** Compact, shimmering skeleton for list/card loading states. */
export function LoadingBlock({ className }: { className?: string }) {
  return (
    <div
      className={cn('skeleton-shimmer rounded-[14px] border border-border bg-surface', className)}
      aria-hidden="true"
    />
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading">
      <div className="space-y-2">
        <LoadingBlock className="h-8 w-56" />
        <LoadingBlock className="h-4 w-80" />
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <LoadingBlock key={i} className="h-40" />
        ))}
      </div>
    </div>
  );
}
