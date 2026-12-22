import {
  sanitizeEmbedUrl,
  sanitizeHttpUrl,
  type Playlist,
  type PlaylistApiResponse,
  type PlaylistError,
  type PlaylistSource,
  type Track,
} from '@/lib/types';

export type ManualImportFormat = 'auto' | 'text' | 'csv' | 'json';

export interface ManualImportOptions {
  title?: string;
  format?: ManualImportFormat;
  playlistIndex?: number;
}

export type PlaylistCollectionResponse =
  | { ok: true; playlists: Playlist[] }
  | { ok: false; error: PlaylistError };

const SPOTIFY_URI_RE = /^spotify:(track|episode):([A-Za-z0-9]{10,40})$/;

function isValidPlaylistSource(value: unknown): value is PlaylistSource {
  return value === 'spotify' || value === 'youtube' || value === 'manual';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function makeUniqueTrackId(
  preferredId: string | null | undefined,
  index: number,
  seenIds: Set<string>,
): string {
  const base =
    typeof preferredId === 'string' && preferredId.trim().length > 0
      ? preferredId.trim()
      : `manual:${index}`;

  let candidate = base;
  if (seenIds.has(candidate)) {
    candidate = `${base}#${index}`;
  }
  let suffix = 1;
  while (seenIds.has(candidate)) {
    candidate = `${base}#${index}-${suffix}`;
    suffix++;
  }
  seenIds.add(candidate);
  return candidate;
}

function parseSpotifyUri(uri: unknown): {
  kind: 'track' | 'episode';
  id: string;
  preferredId: string;
  externalUrl: string;
  embedUrl: string;
} | null {
  if (typeof uri !== 'string') return null;
  const match = SPOTIFY_URI_RE.exec(uri.trim());
  if (!match) return null;
  const kind = match[1] as 'track' | 'episode';
  const id = match[2];
  return {
    kind,
    id,
    preferredId: kind === 'track' ? `spotify:${id}` : `spotify:episode:${id}`,
    externalUrl: `https://open.spotify.com/${kind}/${id}`,
    embedUrl: `https://open.spotify.com/embed/${kind}/${id}`,
  };
}

function safeDecodeUriComponent(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, ' '));
  } catch {
    return raw;
  }
}

function parseSpotifyLocalUri(
  uri: unknown,
): { title: string; artist: string; durationMs: number | null } | null {
  if (typeof uri !== 'string') return null;
  const trimmed = uri.trim();
  if (!trimmed.startsWith('spotify:local:')) return null;
  const parts = trimmed.split(':');
  if (parts.length < 5) return null;
  const artist = safeDecodeUriComponent(parts[2] ?? '').trim();
  const title = safeDecodeUriComponent(parts[4] ?? '').trim();
  if (!title) return null;
  const durationSec = parts[5] ? Number(parts[5]) : NaN;
  const durationMs =
    Number.isFinite(durationSec) && durationSec >= 0
      ? Math.round(durationSec * 1000)
      : null;
  return {
    title,
    artist: artist || 'Unknown Artist',
    durationMs,
  };
}

function extractArtistString(raw: Record<string, unknown>): string {
  if (typeof raw.artist === 'string' && raw.artist.trim()) {
    return raw.artist.trim();
  }
  if (typeof raw.artistName === 'string' && raw.artistName.trim()) {
    return raw.artistName.trim();
  }
  if (typeof raw.a === 'string' && raw.a.trim()) {
    return raw.a.trim();
  }
  if (typeof raw.showName === 'string' && raw.showName.trim()) {
    return raw.showName.trim();
  }
  if (typeof raw.artists === 'string' && raw.artists.trim()) {
    return raw.artists.trim();
  }
  if (Array.isArray(raw.artists)) {
    const names = raw.artists
      .map((entry) => {
        if (typeof entry === 'string') return entry.trim();
        if (isPlainObject(entry) && typeof entry.name === 'string') {
          return entry.name.trim();
        }
        return '';
      })
      .filter((name) => name.length > 0);
    if (names.length > 0) {
      return names.join(', ');
    }
  }
  return 'Unknown Artist';
}

function extractArtworkFromRaw(raw: Record<string, unknown>): string | null {
  const direct = sanitizeHttpUrl(raw.artworkUrl ?? raw.img);
  if (direct) return direct;
  if (isPlainObject(raw.album) && Array.isArray(raw.album.images)) {
    for (const img of raw.album.images) {
      if (isPlainObject(img)) {
        const url = sanitizeHttpUrl(img.url);
        if (url) return url;
      }
    }
  }
  return null;
}

