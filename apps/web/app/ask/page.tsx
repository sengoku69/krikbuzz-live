import type { Metadata } from 'next';
import { AskView } from '@/features/ask/ask-view';

export const metadata: Metadata = { title: 'Ask the Match' };

export default function AskPage() {
  return <AskView />;
}
