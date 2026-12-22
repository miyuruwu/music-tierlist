import {
  sanitizeEmbedUrl,
  sanitizeHttpUrl,
  type Playlist,
  type PlaylistApiResponse,
  type PlaylistSource,
  type Track,
} from '@/lib/types';

export type ManualImportFormat = 'auto' | 'text' | 'csv' | 'json';

export interface ManualImportOptions {
  title?: string;
  format?: ManualImportFormat;
}

function isValidPlaylistSource(value: unknown): value is PlaylistSource {
  return value === 'spotify' || value === 'youtube' || value === 'manual';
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

function parseJsonImport(
  trimmed: string,
  titleOverride?: string,
): PlaylistApiResponse {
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
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;

    if (Array.isArray(obj.tracks)) {
      rawTracks = obj.tracks;
      if (!metaTitle && typeof obj.title === 'string') metaTitle = obj.title;
      if (typeof obj.id === 'string') metaId = obj.id;
      if (typeof obj.description === 'string') metaDescription = obj.description;
      if (typeof obj.ownerName === 'string') metaOwnerName = obj.ownerName;
      if (typeof obj.artworkUrl === 'string') metaArtworkUrl = obj.artworkUrl;
      if (typeof obj.sourceUrl === 'string') metaSourceUrl = obj.sourceUrl;
    } else if (Array.isArray(obj.rankedTracks)) {
      rawTracks = obj.rankedTracks;
      const playlistObj =
        obj.playlist && typeof obj.playlist === 'object' && !Array.isArray(obj.playlist)
          ? (obj.playlist as Record<string, unknown>)
          : null;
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
          message: 'JSON input must be a track array or contain a "tracks" array.',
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

  const seenIds = new Set<string>();
  const tracks: Track[] = [];

  for (const item of rawTracks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return {
        ok: false,
        error: {
          code: 'PARSE_ERROR',
          message: 'Each JSON track entry must be an object.',
        },
      };
    }

    const raw = item as Record<string, unknown>;
    const rawTitle =
      typeof raw.title === 'string'
        ? raw.title
        : typeof raw.t === 'string'
          ? raw.t
          : typeof raw.name === 'string'
            ? raw.name
            : '';
    const title = rawTitle.trim();
    if (!title) {
      continue;
    }

    const rawArtist =
      typeof raw.artist === 'string'
        ? raw.artist
        : typeof raw.a === 'string'
          ? raw.a
          : '';
    const artist = rawArtist.trim() || 'Unknown Artist';

    const index = tracks.length;
    const id = makeUniqueTrackId(
      typeof raw.id === 'string' ? raw.id : null,
      index,
      seenIds,
    );

    const externalId =
      typeof raw.externalId === 'string' && raw.externalId.trim().length > 0
        ? raw.externalId.trim()
        : undefined;

    const durationMs =
      typeof raw.durationMs === 'number' &&
      Number.isFinite(raw.durationMs) &&
      raw.durationMs >= 0
        ? Math.round(raw.durationMs)
        : null;

    const source = isValidPlaylistSource(raw.source) ? raw.source : 'manual';

    tracks.push({
      id,
      ...(externalId ? { externalId } : {}),
      source,
      title,
      artist,
      artworkUrl: sanitizeHttpUrl(raw.artworkUrl ?? raw.img),
      previewUrl: sanitizeHttpUrl(raw.previewUrl),
      embedUrl: sanitizeEmbedUrl(raw.embedUrl),
      externalUrl: sanitizeHttpUrl(raw.externalUrl ?? raw.u),
      durationMs,
      originalIndex: index,
    });
  }

  if (tracks.length === 0) {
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
    playlist: buildPlaylist(tracks, metaTitle ?? 'Imported JSON Playlist', {
      id: metaId,
      description: metaDescription,
      ownerName: metaOwnerName,
      artworkUrl: metaArtworkUrl,
      sourceUrl: metaSourceUrl,
    }),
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

    const index = tracks.length;
    const rawId = idCol >= 0 ? row[idCol] : null;
    const id = makeUniqueTrackId(rawId, index, seenIds);

    const rawSource = sourceCol >= 0 ? row[sourceCol]?.trim() : undefined;
    const source = isValidPlaylistSource(rawSource) ? rawSource : 'manual';

    let durationMs: number | null = null;
    if (durationCol >= 0) {
      const parsedDur = Number(row[durationCol]);
      if (Number.isFinite(parsedDur) && parsedDur >= 0) {
        durationMs = Math.round(parsedDur);
      }
    }

    tracks.push({
      id,
      source,
      title,
      artist,
      artworkUrl: artworkUrlCol >= 0 ? sanitizeHttpUrl(row[artworkUrlCol]) : null,
      previewUrl: previewUrlCol >= 0 ? sanitizeHttpUrl(row[previewUrlCol]) : null,
      embedUrl: embedUrlCol >= 0 ? sanitizeEmbedUrl(row[embedUrlCol]) : null,
      externalUrl: externalUrlCol >= 0 ? sanitizeHttpUrl(row[externalUrlCol]) : null,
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
 * into a canonical `Playlist` (`source: 'manual'`), rejecting empty or malformed inputs cleanly.
 */
export function parseManualPlaylist(
  rawInput: string,
  options?: ManualImportOptions,
): PlaylistApiResponse {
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
    return parseJsonImport(trimmed, title);
  }
  if (format === 'csv') {
    return parseCsvImport(trimmed, title);
  }
  if (format === 'text') {
    return parsePlainTextImport(trimmed, title);
  }

  // Auto-detect
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonImport(trimmed, title);
  }
  if (looksLikeCsv(trimmed)) {
    return parseCsvImport(trimmed, title);
  }
  return parsePlainTextImport(trimmed, title);
}
