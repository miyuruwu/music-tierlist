import { NextResponse } from 'next/server';
import {
  fetchSpotifyTrackMeta,
  SPOTIFY_TRACK_ID_RE,
  type SpotifyEmbedKind,
  type SpotifyTrackMeta,
} from '@/lib/ingestion/spotifyTrackMeta';
import {
  getClientIp,
  SlidingWindowRateLimiter,
} from '@/lib/server/rateLimit';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_ENTRIES = 2_000;
const TRACK_META_CACHE_CONTROL =
  'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800';

export const maxDuration = 15;

interface CacheEntry {
  meta: SpotifyTrackMeta;
  expiresAt: number;
}

const metaCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<SpotifyTrackMeta>>();
const trackMetaRateLimiter = new SlidingWindowRateLimiter('track-meta', 180, 60_000);

function getCachedMeta(key: string): SpotifyTrackMeta | null {
  const entry = metaCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    metaCache.delete(key);
    return null;
  }
  return entry.meta;
}

function setCachedMeta(key: string, meta: SpotifyTrackMeta) {
  if (metaCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = metaCache.keys().next().value;
    if (oldestKey !== undefined) {
      metaCache.delete(oldestKey);
    }
  }
  metaCache.set(key, {
    meta,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

export async function GET(request: Request) {
  const rate = await trackMetaRateLimiter.check(getClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many metadata requests. Please wait a moment.',
        },
      },
      {
        status: 429,
        headers: {
          'Cache-Control': 'no-store',
          'Retry-After': String(rate.retryAfterSec),
        },
      },
    );
  }

  const { searchParams } = new URL(request.url);
  const spotifyId = (searchParams.get('spotifyId') ?? '').trim();
  const rawKind = (searchParams.get('kind') ?? 'track').trim();

  if (!SPOTIFY_TRACK_ID_RE.test(spotifyId)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'A valid Spotify track or episode ID is required.',
        },
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const kind: SpotifyEmbedKind = rawKind === 'episode' ? 'episode' : 'track';
  const cacheKey = `${kind}:${spotifyId}`;
  const cached = getCachedMeta(cacheKey);
  if (cached) {
    return NextResponse.json(
      { ok: true, meta: cached },
      {
        status: 200,
        headers: { 'Cache-Control': TRACK_META_CACHE_CONTROL },
      },
    );
  }

  let promise = inFlightRequests.get(cacheKey);
  if (!promise) {
    promise = fetchSpotifyTrackMeta(spotifyId, { kind }).finally(() => {
      inFlightRequests.delete(cacheKey);
    });
    inFlightRequests.set(cacheKey, promise);
  }

  const meta = await promise;
  const hasUsefulMeta = Boolean(
    meta.artworkUrl || meta.previewUrl || meta.durationMs !== null,
  );

  if (hasUsefulMeta) {
    setCachedMeta(cacheKey, meta);
  }

  return NextResponse.json(
    { ok: true, meta },
    {
      status: 200,
      headers: {
        'Cache-Control': hasUsefulMeta ? TRACK_META_CACHE_CONTROL : 'no-store',
      },
    },
  );
}
