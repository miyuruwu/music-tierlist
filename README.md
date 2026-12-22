# Music Playlist Higher-Lower Ranker

Rank every song in your Spotify or YouTube Music playlist into an accurate full top list using a higher-lower comparison game.

## Features

- **Spotify & YouTube Music Playlist Import**
  - Paste a public Spotify (`open.spotify.com/playlist/...`) or YouTube / YouTube Music (`music.youtube.com/playlist?list=...`, `youtube.com/playlist?list=...`) playlist URL.
  - Supports playlists with 100+ tracks via paginated fetching.
  - Optional Spotify Client Credentials support (`SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET`), plus zero-key public import.
  - Manual / file tracklist fallback (plain text `Artist - Title` / `Title`, CSV, JSON, and **Spotify Account Data** exports: `Spotify_Account_Data.zip`, `Playlist1.json`, `YourLibrary.json`, or the unzipped data folder).
- **Higher-Lower Comparison Engine**
  - Steps through your playlist in order using an exact Binary Insertion Sort ranking engine so every track is placed accurately with minimal comparisons.
  - Displays track title, artist, duration, artwork, `<audio>` previews, and optional Spotify/YouTube embedded players.
  - Keyboard shortcuts (`1` / `ArrowLeft`, `2` / `ArrowRight`, `Z` / `U` to undo) and automatic `localStorage` session persistence.
- **Export & Share**
  - Export your full ranked list as Markdown, CSV, or JSON.
  - Share challenge links (`?playlist=...`) or read-only result links (`#share=...`).

## Getting Started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Optional Environment Variables

Copy `.env.example` to `.env.local` (or set in your hosting provider like Vercel):

```env
# Public URL for canonical, Open Graph, robots.txt, and sitemap.xml
NEXT_PUBLIC_SITE_URL=https://your-domain.example.com

# Official Spotify Web API Client Credentials (recommended for >100-track public playlists)
SPOTIFY_CLIENT_ID=your_client_id
SPOTIFY_CLIENT_SECRET=your_client_secret

# Upstash Redis REST API (optional distributed rate limiting for serverless/multi-instance deploys)
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_token
```

## Scripts

- `npm run dev` — Start the Next.js development server
- `npm run build` — Build for production
- `npm run start` — Start the production server
- `npm run typecheck` — Run TypeScript type checking
- `npm run lint` — Run ESLint
- `npm test` — Run unit and component tests (Vitest)
- `npm run test:e2e` — Run end-to-end tests (Playwright)
