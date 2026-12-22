import {
  PlaylistIngestionError,
  type ParsedPlaylistUrl,
} from '@/lib/ingestion/types';

export const SPOTIFY_PLAYLIST_ID_REGEX = /^[A-Za-z0-9]{1,64}$/;
export const YOUTUBE_LIST_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

const YOUTUBE_ALLOWED_HOSTS = new Set([
  'music.youtube.com',
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
]);

const SPOTIFY_ALLOWED_HOSTS = new Set(['open.spotify.com']);

const SPOTIFY_UNSUPPORTED_SEGMENTS = new Set([
  'track',
  'album',
  'artist',
  'user',
  'episode',
  'show',
]);

const YOUTUBE_UNSUPPORTED_PATHS = new Set([
  'shorts',
  'channel',
  'user',
  'c',
  'live',
]);

function parseSpotifyUri(trimmed: string): ParsedPlaylistUrl {
  const parts = trimmed.split(':');
  if (parts.length < 3 || parts[0].toLowerCase() !== 'spotify') {
    throw new PlaylistIngestionError(
      'INVALID_URL',
      'Invalid Spotify URI. Expected format: spotify:playlist:<id>.',
    );
  }

  const entityType = parts[1].toLowerCase();
  const id = parts[2];

  if (entityType === 'playlist') {
    if (parts.length !== 3 || !SPOTIFY_PLAYLIST_ID_REGEX.test(id)) {
      throw new PlaylistIngestionError(
        'INVALID_URL',
        'Invalid Spotify playlist ID.',
      );
    }
    return {
      source: 'spotify',
      playlistId: id,
      canonicalUrl: `https://open.spotify.com/playlist/${id}`,
      originalUrl: trimmed,
    };
  }

  if (SPOTIFY_UNSUPPORTED_SEGMENTS.has(entityType)) {
    throw new PlaylistIngestionError(
      'UNSUPPORTED_URL',
      `Only Spotify playlists are supported (received a Spotify ${entityType} URI).`,
    );
  }

  throw new PlaylistIngestionError(
    'INVALID_URL',
    'Invalid Spotify URI. Expected a Spotify playlist URI.',
  );
}

function parseSpotifyHttpUrl(url: URL, originalUrl: string): ParsedPlaylistUrl {
  const segments = url.pathname
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // Strip optional /intl-<lang>/ prefix
  let offset = 0;
  if (segments.length > 0 && /^intl-[a-z]{2,8}(?:-[a-z]{2,8})?$/i.test(segments[0])) {
    offset = 1;
  }

  const resource = segments[offset]?.toLowerCase();
  const id = segments[offset + 1];

  if (resource === 'playlist') {
    if (!id || !SPOTIFY_PLAYLIST_ID_REGEX.test(id)) {
      throw new PlaylistIngestionError(
        'INVALID_URL',
        'Invalid Spotify playlist ID in URL.',
      );
    }
    return {
      source: 'spotify',
      playlistId: id,
      canonicalUrl: `https://open.spotify.com/playlist/${id}`,
      originalUrl,
    };
  }

  if (resource && SPOTIFY_UNSUPPORTED_SEGMENTS.has(resource)) {
    throw new PlaylistIngestionError(
      'UNSUPPORTED_URL',
      `Only Spotify playlists are supported (received a Spotify ${resource} URL).`,
    );
  }

  throw new PlaylistIngestionError(
    'INVALID_URL',
    'URL does not point to a valid Spotify playlist.',
  );
}

function parseYouTubeHttpUrl(url: URL, originalUrl: string): ParsedPlaylistUrl {
  const hostname = url.hostname.toLowerCase();
  const isMusic = hostname === 'music.youtube.com';
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const firstSegment = pathname.slice(1).split('/')[0]?.toLowerCase() ?? '';
  const listParam = url.searchParams.get('list');

  if (pathname === '/playlist') {
    if (!listParam || !YOUTUBE_LIST_ID_REGEX.test(listParam)) {
      throw new PlaylistIngestionError(
        'INVALID_URL',
        'YouTube playlist URL is missing a valid "list" parameter.',
      );
    }
    const baseHost = isMusic ? 'https://music.youtube.com' : 'https://www.youtube.com';
    return {
      source: 'youtube',
      listId: listParam,
      isMusic,
      canonicalUrl: `${baseHost}/playlist?list=${listParam}`,
      originalUrl,
    };
  }

  if (pathname === '/watch') {
    if (listParam === null || listParam.trim() === '') {
      throw new PlaylistIngestionError(
        'UNSUPPORTED_URL',
        'Single YouTube video URLs without a playlist ("list=") parameter are not supported.',
      );
    }
    if (!YOUTUBE_LIST_ID_REGEX.test(listParam)) {
      throw new PlaylistIngestionError(
        'INVALID_URL',
        'Invalid YouTube playlist "list" parameter.',
      );
    }
    const baseHost = isMusic ? 'https://music.youtube.com' : 'https://www.youtube.com';
    return {
      source: 'youtube',
      listId: listParam,
      isMusic,
      canonicalUrl: `${baseHost}/playlist?list=${listParam}`,
      originalUrl,
    };
  }

  if (YOUTUBE_UNSUPPORTED_PATHS.has(firstSegment) || firstSegment.startsWith('@')) {
    throw new PlaylistIngestionError(
      'UNSUPPORTED_URL',
      'Only YouTube and YouTube Music playlist URLs are supported.',
    );
  }

  throw new PlaylistIngestionError(
    'INVALID_URL',
    'URL does not point to a valid YouTube or YouTube Music playlist.',
  );
}

/**
 * Validates and parses a Spotify or YouTube / YouTube Music playlist URL (or Spotify URI)
 * using strict hostname allowlists and ID regexes to prevent SSRF before any outbound fetch.
 */
export function parsePlaylistUrl(rawUrl: string): ParsedPlaylistUrl {
  if (typeof rawUrl !== 'string') {
    throw new PlaylistIngestionError(
      'INVALID_URL',
      'Please provide a playlist URL.',
    );
  }

  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new PlaylistIngestionError(
      'INVALID_URL',
      'Please enter a Spotify or YouTube Music playlist URL.',
    );
  }

  if (/^spotify:/i.test(trimmed)) {
    return parseSpotifyUri(trimmed);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new PlaylistIngestionError(
      'INVALID_URL',
      'Malformed playlist URL. Please paste a full https:// URL.',
    );
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new PlaylistIngestionError(
      'INVALID_URL',
      'Unsupported URL scheme. Only https://, http://, or spotify: URIs are allowed.',
    );
  }

  const hostname = parsed.hostname.toLowerCase();

  if (SPOTIFY_ALLOWED_HOSTS.has(hostname)) {
    return parseSpotifyHttpUrl(parsed, trimmed);
  }

  if (YOUTUBE_ALLOWED_HOSTS.has(hostname)) {
    return parseYouTubeHttpUrl(parsed, trimmed);
  }

  throw new PlaylistIngestionError(
    'INVALID_URL',
    'Unsupported host. Please enter a Spotify (open.spotify.com) or YouTube / YouTube Music playlist URL.',
  );
}
