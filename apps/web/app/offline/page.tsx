import type { Metadata } from 'next';
import { OfflineView } from '@/features/pwa/offline-view';

export const metadata: Metadata = { title: 'You are offline' };

export default function OfflinePage() {
  return <OfflineView />;
}
