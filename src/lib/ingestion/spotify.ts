import {
  DEFAULT_FETCH_TIMEOUT_MS,
  PlaylistIngestionError,
  fetchWithTimeout,
  type Fetcher,
  type IngestionOptions,
  type ParsedSpotifyPlaylistUrl,
  type SpotifyCredentials,
} from '@/lib/ingestion/types';
import {
  sanitizeEmbedUrl,
  sanitizeHttpUrl,
  type Playlist,
  type Track,
} from '@/lib/types';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const SPOTIFY_API_ORIGIN = 'https://api.spotify.com';
const SPOTIFY_API_PREFIX = 'https://api.spotify.com/';
const MAX_SPOTIFY_API_PAGES = 200;

interface SpotifyImage {
  url?: unknown;
  width?: unknown;
  height?: unknown;
}

interface SpotifyApiArtist {
  name?: unknown;
}

interface SpotifyApiTrackObject {
  id?: unknown;
  name?: unknown;
  duration_ms?: unknown;
  preview_url?: unknown;
  external_urls?: { spotify?: unknown };
  album?: { images?: SpotifyImage[] };
  artists?: SpotifyApiArtist[];
  is_local?: unknown;
}

interface SpotifyApiTrackItem {
  track?: SpotifyApiTrackObject | null;
}

interface SpotifyApiTracksPage {
  items?: SpotifyApiTrackItem[];
  next?: unknown;
  total?: unknown;
}

interface SpotifyApiPlaylistMeta {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  owner?: { display_name?: unknown };
  images?: SpotifyImage[];
  external_urls?: { spotify?: unknown };
}

interface EmbedCoverSource {
  url?: unknown;
  width?: unknown;
  height?: unknown;
  maxWidth?: unknown;
  maxHeight?: unknown;
}

interface EmbedTrackItem {
  uri?: unknown;
  uid?: unknown;
  id?: unknown;
  title?: unknown;
  name?: unknown;
  subtitle?: unknown;
  artist?: unknown;
  duration?: unknown;
  audioPreview?: { url?: unknown } | null;
  previewUrl?: unknown;
  coverArt?: { sources?: EmbedCoverSource[] } | null;
  visualIdentity?: { image?: EmbedCoverSource[] } | null;
  isPlayable?: unknown;
}

function getCredentials(options?: IngestionOptions): SpotifyCredentials | null {
  const clientId = (
    options?.spotifyCredentials?.clientId ??
    process.env.SPOTIFY_CLIENT_ID ??
    ''
  ).trim();
  const clientSecret = (
    options?.spotifyCredentials?.clientSecret ??
    process.env.SPOTIFY_CLIENT_SECRET ??
    ''
  ).trim();

  if (clientId && clientSecret) {
    return { clientId, clientSecret };
  }
  return null;
}

function pickBestImageUrl(images: unknown): string | null {
  if (!Array.isArray(images) || images.length === 0) {
    return null;
  }

  let bestUrl: string | null = null;
  let bestScore = -1;

  for (const item of images) {
    if (!item || typeof item !== 'object') continue;
    const img = item as EmbedCoverSource;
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

function allocateUniqueTrackId(
  externalId: string | null,
  originalIndex: number,
  seenIds: Set<string>,
  fallbackPrefix: string,
): string {
  const base = externalId ? `spotify:${externalId}` : `spotify:${fallbackPrefix}-${originalIndex}`;
  let candidate = base;
  if (seenIds.has(candidate)) {
    candidate = `${base}#${originalIndex}`;
  }
  let counter = 1;
  while (seenIds.has(candidate)) {
    candidate = `${base}#${originalIndex}-${counter}`;
    counter++;
  }
  seenIds.add(candidate);
  return candidate;
}

/**
 * SSRF Guard: verifies that any Spotify pagination `next` URL strictly targets
 * `https://api.spotify.com/` before sending an `Authorization: Bearer` header.
 */
export function assertSpotifyApiUrl(nextUrl: unknown): string {
  if (typeof nextUrl !== 'string' || !nextUrl.startsWith(SPOTIFY_API_PREFIX)) {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify returned an invalid pagination URL.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(nextUrl);
  } catch {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify returned a malformed pagination URL.',
    );
  }

  if (parsed.origin !== SPOTIFY_API_ORIGIN) {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify pagination URL did not match https://api.spotify.com.',
    );
  }

  return parsed.toString();
}

