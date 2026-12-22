import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Playlist Tierlist — Higher-Lower Music Ranker',
  description:
    'Import your Spotify or YouTube Music playlist and rank every track in a Higher-Lower showdown to build your exact top list.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased selection:bg-emerald-500/30 selection:text-white">
        {children}
      </body>
    </html>
  );
}
