import {
  sanitizeHttpUrl,
  type Playlist,
  type PlaylistSource,
  type Track,
} from '@/lib/types';

export const MAX_SHARE_PAYLOAD_LENGTH = 8_000;

export interface SharedTrackEntry {
  t: string;
  a: string;
  u?: string;
  img?: string;
  /** Compact 22-char Spotify track ID (expands to https://open.spotify.com/track/<id>). */
  s?: string;
  /** Compact 11-char YouTube video ID (expands to https://www.youtube.com/watch?v=<id>). */
  y?: string;
}

const COMPACT_SPOTIFY_TRACK_URL_RE =
  /^https?:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})(?:[/?#]|$)/i;
const COMPACT_YOUTUBE_URL_RE =
  /^https?:\/\/(?:(?:www|m|music)\.)?(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[&#?]|$)/i;
const COMPACT_SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;
const COMPACT_YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export interface SharedRankingPayload {
  v: 1;
  title: string;
  source: PlaylistSource;
  sourceUrl: string;
  tracks: SharedTrackEntry[];
}

export interface EncodeShareResult {
  payload: string;
  urlTooLong: boolean;
}

function normalizeInlineText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function escapeMarkdownText(value: string): string {
  return normalizeInlineText(value).replace(/([\\`*_{}[\]()#+\-!<>|])/g, '\\$1');
}

function escapeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29');
}

const CSV_FORMULA_PREFIX_RE = /^[\t\r\n ]*[=+\-@]/;

function escapeCsvField(value: string | number): string {
  let str = String(value);
  if (typeof value === 'string' && CSV_FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeBase64Url(encoded: string): Uint8Array | null {
  if (!encoded || !/^[A-Za-z0-9\-_]+$/.test(encoded)) {
    return null;
  }
  const mod = encoded.length % 4;
  if (mod === 1) {
    return null;
  }
  const padded =
    encoded.replace(/-/g, '+').replace(/_/g, '/') +
    (mod === 2 ? '==' : mod === 3 ? '=' : '');

  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function isValidPlaylistSource(value: unknown): value is PlaylistSource {
  return value === 'spotify' || value === 'youtube' || value === 'manual';
}

/**
 * Exports the final ranked track list as formatted Markdown.
 */
export function exportAsMarkdown(
  playlist: Playlist,
  rankedTracks: Track[],
): string {
  const lines: string[] = [
    `# ${normalizeInlineText(playlist.title)} — Ranked Top List`,
    '',
    `- Source: ${playlist.source}`,
    `- Total tracks: ${rankedTracks.length}`,
  ];

  const safeSourceUrl = sanitizeHttpUrl(playlist.sourceUrl);
  if (safeSourceUrl) {
    lines.push(`- Playlist URL: ${safeSourceUrl}`);
  }

  lines.push('', '## Rankings', '');

  rankedTracks.forEach((track, index) => {
    const rank = index + 1;
    const title = escapeMarkdownText(track.title);
    const artist = escapeMarkdownText(track.artist);
    const safeUrl = sanitizeHttpUrl(track.externalUrl);
    const suffix = safeUrl ? ` ([Link](${escapeMarkdownUrl(safeUrl)}))` : '';
    lines.push(`${rank}. **${title}** — ${artist}${suffix}`);
  });

  return lines.join('\n');
}

/**
 * Exports the final ranked track list as RFC-4180 compliant CSV.
 */
export function exportAsCsv(rankedTracks: Track[]): string {
  const header = 'rank,title,artist,source,original_position,external_url';
  const rows = rankedTracks.map((track, index) =>
    [
      escapeCsvField(index + 1),
      escapeCsvField(track.title),
      escapeCsvField(track.artist),
      escapeCsvField(track.source),
      escapeCsvField(track.originalIndex + 1),
      escapeCsvField(sanitizeHttpUrl(track.externalUrl) ?? ''),
    ].join(','),
  );

  return [header, ...rows].join('\r\n');
}

/**
 * Exports the playlist metadata and final ranked track list as formatted JSON.
 */
export function exportAsJson(
  playlist: Playlist,
  rankedTracks: Track[],
): string {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    playlist: {
      id: playlist.id,
      title: playlist.title,
      source: playlist.source,
      sourceUrl: sanitizeHttpUrl(playlist.sourceUrl) ?? '',
      ownerName: playlist.ownerName ?? null,
      artworkUrl: sanitizeHttpUrl(playlist.artworkUrl),
    },
    rankedTracks: rankedTracks.map((track, index) => ({
      rank: index + 1,
      id: track.id,
      externalId: track.externalId ?? null,
      title: track.title,
      artist: track.artist,
      source: track.source,
      originalIndex: track.originalIndex,
      durationMs: track.durationMs,
      artworkUrl: sanitizeHttpUrl(track.artworkUrl),
      externalUrl: sanitizeHttpUrl(track.externalUrl),
    })),
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Builds a shareable challenge URL (`?playlist=<encoded>`) so others can rank the same playlist.
 */
export function buildChallengeUrl(
  baseUrl: string,
  playlistSourceUrl: string,
): string {
  try {
    const url = new URL(baseUrl);
    url.hash = '';
    url.searchParams.set('playlist', playlistSourceUrl);
    return url.toString();
  } catch {
    const baseWithoutHash = baseUrl.split('#')[0] ?? '';
    const separator = baseWithoutHash.includes('?') ? '&' : '?';
    return `${baseWithoutHash}${separator}playlist=${encodeURIComponent(playlistSourceUrl)}`;
  }
}

/**
 * Encodes a ranked playlist into a UTF-8 safe base64url payload for `#share=<payload>`.
 * Enforces an 8,000-character budget, stripping optional `img` and `u` fields when needed.
 */
export function encodeSharePayload(
  playlist: Playlist,
  rankedTracks: Track[],
): EncodeShareResult {
  const encoder = new TextEncoder();
  const safeSourceUrl = sanitizeHttpUrl(playlist.sourceUrl) ?? '';

  const fullPayload: SharedRankingPayload = {
    v: 1,
    title: playlist.title,
    source: playlist.source,
    sourceUrl: safeSourceUrl,
    tracks: rankedTracks.map((track) => {
      const entry: SharedTrackEntry = {
        t: track.title,
        a: track.artist,
      };
      const safeExternal = sanitizeHttpUrl(track.externalUrl);
      if (safeExternal) {
        entry.u = safeExternal;
      }
      const safeArtwork = sanitizeHttpUrl(track.artworkUrl);
      if (safeArtwork) {
        entry.img = safeArtwork;
      }
      return entry;
    }),
  };

  const fullEncoded = encodeBase64Url(
    encoder.encode(JSON.stringify(fullPayload)),
  );
  if (fullEncoded.length <= MAX_SHARE_PAYLOAD_LENGTH) {
    return { payload: fullEncoded, urlTooLong: false };
  }

  // Tier 2: compact Spotify/YouTube IDs (`s` / `y`) instead of full URLs and drop
  // long `img` URLs so playlists up to ~80-100 tracks keep links and restore artwork.
  const compactLinksPayload: SharedRankingPayload = {
    v: 1,
    title: playlist.title,
    source: playlist.source,
    sourceUrl: safeSourceUrl,
    tracks: rankedTracks.map((track) => {
      const entry: SharedTrackEntry = {
        t: track.title,
        a: track.artist,
      };
      const safeExternal = sanitizeHttpUrl(track.externalUrl);
      const spMatch = safeExternal
        ? COMPACT_SPOTIFY_TRACK_URL_RE.exec(safeExternal)
        : null;
      const ytMatch = safeExternal
        ? COMPACT_YOUTUBE_URL_RE.exec(safeExternal)
        : null;

      if (spMatch) {
        entry.s = spMatch[1];
      } else if (
        track.source === 'spotify' &&
        track.externalId &&
        COMPACT_SPOTIFY_ID_RE.test(track.externalId.trim())
      ) {
        entry.s = track.externalId.trim();
      } else if (ytMatch) {
        entry.y = ytMatch[1];
      } else if (
        track.source === 'youtube' &&
        track.externalId &&
        COMPACT_YOUTUBE_ID_RE.test(track.externalId.trim())
      ) {
        entry.y = track.externalId.trim();
      } else if (safeExternal) {
        entry.u = safeExternal;
      }
      return entry;
    }),
  };

  const compactLinksEncoded = encodeBase64Url(
    encoder.encode(JSON.stringify(compactLinksPayload)),
  );
  if (compactLinksEncoded.length <= MAX_SHARE_PAYLOAD_LENGTH) {
    return { payload: compactLinksEncoded, urlTooLong: false };
  }

  // Tier 2.5: if still over budget, keep compact IDs on as many top tracks as fit
  // (so at least the top podium and leading tracks still restore artwork).
  const minimalTracks: SharedTrackEntry[] = rankedTracks.map((track) => ({
    t: track.title,
    a: track.artist,
  }));
  const minimalPayload: SharedRankingPayload = {
    v: 1,
    title: playlist.title,
    source: playlist.source,
    sourceUrl: safeSourceUrl,
    tracks: minimalTracks,
  };

  const minimalEncoded = encodeBase64Url(
    encoder.encode(JSON.stringify(minimalPayload)),
  );
  if (minimalEncoded.length > MAX_SHARE_PAYLOAD_LENGTH) {
    return { payload: '', urlTooLong: true };
  }

  // Binary search how many leading tracks can retain compact `s`/`y` IDs within budget.
  const hasAnyCompactId = compactLinksPayload.tracks.some((t) => t.s || t.y);
  if (hasAnyCompactId) {
    let lo = 0;
    let hi = rankedTracks.length;
    let bestEncoded = minimalEncoded;

    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const hybridTracks = minimalTracks.map((base, idx) => {
        if (idx >= mid) return base;
        const compact = compactLinksPayload.tracks[idx];
        if (compact.s) return { ...base, s: compact.s };
        if (compact.y) return { ...base, y: compact.y };
        return base;
      });
      const candidate = encodeBase64Url(
        encoder.encode(
          JSON.stringify({ ...minimalPayload, tracks: hybridTracks }),
        ),
      );
      if (candidate.length <= MAX_SHARE_PAYLOAD_LENGTH) {
        bestEncoded = candidate;
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    return { payload: bestEncoded, urlTooLong: false };
  }

  return { payload: minimalEncoded, urlTooLong: false };
}

/**
 * Decodes a `#share=<payload>` hash (or raw payload string) back into a sanitized SharedRankingPayload.
 * Returns `null` for invalid, corrupted, or unsupported payloads.
 */
export function decodeSharePayload(hash: string): SharedRankingPayload | null {
  if (typeof hash !== 'string') return null;
  let token = hash.trim();
  if (!token) return null;

  if (token.startsWith('#')) {
    token = token.slice(1);
  }
  if (token.startsWith('share=')) {
    token = token.slice('share='.length);
  } else if (token.includes('=')) {
    return null;
  }

  if (!token) return null;

  const bytes = decodeBase64Url(token);
  if (!bytes) return null;

  let parsed: unknown;
  try {
    const jsonText = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  if (
    record.v !== 1 ||
    typeof record.title !== 'string' ||
    !isValidPlaylistSource(record.source) ||
    typeof record.sourceUrl !== 'string' ||
    !Array.isArray(record.tracks) ||
    record.tracks.length === 0
  ) {
    return null;
  }

  const sanitizedTracks: SharedTrackEntry[] = [];
  for (const item of record.tracks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return null;
    }
    const rawEntry = item as Record<string, unknown>;
    if (typeof rawEntry.t !== 'string' || typeof rawEntry.a !== 'string') {
      return null;
    }
    const cleanEntry: SharedTrackEntry = {
      t: rawEntry.t,
      a: rawEntry.a,
    };
    const safeUrl = sanitizeHttpUrl(rawEntry.u);
    if (safeUrl) {
      cleanEntry.u = safeUrl;
    } else if (
      typeof rawEntry.s === 'string' &&
      COMPACT_SPOTIFY_ID_RE.test(rawEntry.s.trim())
    ) {
      cleanEntry.u = `https://open.spotify.com/track/${rawEntry.s.trim()}`;
    } else if (
      typeof rawEntry.y === 'string' &&
      COMPACT_YOUTUBE_ID_RE.test(rawEntry.y.trim())
    ) {
      cleanEntry.u = `https://www.youtube.com/watch?v=${rawEntry.y.trim()}`;
    }
    const safeImg = sanitizeHttpUrl(rawEntry.img);
    if (safeImg) {
      cleanEntry.img = safeImg;
    }
    sanitizedTracks.push(cleanEntry);
  }

  return {
    v: 1,
    title: record.title,
    source: record.source,
    sourceUrl: sanitizeHttpUrl(record.sourceUrl) ?? '',
    tracks: sanitizedTracks,
  };
}
