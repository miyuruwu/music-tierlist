export type PlaylistSource = 'spotify' | 'youtube' | 'manual';

export interface Track {
  /** Unique per playlist item (e.g., `spotify:<trackId>` or `spotify:<trackId>#<index>` if duplicated in playlist). */
  id: string;
  /** Platform track/video ID when available (used for embeds). */
  externalId?: string;
  source: PlaylistSource;
  title: string;
  artist: string;
  artworkUrl: string | null;
  /** Direct audio stream URL (e.g., Spotify 30s mp3 preview) when available. */
  previewUrl: string | null;
  /** Iframe-safe embed URL (Spotify track embed or YouTube video embed) when available. */
  embedUrl: string | null;
  externalUrl: string | null;
  durationMs: number | null;
  /** 0-based position in the original ingested playlist. */
  originalIndex: number;
}

export interface Playlist {
  id: string;
  source: PlaylistSource;
  title: string;
  description?: string;
  ownerName?: string;
  artworkUrl: string | null;
  sourceUrl: string;
  tracks: Track[];
}

export type PlaylistErrorCode =
  | 'INVALID_URL'
  | 'UNSUPPORTED_URL'
  | 'EMPTY_PLAYLIST'
  | 'PRIVATE_OR_UNAVAILABLE'
  | 'TRUNCATED_PLAYLIST'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'PARSE_ERROR';

export interface PlaylistError {
  code: PlaylistErrorCode;
  message: string;
  details?: string;
}

export type PlaylistApiResponse =
  | { ok: true; playlist: Playlist }
  | { ok: false; error: PlaylistError };

export const EMBED_URL_PREFIXES = [
  'https://open.spotify.com/embed/',
  'https://www.youtube.com/embed/',
] as const;

/**
 * Validates that a URL string uses only `https:` or `http:` schemes.
 * Returns normalized URL string or `null` for invalid or unsafe schemes (`javascript:`, `data:`, etc.).
 */
export function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Validates that an embed URL strictly resolves to an allowlisted HTTPS embed prefix
 * (`https://open.spotify.com/embed/` or `https://www.youtube.com/embed/`).
 */
export function sanitizeEmbedUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    const normalized = parsed.toString();
    const isAllowed = EMBED_URL_PREFIXES.some((prefix) =>
      normalized.startsWith(prefix),
    );
    return isAllowed ? normalized : null;
  } catch {
    return null;
  }
}