function mapHttpFailure(status: number, context: string): PlaylistIngestionError {
  if (status === 404 || status === 403 || status === 410) {
    return new PlaylistIngestionError(
      'PRIVATE_OR_UNAVAILABLE',
      `This Spotify playlist is private, deleted, or unavailable (${context}).`,
    );
  }
  if (status === 429) {
    return new PlaylistIngestionError(
      'RATE_LIMITED',
      'Spotify is rate-limiting requests right now. Please wait a moment and try again.',
    );
  }
  if (status >= 500) {
    return new PlaylistIngestionError(
      'NETWORK_ERROR',
      `Spotify returned a temporary server error (${status}).`,
    );
  }
  return new PlaylistIngestionError(
    'NETWORK_ERROR',
    `Failed to load Spotify playlist (${status}).`,
  );
}

async function parseJsonResponse<T>(res: Response, context: string): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      `Failed to parse JSON response from Spotify (${context}).`,
    );
  }
}

function mapApiTracks(
  items: SpotifyApiTrackItem[],
  playlistArtworkUrl: string | null,
  seenIds: Set<string>,
  startIndex: number,
): Track[] {
  const tracks: Track[] = [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rawTrack = item.track;
    if (!rawTrack || typeof rawTrack !== 'object') continue;

    const title = typeof rawTrack.name === 'string' ? rawTrack.name.trim() : '';
    if (!title) continue;

    const artistsList = Array.isArray(rawTrack.artists)
      ? rawTrack.artists
          .map((a) => (a && typeof a.name === 'string' ? a.name.trim() : ''))
          .filter((name) => name.length > 0)
      : [];
    const artist = artistsList.length > 0 ? artistsList.join(', ') : 'Unknown Artist';

    const rawId =
      typeof rawTrack.id === 'string' && rawTrack.id.trim().length > 0
        ? rawTrack.id.trim()
        : null;

    const originalIndex = startIndex + tracks.length;
    const id = allocateUniqueTrackId(rawId, originalIndex, seenIds, 'local');

    const durationMs =
      typeof rawTrack.duration_ms === 'number' &&
      Number.isFinite(rawTrack.duration_ms) &&
      rawTrack.duration_ms >= 0
        ? Math.round(rawTrack.duration_ms)
        : null;

    const artworkUrl =
      pickBestImageUrl(rawTrack.album?.images) ?? playlistArtworkUrl;
    const previewUrl = sanitizeHttpUrl(rawTrack.preview_url);
    const embedUrl = rawId
      ? sanitizeEmbedUrl(`https://open.spotify.com/embed/track/${rawId}`)
      : null;
    const externalUrl = sanitizeHttpUrl(
      rawTrack.external_urls?.spotify ??
        (rawId ? `https://open.spotify.com/track/${rawId}` : null),
    );

    tracks.push({
      id,
      ...(rawId ? { externalId: rawId } : {}),
      source: 'spotify',
      title,
      artist,
      artworkUrl,
      previewUrl,
      embedUrl,
      externalUrl,
      durationMs,
      originalIndex,
    });
  }

  return tracks;
}

async function fetchPaginatedApiTracks(
  playlistId: string,
  accessToken: string,
  playlistArtworkUrl: string | null,
  fetcher: Fetcher,
  timeoutMs: number,
): Promise<{
  tracks: Track[];
  reportedTotal: number | null;
  status: number;
  reachedEnd: boolean;
}> {
  const seenIds = new Set<string>();
  const seenNextUrls = new Set<string>();
  const allTracks: Track[] = [];
  let reportedTotal: number | null = null;

  let nextUrl: string | null =
    `https://api.spotify.com/v1/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100&offset=0`;

  let pageCount = 0;
  while (nextUrl !== null && pageCount < MAX_SPOTIFY_API_PAGES) {
    const safeUrl = assertSpotifyApiUrl(nextUrl);
    if (seenNextUrls.has(safeUrl)) {
      return {
        tracks: allTracks,
        reportedTotal,
        status: 200,
        reachedEnd: false,
      };
    }
    seenNextUrls.add(safeUrl);
    pageCount++;

    const res = await fetchWithTimeout(
      fetcher,
      safeUrl,
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      timeoutMs,
    );

    if (!res.ok) {
      return {
        tracks: allTracks,
        reportedTotal,
        status: res.status,
        reachedEnd: false,
      };
    }

    const page = await parseJsonResponse<SpotifyApiTracksPage>(res, 'tracks page');
    if (typeof page.total === 'number' && Number.isFinite(page.total)) {
      reportedTotal = page.total;
    }

    const items = Array.isArray(page.items) ? page.items : [];
    const mapped = mapApiTracks(
      items,
      playlistArtworkUrl,
      seenIds,
      allTracks.length,
    );
    allTracks.push(...mapped);

    if (page.next === null || page.next === undefined) {
      nextUrl = null;
    } else {
      nextUrl = assertSpotifyApiUrl(page.next);
    }
  }

  return {
    tracks: allTracks,
    reportedTotal,
    status: 200,
    reachedEnd: nextUrl === null,
  };
}

