import type { Metadata } from 'next';
import { getSiteUrl } from '@/lib/siteUrl';
import './globals.css';

const SITE_URL = getSiteUrl();

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Playlist Tierlist — Higher-Lower Music Ranker',
  description:
    'Import your Spotify or YouTube Music playlist and compare tracks head-to-head to build one exact ordered list.',
  alternates: {
    canonical: SITE_URL,
  },
  openGraph: {
    title: 'Playlist Tierlist — Higher-Lower Music Ranker',
    description:
      'Turn any Spotify or YouTube Music playlist into one definitive ordered list via head-to-head comparisons.',
    type: 'website',
    url: SITE_URL,
    siteName: 'Playlist Tierlist',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Playlist Tierlist — Higher-Lower Music Ranker',
    description:
      'Turn any Spotify or YouTube Music playlist into one definitive ordered list via head-to-head comparisons.',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500&display=swap"
        />
      </head>
      <body className="min-h-screen antialiased selection:bg-[#d98a3c]/25 selection:text-[#efe9de]">
        {children}
      </body>
    </html>
  );
}
