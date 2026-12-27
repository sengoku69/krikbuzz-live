import type { Metadata, Viewport } from 'next';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import '@/styles/globals.css';
import { Providers } from './providers';
import { AppShell } from '@/components/layout/app-shell';
import { ServiceWorkerRegistrar } from '@/components/pwa/service-worker-registrar';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'),
  title: {
    default: 'Krikbuzz Live — Real-time cricket match centre',
    template: '%s · Krikbuzz Live',
  },
  description:
    'Follow live cricket scores, ball-by-ball updates, over predictions, leaderboards and fan chat in real time.',
  applicationName: 'Krikbuzz Live',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: 'Krikbuzz Live',
    statusBarStyle: 'black-translucent',
  },
  icons: {
    icon: [
      { url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  openGraph: {
    title: 'Krikbuzz Live — Real-time cricket match centre',
    description:
      'Live scores, ball-by-ball updates, over predictions, leaderboards, fan chat and a grounded AI match assistant.',
    type: 'website',
    siteName: 'Krikbuzz Live',
  },
};

export const viewport: Viewport = {
  themeColor: '#080D18',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-dvh antialiased">
        <Providers>
          <AppShell>{children}</AppShell>
        </Providers>
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