async function fetchWithOfficialApi(
  parsedUrl: ParsedSpotifyPlaylistUrl,
  credentials: SpotifyCredentials,
  fetcher: Fetcher,
  timeoutMs: number,
): Promise<{ playlist: Playlist | null; fallbackToPublic: boolean }> {
  const basicAuth = Buffer.from(
    `${credentials.clientId}:${credentials.clientSecret}`,
    'utf8',
  ).toString('base64');

  const tokenRes = await fetchWithTimeout(
    fetcher,
    'https://accounts.spotify.com/api/token',
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials',
    },
    timeoutMs,
  );

  if (!tokenRes.ok) {
    if (tokenRes.status === 429) {
      throw mapHttpFailure(429, 'token');
    }
    if (tokenRes.status >= 500) {
      throw mapHttpFailure(tokenRes.status, 'token');
    }
    // Auth rejection on client credentials -> try Path B public scraping
    return { playlist: null, fallbackToPublic: true };
  }

  const tokenData = await parseJsonResponse<{ access_token?: unknown }>(
    tokenRes,
    'token',
  );
  const accessToken =
    typeof tokenData.access_token === 'string'
      ? tokenData.access_token.trim()
      : '';
  if (!accessToken) {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify token response did not include an access_token.',
    );
  }

  const metaUrl = `https://api.spotify.com/v1/playlists/${encodeURIComponent(parsedUrl.playlistId)}?fields=id,name,description,owner(display_name),images,external_urls`;
  const metaRes = await fetchWithTimeout(
    fetcher,
    metaUrl,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    timeoutMs,
  );

  if (metaRes.status === 404 || metaRes.status === 403) {
    return { playlist: null, fallbackToPublic: true };
  }
  if (!metaRes.ok) {
    throw mapHttpFailure(metaRes.status, 'playlist metadata');
  }

  const meta = await parseJsonResponse<SpotifyApiPlaylistMeta>(
    metaRes,
    'playlist metadata',
  );

  const playlistArtworkUrl = pickBestImageUrl(meta.images);
  const tracksResult = await fetchPaginatedApiTracks(
    parsedUrl.playlistId,
    accessToken,
    playlistArtworkUrl,
    fetcher,
    timeoutMs,
  );

  if (tracksResult.status === 404 || tracksResult.status === 403) {
    return { playlist: null, fallbackToPublic: true };
  }
  if (tracksResult.status !== 200) {
    throw mapHttpFailure(tracksResult.status, 'playlist tracks');
  }
  if (!tracksResult.reachedEnd) {
    throw new PlaylistIngestionError(
      'TRUNCATED_PLAYLIST',
      'Spotify playlist pagination stopped before reaching the end of the playlist.',
    );
  }

  if (tracksResult.tracks.length === 0) {
    throw new PlaylistIngestionError(
      'EMPTY_PLAYLIST',
      'This Spotify playlist has no tracks.',
    );
  }

  const title =
    typeof meta.name === 'string' && meta.name.trim()
      ? meta.name.trim()
      : 'Spotify Playlist';
  const description =
    typeof meta.description === 'string' && meta.description.trim()
      ? meta.description.trim()
      : undefined;
  const ownerName =
    typeof meta.owner?.display_name === 'string' &&
    meta.owner.display_name.trim()
      ? meta.owner.display_name.trim()
      : undefined;
  const sourceUrl =
    sanitizeHttpUrl(meta.external_urls?.spotify) ?? parsedUrl.canonicalUrl;

  return {
    playlist: {
      id: `spotify:${parsedUrl.playlistId}`,
      source: 'spotify',
      title,
      ...(description ? { description } : {}),
      ...(ownerName ? { ownerName } : {}),
      artworkUrl: playlistArtworkUrl,
      sourceUrl,
      tracks: tracksResult.tracks,
    },
    fallbackToPublic: false,
  };
}

