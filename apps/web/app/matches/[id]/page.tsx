import type { Metadata } from 'next';
import { MatchCentreView } from '@/features/matches/match-centre-view';

export const metadata: Metadata = { title: 'Live Match Centre' };

export default function MatchPage() {
  return <MatchCentreView />;
}