function buildPlaylist(
  tracks: Track[],
  title: string,
  meta?: {
    id?: string;
    description?: string;
    ownerName?: string;
    artworkUrl?: string | null;
    sourceUrl?: string;
  },
): Playlist {
  return {
    id: meta?.id?.trim() || 'manual:playlist',
    source: 'manual',
    title: title.trim() || 'Manual Playlist',
    ...(meta?.description ? { description: meta.description } : {}),
    ...(meta?.ownerName ? { ownerName: meta.ownerName } : {}),
    artworkUrl: sanitizeHttpUrl(meta?.artworkUrl) ?? null,
    sourceUrl: sanitizeHttpUrl(meta?.sourceUrl) ?? '',
    tracks,
  };
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, escaped quotes (`""`),
 * and CRLF/LF line endings.
 */
function parseCsvRows(input: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          currentField += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') {
        i++;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

function normalizeHeaderName(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

const KNOWN_TITLE_HEADERS = new Set(['title', 'track', 'trackname', 'song', 'name']);
const KNOWN_ARTIST_HEADERS = new Set(['artist', 'artists', 'artistname']);
const KNOWN_ALL_HEADERS = new Set([
  ...KNOWN_TITLE_HEADERS,
  ...KNOWN_ARTIST_HEADERS,
  'rank',
  'source',
  'originalposition',
  'originalindex',
  'externalurl',
  'url',
  'link',
  'artworkurl',
  'artwork',
  'image',
  'cover',
  'previewurl',
  'preview',
  'embedurl',
  'embed',
  'durationms',
  'duration',
  'id',
  'album',
  'albumname',
  'uri',
  'trackuri',
]);

function looksLikeCsv(trimmed: string): boolean {
  const rows = parseCsvRows(trimmed);
  if (rows.length === 0) return false;

  const firstRowNormalized = rows[0].map(normalizeHeaderName);
  const hasKnownHeader =
    rows[0].length >= 2 &&
    firstRowNormalized.some((h) => KNOWN_TITLE_HEADERS.has(h) || KNOWN_ARTIST_HEADERS.has(h)) &&
    firstRowNormalized.every((h) => h === '' || KNOWN_ALL_HEADERS.has(h));
  if (hasKnownHeader) {
    return true;
  }

  if (rows.length >= 2 && rows[0].length >= 2) {
    const colCount = rows[0].length;
    const allSameWidth = rows.every((r) => r.length === colCount);
    const hasDashSeparator = rows.some((r) => /\s+[-–—]\s+/.test(r.join(',')));
    if (allSameWidth && !hasDashSeparator) {
      return true;
    }
  }

  return false;
}

function parseJsonTrackItems(
  rawTracks: unknown[],
): { ok: true; tracks: Track[] } | { ok: false; error: PlaylistError } {
  const seenIds = new Set<string>();
  const tracks: Track[] = [];

  for (const item of rawTracks) {
    if (!isPlainObject(item)) {
      return {
        ok: false,
        error: {
          code: 'PARSE_ERROR',
          message: 'Each JSON track entry must be an object.',
        },
      };
    }

    // Unwrap Spotify Account Data / Spotify Web API item wrappers:
    // { track: { trackName, artistName, trackUri }, episode: {...}, localTrack: {...} }
    let raw: Record<string, unknown> = item;
    if (isPlainObject(item.track)) {
      raw = item.track;
    } else if (isPlainObject(item.episode)) {
      raw = item.episode;
    } else if (isPlainObject(item.localTrack)) {
      const local = parseSpotifyLocalUri(item.localTrack.uri);
      if (local) {
        const index = tracks.length;
        tracks.push({
          id: makeUniqueTrackId(null, index, seenIds),
          source: 'manual',
          title: local.title,
          artist: local.artist,
          artworkUrl: null,
          previewUrl: null,
          embedUrl: null,
          externalUrl: null,
          durationMs: local.durationMs,
          originalIndex: index,
        });
      }
      continue;
    } else if (
      item.track === null &&
      (item.episode === null || item.episode === undefined) &&
      (item.localTrack === null || item.localTrack === undefined)
    ) {
      // Skip tombstones / unavailable items in Spotify playlist exports
      continue;
    }

    const rawTitle =
      typeof raw.title === 'string'
        ? raw.title
        : typeof raw.trackName === 'string'
          ? raw.trackName
          : typeof raw.track === 'string'
            ? raw.track
            : typeof raw.episodeName === 'string'
              ? raw.episodeName
              : typeof raw.t === 'string'
                ? raw.t
                : typeof raw.name === 'string'
                  ? raw.name
                  : '';
    const title = rawTitle.trim();
    if (!title) {
      continue;
    }

    const artist = extractArtistString(raw);

    const spotifyUriInfo =
      parseSpotifyUri(raw.trackUri) ??
      parseSpotifyUri(raw.episodeUri) ??
      parseSpotifyUri(raw.uri);

    const index = tracks.length;
    const preferredId =
      typeof raw.id === 'string' && raw.id.trim().length > 0
        ? raw.id.trim()
        : spotifyUriInfo?.preferredId ?? null;
    const id = makeUniqueTrackId(preferredId, index, seenIds);

    const externalId =
      typeof raw.externalId === 'string' && raw.externalId.trim().length > 0
        ? raw.externalId.trim()
        : spotifyUriInfo?.id;

    const rawDuration =
      typeof raw.durationMs === 'number'
        ? raw.durationMs
        : typeof raw.duration_ms === 'number'
          ? raw.duration_ms
          : null;
    const durationMs =
      rawDuration !== null && Number.isFinite(rawDuration) && rawDuration >= 0
        ? Math.round(rawDuration)
        : null;

    const source: PlaylistSource = isValidPlaylistSource(raw.source)
      ? raw.source
      : spotifyUriInfo
        ? 'spotify'
        : 'manual';

    const rawExternalUrl =
      raw.externalUrl ??
      raw.u ??
      (isPlainObject(raw.external_urls) ? raw.external_urls.spotify : undefined) ??
      spotifyUriInfo?.externalUrl;

    const rawEmbedUrl = raw.embedUrl ?? spotifyUriInfo?.embedUrl;
    const rawPreviewUrl = raw.previewUrl ?? raw.preview_url;

    tracks.push({
      id,
      ...(externalId ? { externalId } : {}),
      source,
      title,
      artist,
      artworkUrl: extractArtworkFromRaw(raw),
      previewUrl: sanitizeHttpUrl(rawPreviewUrl),
      embedUrl: sanitizeEmbedUrl(rawEmbedUrl),
      externalUrl: sanitizeHttpUrl(rawExternalUrl),
      durationMs,
      originalIndex: index,
    });
  }

  return { ok: true, tracks };
}

function parseSpotifyExportPlaylistsArray(
  rawPlaylists: unknown[],
  titleOverride?: string,
): PlaylistCollectionResponse {
  const playlists: Playlist[] = [];

  for (let i = 0; i < rawPlaylists.length; i++) {
    const entry = rawPlaylists[i];
    if (!isPlainObject(entry)) {
      continue;
    }

    const rawItems = Array.isArray(entry.items)
      ? entry.items
      : Array.isArray(entry.tracks)
        ? entry.tracks
        : null;
    if (!rawItems || rawItems.length === 0) {
      continue;
    }

    const parsedTracks = parseJsonTrackItems(rawItems);
    if (!parsedTracks.ok) {
      return parsedTracks;
    }
    if (parsedTracks.tracks.length === 0) {
      continue;
    }

    const entryName =
      typeof entry.name === 'string' && entry.name.trim().length > 0
        ? entry.name.trim()
        : typeof entry.title === 'string' && entry.title.trim().length > 0
          ? entry.title.trim()
          : `Spotify Playlist ${playlists.length + 1}`;

    const description =
      typeof entry.description === 'string' && entry.description.trim().length > 0
        ? entry.description.trim()
        : undefined;

    playlists.push(
      buildPlaylist(parsedTracks.tracks, entryName, {
        id: `manual:spotify-export:${i}`,
        description,
      }),
    );
  }

  if (playlists.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'No playlists with valid tracks were found in the Spotify export JSON.',
      },
    };
  }

  if (playlists.length === 1 && titleOverride?.trim()) {
    playlists[0] = { ...playlists[0], title: titleOverride.trim() };
  }

  return { ok: true, playlists };
}

function looksLikeSpotifyLibraryObject(
  obj: Record<string, unknown>,
  rawTracks: unknown[],
): boolean {
  if ('albums' in obj || 'shows' in obj || 'bannedTracks' in obj) {
    return true;
  }
  const first = rawTracks[0];
  return (
    isPlainObject(first) &&
    typeof first.track === 'string' &&
    typeof first.uri === 'string' &&
    first.uri.startsWith('spotify:')
  );
}

function parseJsonImportAll(
  trimmed: string,
  titleOverride?: string,
): PlaylistCollectionResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      ok: false,
      error: {
        code: 'PARSE_ERROR',
        message: 'Invalid JSON input. Please check the JSON syntax and try again.',
      },
    };
  }

  let rawTracks: unknown;
  let metaTitle = titleOverride;
  let metaId: string | undefined;
  let metaDescription: string | undefined;
  let metaOwnerName: string | undefined;
  let metaArtworkUrl: string | null = null;
  let metaSourceUrl: string | undefined;

  if (Array.isArray(parsed)) {
    rawTracks = parsed;
  } else if (isPlainObject(parsed)) {
    const obj = parsed;

    // Spotify Account Data export: Playlist1.json -> { playlists: [...] }
    if (Array.isArray(obj.playlists)) {
      return parseSpotifyExportPlaylistsArray(obj.playlists, titleOverride);
    }

    // Single Spotify export playlist object: { name: "...", items: [...] }
    if (Array.isArray(obj.items)) {
      rawTracks = obj.items;
      if (!metaTitle && typeof obj.name === 'string') metaTitle = obj.name;
      if (!metaTitle && typeof obj.title === 'string') metaTitle = obj.title;
      if (typeof obj.id === 'string') metaId = obj.id;
      if (typeof obj.description === 'string') metaDescription = obj.description;
    } else if (Array.isArray(obj.tracks)) {
      rawTracks = obj.tracks;
      if (!metaTitle && typeof obj.title === 'string') metaTitle = obj.title;
      if (!metaTitle && typeof obj.name === 'string') metaTitle = obj.name;
      if (!metaTitle && looksLikeSpotifyLibraryObject(obj, obj.tracks)) {
        metaTitle = 'Spotify Liked Songs';
        metaId = 'manual:spotify-library';
      }
      if (typeof obj.id === 'string') metaId = obj.id;
      if (typeof obj.description === 'string') metaDescription = obj.description;
      if (typeof obj.ownerName === 'string') metaOwnerName = obj.ownerName;
      if (typeof obj.artworkUrl === 'string') metaArtworkUrl = obj.artworkUrl;
      if (typeof obj.sourceUrl === 'string') metaSourceUrl = obj.sourceUrl;
    } else if (Array.isArray(obj.rankedTracks)) {
      rawTracks = obj.rankedTracks;
      const playlistObj = isPlainObject(obj.playlist) ? obj.playlist : null;
      if (!metaTitle && playlistObj && typeof playlistObj.title === 'string') {
        metaTitle = playlistObj.title;
      }
      if (playlistObj && typeof playlistObj.id === 'string') metaId = playlistObj.id;
      if (playlistObj && typeof playlistObj.ownerName === 'string') {
        metaOwnerName = playlistObj.ownerName;
      }
      if (playlistObj && typeof playlistObj.artworkUrl === 'string') {
        metaArtworkUrl = playlistObj.artworkUrl;
      }
      if (playlistObj && typeof playlistObj.sourceUrl === 'string') {
        metaSourceUrl = playlistObj.sourceUrl;
      }
    } else {
      return {
        ok: false,
        error: {
          code: 'PARSE_ERROR',
          message:
            'JSON input must be a track array, contain a "tracks" array, or be a Spotify Account Data export (Playlist1.json / YourLibrary.json).',
        },
      };
    }
  } else {
    return {
      ok: false,
      error: {
        code: 'PARSE_ERROR',
        message: 'JSON input must be an object or array of tracks.',
      },
    };
  }

  if (!Array.isArray(rawTracks) || rawTracks.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'No tracks found in the imported JSON.',
      },
    };
  }

  const parsedTracks = parseJsonTrackItems(rawTracks);
  if (!parsedTracks.ok) {
    return parsedTracks;
  }

  if (parsedTracks.tracks.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'No valid tracks with titles were found in the JSON input.',
      },
    };
  }

  return {
    ok: true,
    playlists: [
      buildPlaylist(parsedTracks.tracks, metaTitle ?? 'Imported JSON Playlist', {
        id: metaId,
        description: metaDescription,
        ownerName: metaOwnerName,
        artworkUrl: metaArtworkUrl,
        sourceUrl: metaSourceUrl,
      }),
    ],
  };
}