function extractNextDataJson(html: string): Record<string, unknown> {
  const match =
    /<script\b[^>]*\bid\s*=\s*["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html,
    );
  if (!match || !match[1]) {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Could not find Spotify playlist metadata (__NEXT_DATA__) in page response.',
    );
  }

  try {
    const parsed = JSON.parse(match[1].trim());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('__NEXT_DATA__ is not an object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify returned malformed __NEXT_DATA__ JSON.',
    );
  }
}

function extractTrackIdFromUri(uri: unknown): string | null {
  if (typeof uri !== 'string') return null;
  const match = /^spotify:track:([A-Za-z0-9]+)$/.exec(uri.trim());
  return match ? match[1] : null;
}

function extractTotalTracksFromHtml(html: string): number | null {
  const songCountMatch =
    /<meta\b[^>]*name=["']music:song_count["'][^>]*content=["'](\d+)["']/i.exec(
      html,
    ) ??
    /<meta\b[^>]*content=["'](\d+)["'][^>]*name=["']music:song_count["']/i.exec(
      html,
    );
  if (songCountMatch) {
    const parsed = Number(songCountMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }

  const totalCountMatch = /"totalCount"\s*:\s*(\d+)/.exec(html);
  if (totalCountMatch) {
    const parsed = Number(totalCountMatch[1]);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }

  return null;
}

function parseEmbedEntity(nextData: Record<string, unknown>): {
  entity: Record<string, unknown>;
  rawTrackList: EmbedTrackItem[];
  knownTotalTracks: number | null;
} {
  const props = nextData.props as Record<string, unknown> | undefined;
  const pageProps = props?.pageProps as Record<string, unknown> | undefined;
  const state = pageProps?.state as Record<string, unknown> | undefined;
  const data = state?.data as Record<string, unknown> | undefined;
  const entity =
    (data?.entity as Record<string, unknown> | undefined) ??
    (pageProps?.entity as Record<string, unknown> | undefined);

  if (!entity || typeof entity !== 'object') {
    const status = pageProps?.status;
    if (status === 404 || status === 403) {
      throw new PlaylistIngestionError(
        'PRIVATE_OR_UNAVAILABLE',
        'This Spotify playlist is private or unavailable.',
      );
    }
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify embed payload did not include a playlist entity.',
    );
  }

  const rawTrackList = Array.isArray(entity.trackList)
    ? (entity.trackList as EmbedTrackItem[])
    : null;

  if (!rawTrackList) {
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'Spotify embed payload did not include a trackList.',
    );
  }

  const candidateTotals = [
    entity.totalTracks,
    entity.trackCount,
    (entity.tracks as Record<string, unknown> | undefined)?.totalCount,
  ];
  let knownTotalTracks: number | null = null;
  for (const val of candidateTotals) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
      knownTotalTracks = val;
      break;
    }
  }

  return { entity, rawTrackList, knownTotalTracks };
}

