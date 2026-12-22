import type { Track } from '@/lib/types';

export interface TrackMetaPatch {
  artworkUrl: string | null;
  previewUrl: string | null;
  durationMs: number | null;
}

export interface SpotifyLookupTarget {
  cacheKey: string;
  spotifyId: string;
  kind: 'track' | 'episode';
}

const SPOTIFY_BASE62_ID_RE = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_EXTERNAL_URL_RE =
  /^https?:\/\/open\.spotify\.com\/(track|episode)\/([A-Za-z0-9]{22})(?:[/?#]|$)/i;
const MAX_CLIENT_CACHE_ENTRIES = 1_500;

const clientMetaCache = new Map<string, TrackMetaPatch>();
const inFlightMeta = new Map<string, Promise<TrackMetaPatch | null>>();

export function clearClientTrackMetaCache(): void {
  clientMetaCache.clear();
  inFlightMeta.clear();
}

export function getCachedTrackMeta(cacheKey: string): TrackMetaPatch | null {
  return clientMetaCache.get(cacheKey) ?? null;
}

export function getSpotifyLookupTarget(
  track: Track | undefined,
  requirePreview: boolean,
): SpotifyLookupTarget | null {
  if (!track) return null;
  if (requirePreview) {
    if (track.source !== 'spotify') return null;
    if (track.artworkUrl && track.previewUrl) return null;
  } else if (track.artworkUrl) {
    return null;
  }

  const externalId = track.externalId?.trim() ?? '';
  if (SPOTIFY_BASE62_ID_RE.test(externalId)) {
    const kind: 'track' | 'episode' =
      track.embedUrl?.includes('/embed/episode/') ||
      track.id.startsWith('spotify:episode:')
        ? 'episode'
        : 'track';
    return { cacheKey: `${kind}:${externalId}`, spotifyId: externalId, kind };
  }

  if (track.externalUrl) {
    const match = SPOTIFY_EXTERNAL_URL_RE.exec(track.externalUrl.trim());
    if (match) {
      const kind = match[1].toLowerCase() as 'track' | 'episode';
      const spotifyId = match[2];
      return { cacheKey: `${kind}:${spotifyId}`, spotifyId, kind };
    }
  }

  return null;
}

export function fetchTrackMetaCached(
  target: SpotifyLookupTarget,
): Promise<TrackMetaPatch | null> {
  const cached = clientMetaCache.get(target.cacheKey);
  if (cached) {
    return Promise.resolve(cached);
  }

  const existing = inFlightMeta.get(target.cacheKey);
  if (existing) {
    return existing;
  }

  const req = fetch(
    `/api/track-meta?spotifyId=${encodeURIComponent(target.spotifyId)}&kind=${target.kind}`,
  )
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as {
        ok?: boolean;
        meta?: TrackMetaPatch;
      };
      if (!body.ok || !body.meta) return null;
      if (clientMetaCache.size >= MAX_CLIENT_CACHE_ENTRIES) {
        const oldestKey = clientMetaCache.keys().next().value;
        if (oldestKey !== undefined) {
          clientMetaCache.delete(oldestKey);
        }
      }
      clientMetaCache.set(target.cacheKey, body.meta);
      return body.meta;
    })
    .catch(() => null)
    .finally(() => {
      inFlightMeta.delete(target.cacheKey);
    });

  inFlightMeta.set(target.cacheKey, req);
  return req;
}