function parseCsvImport(
  trimmed: string,
  titleOverride?: string,
): PlaylistApiResponse {
  const rows = parseCsvRows(trimmed);
  if (rows.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'CSV input contains no rows.',
      },
    };
  }

  const firstNormalized = rows[0].map(normalizeHeaderName);
  const hasHeader =
    firstNormalized.some((h) => KNOWN_TITLE_HEADERS.has(h) || KNOWN_ARTIST_HEADERS.has(h)) &&
    firstNormalized.every((h) => h === '' || KNOWN_ALL_HEADERS.has(h));

  let titleCol = 0;
  let artistCol = 1;
  let externalUrlCol = -1;
  let artworkUrlCol = -1;
  let previewUrlCol = -1;
  let embedUrlCol = -1;
  let sourceCol = -1;
  let durationCol = -1;
  let idCol = -1;
  let uriCol = -1;

  let dataRows = rows;
  if (hasHeader) {
    dataRows = rows.slice(1);
    titleCol = firstNormalized.findIndex((h) => KNOWN_TITLE_HEADERS.has(h));
    artistCol = firstNormalized.findIndex((h) => KNOWN_ARTIST_HEADERS.has(h));
    externalUrlCol = firstNormalized.findIndex((h) =>
      ['externalurl', 'url', 'link'].includes(h),
    );
    artworkUrlCol = firstNormalized.findIndex((h) =>
      ['artworkurl', 'artwork', 'image', 'cover'].includes(h),
    );
    previewUrlCol = firstNormalized.findIndex((h) =>
      ['previewurl', 'preview'].includes(h),
    );
    embedUrlCol = firstNormalized.findIndex((h) =>
      ['embedurl', 'embed'].includes(h),
    );
    sourceCol = firstNormalized.findIndex((h) => h === 'source');
    durationCol = firstNormalized.findIndex((h) =>
      ['durationms', 'duration'].includes(h),
    );
    idCol = firstNormalized.findIndex((h) => h === 'id');
    uriCol = firstNormalized.findIndex((h) => ['uri', 'trackuri'].includes(h));
  }

  if (titleCol === -1) {
    return {
      ok: false,
      error: {
        code: 'PARSE_ERROR',
        message: 'CSV header must include a "title" column.',
      },
    };
  }

  const seenIds = new Set<string>();
  const tracks: Track[] = [];

  for (const row of dataRows) {
    const title = (row[titleCol] ?? '').trim();
    if (!title) continue;

    const artist =
      artistCol >= 0 ? (row[artistCol] ?? '').trim() || 'Unknown Artist' : 'Unknown Artist';

    const spotifyUriInfo = uriCol >= 0 ? parseSpotifyUri(row[uriCol]) : null;
    const index = tracks.length;
    const rawId = idCol >= 0 ? row[idCol] : spotifyUriInfo?.preferredId ?? null;
    const id = makeUniqueTrackId(rawId, index, seenIds);

    const rawSource = sourceCol >= 0 ? row[sourceCol]?.trim() : undefined;
    const source = isValidPlaylistSource(rawSource)
      ? rawSource
      : spotifyUriInfo
        ? 'spotify'
        : 'manual';

    let durationMs: number | null = null;
    if (durationCol >= 0) {
      const parsedDur = Number(row[durationCol]);
      if (Number.isFinite(parsedDur) && parsedDur >= 0) {
        durationMs = Math.round(parsedDur);
      }
    }

    tracks.push({
      id,
      ...(spotifyUriInfo ? { externalId: spotifyUriInfo.id } : {}),
      source,
      title,
      artist,
      artworkUrl: artworkUrlCol >= 0 ? sanitizeHttpUrl(row[artworkUrlCol]) : null,
      previewUrl: previewUrlCol >= 0 ? sanitizeHttpUrl(row[previewUrlCol]) : null,
      embedUrl:
        embedUrlCol >= 0
          ? sanitizeEmbedUrl(row[embedUrlCol])
          : sanitizeEmbedUrl(spotifyUriInfo?.embedUrl),
      externalUrl:
        externalUrlCol >= 0
          ? sanitizeHttpUrl(row[externalUrlCol])
          : sanitizeHttpUrl(spotifyUriInfo?.externalUrl),
      durationMs,
      originalIndex: index,
    });
  }

  if (tracks.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'No valid tracks found in the CSV input.',
      },
    };
  }

  return {
    ok: true,
    playlist: buildPlaylist(tracks, titleOverride ?? 'Imported CSV Playlist'),
  };
}