function mapEmbedTracks(
  rawTrackList: EmbedTrackItem[],
  playlistArtworkUrl: string | null,
): Track[] {
  const seenIds = new Set<string>();
  const tracks: Track[] = [];

  for (const entry of rawTrackList) {
    if (!entry || typeof entry !== 'object') continue;
    const rawTitle =
      typeof entry.title === 'string'
        ? entry.title
        : typeof entry.name === 'string'
          ? entry.name
          : '';
    const title = rawTitle.trim();
    if (!title) continue;

    const rawArtist =
      typeof entry.subtitle === 'string'
        ? entry.subtitle
        : typeof entry.artist === 'string'
          ? entry.artist
          : '';
    const artist = rawArtist.trim() || 'Unknown Artist';

    const trackId =
      extractTrackIdFromUri(entry.uri) ??
      (typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null);

    const originalIndex = tracks.length;
    const id = allocateUniqueTrackId(trackId, originalIndex, seenIds, 'embed');

    const durationMs =
      typeof entry.duration === 'number' &&
      Number.isFinite(entry.duration) &&
      entry.duration >= 0
        ? Math.round(entry.duration)
        : null;

    const artworkUrl =
      pickBestImageUrl(entry.visualIdentity?.image) ??
      pickBestImageUrl(entry.coverArt?.sources) ??
      playlistArtworkUrl;
    const previewUrl = sanitizeHttpUrl(
      entry.audioPreview?.url ?? entry.previewUrl,
    );
    const embedUrl = trackId
      ? sanitizeEmbedUrl(`https://open.spotify.com/embed/track/${trackId}`)
      : null;
    const externalUrl = trackId
      ? sanitizeHttpUrl(`https://open.spotify.com/track/${trackId}`)
      : null;

    tracks.push({
      id,
      ...(trackId ? { externalId: trackId } : {}),
      source: 'spotify',
      title,
      artist,
      artworkUrl,
      previewUrl,
      embedUrl,
      externalUrl,
      durationMs,
      originalIndex,
    });
  }

  return tracks;
}

function mergeEmbedAndApiTracks(
  apiTracks: Track[],
  embedTracks: Track[],
): Track[] {
  const embedByExternalId = new Map<string, Track>();
  for (const t of embedTracks) {
    if (t.externalId && !embedByExternalId.has(t.externalId)) {
      embedByExternalId.set(t.externalId, t);
    }
  }

  return apiTracks.map((apiTrack, index) => {
    const embedMatch = apiTrack.externalId
      ? embedByExternalId.get(apiTrack.externalId)
      : undefined;
    return {
      ...apiTrack,
      artworkUrl: apiTrack.artworkUrl ?? embedMatch?.artworkUrl ?? null,
      previewUrl: apiTrack.previewUrl ?? embedMatch?.previewUrl ?? null,
      originalIndex: index,
    };
  });
}

