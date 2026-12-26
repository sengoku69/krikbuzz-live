'use client';

import * as React from 'react';
import * as LabelPrimitive from '@radix-ui/react-label';
import { cn } from '@/lib/utils';

export const Label = React.forwardRef<
  React.ElementRef<typeof LabelPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof LabelPrimitive.Root>
>(({ className, ...props }, ref) => (
  <LabelPrimitive.Root
    ref={ref}
    className={cn(
      'text-sm leading-none font-medium text-foreground peer-disabled:opacity-60',
      className,
    )}
    {...props}
  />
));
Label.displayName = 'Label';

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type, ...props }, ref) => (
  <input
    type={type}
    ref={ref}
    className={cn(
      'flex h-11 w-full rounded-[10px] border border-border bg-surface-secondary px-3.5 text-sm text-foreground transition-colors placeholder:text-muted/70',
      'focus-visible:border-accent/70 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/60',
      'disabled:cursor-not-allowed disabled:opacity-50',
      'aria-[invalid=true]:border-live/70',
      className,
    )}
    {...props}
  />
));
Input.displayName = 'Input';