function parsePlainTextImport(
  trimmed: string,
  titleOverride?: string,
): PlaylistApiResponse {
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'Please paste at least one track.',
      },
    };
  }

  const seenIds = new Set<string>();
  const tracks: Track[] = [];

  for (const line of lines) {
    const match = /\s+[-–—]\s+/.exec(line);
    let title: string;
    let artist: string;

    if (match && match.index > 0) {
      const left = line.slice(0, match.index).trim();
      const right = line.slice(match.index + match[0].length).trim();
      if (left && right) {
        artist = left;
        title = right;
      } else {
        title = line;
        artist = 'Unknown Artist';
      }
    } else {
      title = line;
      artist = 'Unknown Artist';
    }

    const index = tracks.length;
    tracks.push({
      id: makeUniqueTrackId(null, index, seenIds),
      source: 'manual',
      title,
      artist,
      artworkUrl: null,
      previewUrl: null,
      embedUrl: null,
      externalUrl: null,
      durationMs: null,
      originalIndex: index,
    });
  }

  return {
    ok: true,
    playlist: buildPlaylist(tracks, titleOverride ?? 'Custom Track List'),
  };
}

/**
 * Parses pasted plain text (`Artist - Title` or `Title` lines), CSV, or JSON
 * (including multi-playlist Spotify Account Data exports like `Playlist1.json` and
 * `YourLibrary.json`) into one or more canonical `Playlist` objects.
 */