async function fetchWithPublicEmbed(
  parsedUrl: ParsedSpotifyPlaylistUrl,
  fetcher: Fetcher,
  timeoutMs: number,
): Promise<Playlist> {
  const embedPageUrl = `https://open.spotify.com/embed/playlist/${encodeURIComponent(parsedUrl.playlistId)}`;
  const embedRes = await fetchWithTimeout(
    fetcher,
    embedPageUrl,
    {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
    },
    timeoutMs,
  );

  if (!embedRes.ok) {
    throw mapHttpFailure(embedRes.status, 'embed page');
  }

  const embedHtml = await embedRes.text();
  const nextData = extractNextDataJson(embedHtml);
  const { entity, rawTrackList, knownTotalTracks } = parseEmbedEntity(nextData);

  const playlistArtworkUrl = pickBestImageUrl(
    (entity.visualIdentity as { image?: unknown } | undefined)?.image ??
      (entity.coverArt as { sources?: unknown } | undefined)?.sources ??
      entity.images,
  );

  const title =
    typeof entity.name === 'string' && entity.name.trim()
      ? entity.name.trim()
      : typeof entity.title === 'string' && entity.title.trim()
        ? entity.title.trim()
        : 'Spotify Playlist';

  const ownerName =
    typeof entity.subtitle === 'string' && entity.subtitle.trim()
      ? entity.subtitle.trim()
      : undefined;

  const description =
    typeof entity.description === 'string' && entity.description.trim()
      ? entity.description.trim()
      : undefined;

  const embedTracks = mapEmbedTracks(rawTrackList, playlistArtworkUrl);

  let totalTracks = knownTotalTracks;
  if (totalTracks === null && rawTrackList.length < 100 && rawTrackList.length > 0) {
    // Best-effort check of the public playlist page to detect truncation even below 100 tracks.
    try {
      const pageRes = await fetchWithTimeout(
        fetcher,
        `https://open.spotify.com/playlist/${encodeURIComponent(parsedUrl.playlistId)}`,
        {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'text/html,application/xhtml+xml',
          },
        },
        timeoutMs,
      );
      if (pageRes.ok) {
        const pageHtml = await pageRes.text();
        totalTracks = extractTotalTracksFromHtml(pageHtml);
      }
    } catch {
      // Ignore network/mock misses when embed already returned < 100 tracks.
    }
  }

  const maybeTruncated =
    rawTrackList.length >= 100 ||
    (totalTracks !== null && totalTracks > embedTracks.length);

  if (maybeTruncated) {
    let anonymousToken = '';
    try {
      const tokenRes = await fetchWithTimeout(
        fetcher,
        'https://open.spotify.com/get_access_token?reason=transport&productType=web_player',
        {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'application/json',
          },
        },
        timeoutMs,
      );
      if (tokenRes.status === 429) {
        throw mapHttpFailure(429, 'web player token');
      }
      if (tokenRes.ok) {
        const tokenJson = (await tokenRes.json()) as { accessToken?: unknown };
        if (typeof tokenJson.accessToken === 'string') {
          anonymousToken = tokenJson.accessToken.trim();
        }
      }
    } catch (err) {
      if (err instanceof PlaylistIngestionError && err.code === 'RATE_LIMITED') {
        throw err;
      }
    }

    if (!anonymousToken) {
      throw new PlaylistIngestionError(
        'TRUNCATED_PLAYLIST',
        `This Spotify playlist appears to have ${totalTracks ?? '100+'} tracks, which exceeds the public embed preview limit (100). Configure SPOTIFY_CLIENT_ID/SPOTIFY_CLIENT_SECRET or import the full track list via CSV/JSON.`,
      );
    }

    const apiResult = await fetchPaginatedApiTracks(
      parsedUrl.playlistId,
      anonymousToken,
      playlistArtworkUrl,
      fetcher,
      timeoutMs,
    );

    if (apiResult.status === 429) {
      throw mapHttpFailure(429, 'anonymous pagination');
    }

    if (apiResult.status !== 200 || apiResult.tracks.length === 0) {
      throw new PlaylistIngestionError(
        'TRUNCATED_PLAYLIST',
        `Unable to paginate past Spotify's 100-track public embed limit (${apiResult.status}). Configure SPOTIFY_CLIENT_ID/SPOTIFY_CLIENT_SECRET or import via CSV/JSON.`,
      );
    }

    if (!apiResult.reachedEnd) {
      throw new PlaylistIngestionError(
        'TRUNCATED_PLAYLIST',
        'Spotify pagination stopped before reaching the end of the playlist. Configure SPOTIFY_CLIENT_ID/SPOTIFY_CLIENT_SECRET or import via CSV/JSON.',
      );
    }

    const mergedTracks = mergeEmbedAndApiTracks(apiResult.tracks, embedTracks);
    return {
      id: `spotify:${parsedUrl.playlistId}`,
      source: 'spotify',
      title,
      ...(description ? { description } : {}),
      ...(ownerName ? { ownerName } : {}),
      artworkUrl: playlistArtworkUrl,
      sourceUrl: parsedUrl.canonicalUrl,
      tracks: mergedTracks,
    };
  }

  if (embedTracks.length === 0) {
    throw new PlaylistIngestionError(
      'EMPTY_PLAYLIST',
      'This Spotify playlist has no tracks.',
    );
  }

  return {
    id: `spotify:${parsedUrl.playlistId}`,
    source: 'spotify',
    title,
    ...(description ? { description } : {}),
    ...(ownerName ? { ownerName } : {}),
    artworkUrl: playlistArtworkUrl,
    sourceUrl: parsedUrl.canonicalUrl,
    tracks: embedTracks,
  };
}

/**
 * Ingests a Spotify playlist via Official API (Path A when credentials are configured)
 * with automatic fallback to zero-key public embed + web-player pagination (Path B).
 */
export async function ingestSpotifyPlaylist(
  parsedUrl: ParsedSpotifyPlaylistUrl,
  options?: IngestionOptions,
): Promise<Playlist> {
  const fetcher = options?.fetcher ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const credentials = getCredentials(options);

  if (credentials) {
    const apiResult = await fetchWithOfficialApi(
      parsedUrl,
      credentials,
      fetcher,
      timeoutMs,
    );
    if (apiResult.playlist) {
      return apiResult.playlist;
    }
    if (!apiResult.fallbackToPublic) {
      throw new PlaylistIngestionError(
        'PRIVATE_OR_UNAVAILABLE',
        'This Spotify playlist is private or unavailable.',
      );
    }
  }

  return fetchWithPublicEmbed(parsedUrl, fetcher, timeoutMs);
}
