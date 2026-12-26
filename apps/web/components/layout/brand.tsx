import Link from 'next/link';
import { cn } from '@/lib/utils';

/** KRIKBUZZ LIVE brand mark: lime cricket-ball glyph + wordmark. */
export function BrandMark({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  return (
    <Link
      href="/"
      className={cn('group flex items-center gap-2.5', className)}
      aria-label="Krikbuzz Live home"
    >
      <span className="relative flex h-9 w-9 items-center justify-center rounded-[10px] bg-accent text-accent-foreground shadow-[0_8px_24px_-10px_rgb(185_243_107/0.8)]">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
          <path
            d="M5.5 6.5c4 2.5 4 8.5 0 11M18.5 6.5c-4 2.5-4 8.5 0 11"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="text-[15px] font-extrabold tracking-[0.06em] text-foreground">
            KRIKBUZZ<span className="text-accent"> LIVE</span>
          </span>
          <span className="mt-1 text-[10px] font-medium tracking-[0.2em] text-muted uppercase">
            Match Centre
          </span>
        </span>
      )}
    </Link>
  );
}