export function parseManualPlaylists(
  rawInput: string,
  options?: ManualImportOptions,
): PlaylistCollectionResponse {
  if (typeof rawInput !== 'string' || rawInput.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message: 'Input is empty. Paste track lines, CSV, or JSON to import.',
      },
    };
  }

  const trimmed = rawInput.trim();
  const format = options?.format ?? 'auto';
  const title = options?.title;

  if (format === 'json') {
    return parseJsonImportAll(trimmed, title);
  }
  if (format === 'csv') {
    const res = parseCsvImport(trimmed, title);
    return res.ok ? { ok: true, playlists: [res.playlist] } : res;
  }
  if (format === 'text') {
    const res = parsePlainTextImport(trimmed, title);
    return res.ok ? { ok: true, playlists: [res.playlist] } : res;
  }

  // Auto-detect
  if (trimmed.startsWith('{')) {
    return parseJsonImportAll(trimmed, title);
  }
  if (trimmed.startsWith('[')) {
    const jsonAttempt = parseJsonImportAll(trimmed, title);
    // If valid JSON or structurally resembles a JSON array (`[{`, `["`), return JSON result;
    // otherwise fall through so plain-text track lines like `[OP1] Artist - Title` import cleanly.
    if (jsonAttempt.ok || /^\[\s*[\{"'\d\[]/.test(trimmed)) {
      return jsonAttempt;
    }
  }
  if (looksLikeCsv(trimmed)) {
    const res = parseCsvImport(trimmed, title);
    return res.ok ? { ok: true, playlists: [res.playlist] } : res;
  }
  const res = parsePlainTextImport(trimmed, title);
  return res.ok ? { ok: true, playlists: [res.playlist] } : res;
}

/**
 * Parses pasted plain text (`Artist - Title` or `Title` lines), CSV, or JSON
 * into a single canonical `Playlist` (`source: 'manual'`), rejecting empty or malformed inputs cleanly.
 */
export function parseManualPlaylist(
  rawInput: string,
  options?: ManualImportOptions,
): PlaylistApiResponse {
  const result = parseManualPlaylists(rawInput, options);
  if (!result.ok) {
    return result;
  }
  const idx =
    typeof options?.playlistIndex === 'number' &&
    options.playlistIndex >= 0 &&
    options.playlistIndex < result.playlists.length
      ? options.playlistIndex
      : 0;
  return { ok: true, playlist: result.playlists[idx] };
}
