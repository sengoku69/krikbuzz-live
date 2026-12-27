'use client';

import * as React from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';
import { usePwaInstall } from '@/hooks/use-pwa-install';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

/**
 * Contextual PWA install prompt shown on the Home page only when the browser
 * offers installation (never on first paint, never on every page). The fan
 * can install or dismiss; a dismissal is remembered.
 */
export function PwaInstallPrompt() {
  const { canInstall, promptInstall, dismiss } = usePwaInstall();
  if (!canInstall) return null;

  return (
    <Card
      className="border-accent/25 bg-gradient-to-r from-accent/[0.07] to-transparent"
      data-testid="pwa-install-prompt"
    >
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">Install Krikbuzz Live</p>
            <p className="text-xs text-muted">
              Add the match centre to your device for a full-screen, app-like experience.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            data-testid="pwa-install-button"
            onClick={async () => {
              const outcome = await promptInstall();
              if (outcome === 'accepted') toast.success('Krikbuzz Live installed');
              else if (outcome === 'dismissed') dismiss();
            }}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Install app
          </Button>
          <Button size="icon" variant="ghost" aria-label="Dismiss install prompt" onClick={dismiss}>
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
