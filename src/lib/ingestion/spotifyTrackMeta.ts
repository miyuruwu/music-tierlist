import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  type Fetcher,
} from '@/lib/ingestion/types';
import { sanitizeHttpUrl } from '@/lib/types';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const SPOTIFY_TRACK_ID_RE = /^[A-Za-z0-9]{10,40}$/;

export interface SpotifyTrackMeta {
  artworkUrl: string | null;
  previewUrl: string | null;
  durationMs: number | null;
}

export type SpotifyEmbedKind = 'track' | 'episode';

interface CoverImageCandidate {
  url?: unknown;
  width?: unknown;
  height?: unknown;
  maxWidth?: unknown;
  maxHeight?: unknown;
}

function pickBestImage(images: unknown): string | null {
  if (!Array.isArray(images) || images.length === 0) {
    return null;
  }

  let bestUrl: string | null = null;
  let bestScore = -1;

  for (const item of images) {
    if (!item || typeof item !== 'object') continue;
    const img = item as CoverImageCandidate;
    const sanitized = sanitizeHttpUrl(img.url);
    if (!sanitized) continue;

    const w =
      typeof img.width === 'number' && Number.isFinite(img.width)
        ? img.width
        : typeof img.maxWidth === 'number' && Number.isFinite(img.maxWidth)
          ? img.maxWidth
          : 0;
    const h =
      typeof img.height === 'number' && Number.isFinite(img.height)
        ? img.height
        : typeof img.maxHeight === 'number' && Number.isFinite(img.maxHeight)
          ? img.maxHeight
          : 0;
    const score = w * h || w || h || 1;

    if (bestUrl === null || score > bestScore) {
      bestUrl = sanitized;
      bestScore = score;
    }
  }

  return bestUrl;
}

/**
 * Parses Spotify's public `/embed/track/<id>` or `/embed/episode/<id>` HTML
 * (`__NEXT_DATA__`) to extract album artwork, 30s MP3 audio preview, and duration.
 */
export function parseSpotifyTrackEmbedHtml(html: string): SpotifyTrackMeta | null {
  const match =
    /<script\b[^>]*\bid\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html,
    );
  if (!match || !match[1]) {
    return null;
  }

  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(match[1].trim());
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    parsed = raw as Record<string, unknown>;
  } catch {
    return null;
  }

  const props = parsed.props as Record<string, unknown> | undefined;
  const pageProps = props?.pageProps as Record<string, unknown> | undefined;
  const state = pageProps?.state as Record<string, unknown> | undefined;
  const data = state?.data as Record<string, unknown> | undefined;
  const entity =
    (data?.entity as Record<string, unknown> | undefined) ??
    (pageProps?.entity as Record<string, unknown> | undefined);

  if (!entity || typeof entity !== 'object') {
    return null;
  }

  const visualIdentity = entity.visualIdentity as
    | { image?: unknown }
    | undefined;
  const coverArt = entity.coverArt as { sources?: unknown } | undefined;
  const artworkUrl =
    pickBestImage(visualIdentity?.image) ??
    pickBestImage(coverArt?.sources) ??
    pickBestImage(entity.images);

  const audioPreview = entity.audioPreview as { url?: unknown } | null | undefined;
  const previewUrl = sanitizeHttpUrl(audioPreview?.url ?? entity.previewUrl);

  const durationMs =
    typeof entity.duration === 'number' &&
    Number.isFinite(entity.duration) &&
    entity.duration >= 0
      ? Math.round(entity.duration)
      : null;

  return {
    artworkUrl,
    previewUrl,
    durationMs,
  };
}

/**
 * Fetches artwork, audio preview, and duration for a single Spotify track/episode
 * using Spotify's public embed page (with oEmbed fallback for artwork).
 */
export async function fetchSpotifyTrackMeta(
  spotifyId: string,
  options?: {
    kind?: SpotifyEmbedKind;
    fetcher?: Fetcher;
    timeoutMs?: number;
  },
): Promise<SpotifyTrackMeta> {
  const trimmedId = spotifyId.trim();
  if (!SPOTIFY_TRACK_ID_RE.test(trimmedId)) {
    return { artworkUrl: null, previewUrl: null, durationMs: null };
  }

  const kind: SpotifyEmbedKind =
    options?.kind === 'episode' ? 'episode' : 'track';
  const fetcher: Fetcher = options?.fetcher ?? fetch;
  const timeoutMs = options?.timeoutMs ?? Math.min(DEFAULT_FETCH_TIMEOUT_MS, 8_000);

  let artworkUrl: string | null = null;
  let previewUrl: string | null = null;
  let durationMs: number | null = null;

  try {
    const embedUrl = `https://open.spotify.com/embed/${kind}/${encodeURIComponent(trimmedId)}`;
    const res = await fetchWithTimeout(
      fetcher,
      embedUrl,
      {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
        },
      },
      timeoutMs,
    );

    if (res.ok) {
      const html = await res.text();
      const parsed = parseSpotifyTrackEmbedHtml(html);
      if (parsed) {
        artworkUrl = parsed.artworkUrl;
        previewUrl = parsed.previewUrl;
        durationMs = parsed.durationMs;
      }
    }
  } catch {
    // Fall through to oEmbed fallback below
  }

  if (!artworkUrl) {
    try {
      const targetUrl = `https://open.spotify.com/${kind}/${encodeURIComponent(trimmedId)}`;
      const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(targetUrl)}`;
      const oembedRes = await fetchWithTimeout(
        fetcher,
        oembedUrl,
        {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'application/json',
          },
        },
        timeoutMs,
      );

      if (oembedRes.ok) {
        const data = (await oembedRes.json()) as { thumbnail_url?: unknown };
        artworkUrl = sanitizeHttpUrl(data.thumbnail_url);
      }
    } catch {
      // Soft failure — return whatever metadata we collected
    }
  }

  return { artworkUrl, previewUrl, durationMs };
}
