import {
  DEFAULT_FETCH_TIMEOUT_MS,
  PlaylistIngestionError,
  fetchWithTimeout,
  type Fetcher,
  type IngestionOptions,
  type ParsedYouTubePlaylistUrl,
} from '@/lib/ingestion/types';
import {
  sanitizeEmbedUrl,
  sanitizeHttpUrl,
  type Playlist,
  type Track,
} from '@/lib/types';

const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MAX_CONTINUATION_PAGES = 50;

interface YouTubeTextRun {
  text?: unknown;
}

interface YouTubeTextField {
  simpleText?: unknown;
  runs?: YouTubeTextRun[];
}

interface YouTubeThumbnail {
  url?: unknown;
  width?: unknown;
  height?: unknown;
}

interface YouTubePlaylistVideoRenderer {
  videoId?: unknown;
  title?: YouTubeTextField;
  shortBylineText?: YouTubeTextField;
  longBylineText?: YouTubeTextField;
  thumbnail?: { thumbnails?: YouTubeThumbnail[] };
  lengthSeconds?: unknown;
  lengthText?: YouTubeTextField;
  isPlayable?: unknown;
}

interface YouTubeContinuationItemRenderer {
  continuationEndpoint?: {
    continuationCommand?: {
      token?: unknown;
    };
  };
}

interface YouTubeContentItem {
  playlistVideoRenderer?: YouTubePlaylistVideoRenderer;
  continuationItemRenderer?: YouTubeContinuationItemRenderer;
}

function extractText(field: unknown): string {
  if (!field || typeof field !== 'object') return '';
  const obj = field as YouTubeTextField;
  if (typeof obj.simpleText === 'string') {
    return obj.simpleText.trim();
  }
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (r && typeof r.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function pickBestThumbnail(thumbnails: unknown): string | null {
  if (!Array.isArray(thumbnails) || thumbnails.length === 0) return null;

  let bestUrl: string | null = null;
  let bestScore = -1;

  for (const item of thumbnails) {
    if (!item || typeof item !== 'object') continue;
    const thumb = item as YouTubeThumbnail;
    const sanitized = sanitizeHttpUrl(thumb.url);
    if (!sanitized) continue;

    const w =
      typeof thumb.width === 'number' && Number.isFinite(thumb.width)
        ? thumb.width
        : 0;
    const h =
      typeof thumb.height === 'number' && Number.isFinite(thumb.height)
        ? thumb.height
        : 0;
    const score = w * h || w || h || 1;

    if (bestUrl === null || score > bestScore) {
      bestUrl = sanitized;
      bestScore = score;
    }
  }

  return bestUrl;
}

function parseDurationMs(
  lengthSeconds: unknown,
  lengthText: unknown,
): number | null {
  if (typeof lengthSeconds === 'number' && Number.isFinite(lengthSeconds) && lengthSeconds >= 0) {
    return Math.round(lengthSeconds * 1000);
  }
  if (typeof lengthSeconds === 'string' && /^\d+$/.test(lengthSeconds.trim())) {
    return Number(lengthSeconds.trim()) * 1000;
  }

  const text = extractText(lengthText);
  if (!text) return null;
  const parts = text.split(':').map((p) => p.trim());
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) {
    return null;
  }
  const nums = parts.map(Number);
  const totalSeconds =
    nums.length === 3
      ? nums[0] * 3600 + nums[1] * 60 + nums[2]
      : nums[0] * 60 + nums[1];
  return Number.isFinite(totalSeconds) ? totalSeconds * 1000 : null;
}

function extractBalancedJsonObject(source: string, openBraceIndex: number): string | null {
  if (source[openBraceIndex] !== '{') return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openBraceIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(openBraceIndex, i + 1);
      }
    }
  }

  return null;
}

function extractYtInitialData(html: string): Record<string, unknown> {
  const markers = [
    /(?:var|let|const)\s+ytInitialData\s*=\s*\{/,
    /window\[["']ytInitialData["']\]\s*=\s*\{/,
    /\bytInitialData\s*=\s*\{/,
  ];

  for (const marker of markers) {
    const match = marker.exec(html);
    if (!match) continue;
    const braceIdx = match.index + match[0].length - 1;
    const jsonSlice = extractBalancedJsonObject(html, braceIdx);
    if (!jsonSlice) continue;

    try {
      const parsed = JSON.parse(jsonSlice);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      throw new PlaylistIngestionError(
        'PARSE_ERROR',
        'YouTube returned malformed ytInitialData JSON.',
      );
    }
  }

  throw new PlaylistIngestionError(
    'PARSE_ERROR',
    'Could not find ytInitialData in YouTube playlist page.',
  );
}

function extractYtCfg(html: string): {
  apiKey: string | null;
  clientVersion: string | null;
} {
  const apiKeyMatch = /"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/.exec(html);
  const clientVersionMatch = /"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/.exec(
    html,
  );

  return {
    apiKey: apiKeyMatch?.[1]?.trim() || null,
    clientVersion: clientVersionMatch?.[1]?.trim() || null,
  };
}

function hasPrivateOrUnavailableAlert(ytInitialData: Record<string, unknown>): boolean {
  const alerts = ytInitialData.alerts;
  if (!Array.isArray(alerts)) return false;

  for (const alert of alerts) {
    if (!alert || typeof alert !== 'object') continue;
    const obj = alert as Record<string, unknown>;
    const alertRenderer =
      (obj.alertRenderer as Record<string, unknown> | undefined) ??
      (obj.alertWithButtonRenderer as Record<string, unknown> | undefined);
    const text = extractText(alertRenderer?.text);
    if (
      text &&
      /(?:does not exist|private|unavailable|not found|removed|blocked)/i.test(
        text,
      )
    ) {
      return true;
    }
  }

  return false;
}

function allocateUniqueTrackId(
  videoId: string,
  originalIndex: number,
  seenIds: Set<string>,
): string {
  const base = `youtube:${videoId}`;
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

function isTombstoneTitle(title: string): boolean {
  return /^\[(?:deleted|private|unavailable)\s+video\]$/i.test(title.trim());
}

function parseContentItems(
  items: YouTubeContentItem[],
  listId: string,
  baseHost: string,
  seenIds: Set<string>,
  tracks: Track[],
): string | null {
  let nextContinuationToken: string | null = null;

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;

    if (item.continuationItemRenderer) {
      const token =
        item.continuationItemRenderer.continuationEndpoint?.continuationCommand
          ?.token;
      if (typeof token === 'string' && token.trim().length > 0) {
        nextContinuationToken = token.trim();
      }
      continue;
    }

    const v = item.playlistVideoRenderer;
    if (!v || typeof v !== 'object') continue;

    const videoId = typeof v.videoId === 'string' ? v.videoId.trim() : '';
    if (!videoId) continue;

    const title = extractText(v.title);
    if (!title || isTombstoneTitle(title)) continue;

    const rawArtist =
      extractText(v.shortBylineText) || extractText(v.longBylineText);
    const durationMs = parseDurationMs(v.lengthSeconds, v.lengthText);

    if (v.isPlayable === false && (!rawArtist && durationMs === null)) {
      continue;
    }

    const artist = rawArtist || 'Unknown Artist';
    const originalIndex = tracks.length;
    const id = allocateUniqueTrackId(videoId, originalIndex, seenIds);

    const artworkUrl =
      pickBestThumbnail(v.thumbnail?.thumbnails) ??
      sanitizeHttpUrl(`https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`);
    const embedUrl = sanitizeEmbedUrl(
      `https://www.youtube.com/embed/${encodeURIComponent(videoId)}`,
    );
    const externalUrl = sanitizeHttpUrl(
      `${baseHost}/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(listId)}`,
    );

    tracks.push({
      id,
      externalId: videoId,
      source: 'youtube',
      title,
      artist,
      artworkUrl,
      previewUrl: null,
      embedUrl,
      externalUrl,
      durationMs,
      originalIndex,
    });
  }

  return nextContinuationToken;
}

function findInitialPlaylistItems(
  ytInitialData: Record<string, unknown>,
): { items: YouTubeContentItem[]; foundContainer: boolean } {
  const contents = ytInitialData.contents as Record<string, unknown> | undefined;
  const twoColumn = contents?.twoColumnBrowseResultsRenderer as
    | Record<string, unknown>
    | undefined;
  if (!twoColumn || !Array.isArray(twoColumn.tabs)) {
    return { items: [], foundContainer: false };
  }

  const collected: YouTubeContentItem[] = [];
  let foundVideoListRenderer = false;

  for (const tab of twoColumn.tabs) {
    const tabRenderer = (tab as Record<string, unknown> | undefined)
      ?.tabRenderer as Record<string, unknown> | undefined;
    const tabContent = tabRenderer?.content as Record<string, unknown> | undefined;
    const sectionList = tabContent?.sectionListRenderer as
      | Record<string, unknown>
      | undefined;
    if (!sectionList || !Array.isArray(sectionList.contents)) continue;

    for (const section of sectionList.contents) {
      const itemSection = (section as Record<string, unknown> | undefined)
        ?.itemSectionRenderer as Record<string, unknown> | undefined;
      if (!itemSection || !Array.isArray(itemSection.contents)) continue;

      for (const entry of itemSection.contents) {
        const videoList = (entry as Record<string, unknown> | undefined)
          ?.playlistVideoListRenderer as Record<string, unknown> | undefined;
        if (videoList && Array.isArray(videoList.contents)) {
          foundVideoListRenderer = true;
          collected.push(...(videoList.contents as YouTubeContentItem[]));
        }
      }
    }
  }

  return {
    items: collected,
    foundContainer: foundVideoListRenderer || Boolean(twoColumn),
  };
}

function mapHttpFailure(status: number): PlaylistIngestionError {
  if (status === 404 || status === 403 || status === 410) {
    return new PlaylistIngestionError(
      'PRIVATE_OR_UNAVAILABLE',
      'This YouTube playlist is private, deleted, or unavailable.',
    );
  }
  if (status === 429) {
    return new PlaylistIngestionError(
      'RATE_LIMITED',
      'YouTube is rate-limiting requests right now. Please wait a moment and try again.',
    );
  }
  if (status >= 500) {
    return new PlaylistIngestionError(
      'NETWORK_ERROR',
      `YouTube returned a temporary server error (${status}).`,
    );
  }
  return new PlaylistIngestionError(
    'NETWORK_ERROR',
    `Failed to load YouTube playlist (${status}).`,
  );
}

/**
 * Ingests a YouTube or YouTube Music playlist, skipping unavailable/deleted tombstones
 * and following continuation tokens for playlists exceeding 100 tracks.
 */
export async function ingestYouTubePlaylist(
  parsedUrl: ParsedYouTubePlaylistUrl,
  options?: IngestionOptions,
): Promise<Playlist> {
  const fetcher: Fetcher = options?.fetcher ?? globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const baseHost = parsedUrl.isMusic
    ? 'https://music.youtube.com'
    : 'https://www.youtube.com';

  const fetchUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(parsedUrl.listId)}`;
  const res = await fetchWithTimeout(
    fetcher,
    fetchUrl,
    {
      headers: {
        'User-Agent': DESKTOP_USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
        Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+999',
      },
    },
    timeoutMs,
  );

  if (!res.ok) {
    throw mapHttpFailure(res.status);
  }

  const html = await res.text();
  const ytInitialData = extractYtInitialData(html);
  const { apiKey, clientVersion } = extractYtCfg(html);
  const unavailableAlert = hasPrivateOrUnavailableAlert(ytInitialData);

  const { items: initialItems, foundContainer } =
    findInitialPlaylistItems(ytInitialData);

  if (!foundContainer) {
    if (unavailableAlert) {
      throw new PlaylistIngestionError(
        'PRIVATE_OR_UNAVAILABLE',
        'This YouTube playlist is private or does not exist.',
      );
    }
    throw new PlaylistIngestionError(
      'PARSE_ERROR',
      'YouTube page did not contain expected playlist structure.',
    );
  }

  const seenIds = new Set<string>();
  const tracks: Track[] = [];
  let continuationToken = parseContentItems(
    initialItems,
    parsedUrl.listId,
    baseHost,
    seenIds,
    tracks,
  );

  const seenTokens = new Set<string>();
  let continuationPages = 0;

  while (continuationToken && continuationPages < MAX_CONTINUATION_PAGES) {
    if (!apiKey || !clientVersion) {
      throw new PlaylistIngestionError(
        'PARSE_ERROR',
        'YouTube playlist has more tracks, but INNERTUBE_API_KEY or INNERTUBE_CLIENT_VERSION is missing from ytcfg.',
      );
    }

    if (seenTokens.has(continuationToken)) {
      break;
    }
    seenTokens.add(continuationToken);
    continuationPages++;

    const contRes = await fetchWithTimeout(
      fetcher,
      `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {
          'User-Agent': DESKTOP_USER_AGENT,
          'Accept-Language': 'en-US,en;q=0.9',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB',
              clientVersion,
            },
          },
          continuation: continuationToken,
        }),
      },
      timeoutMs,
    );

    if (!contRes.ok) {
      throw mapHttpFailure(contRes.status);
    }

    let contJson: Record<string, unknown>;
    try {
      const parsed = await contRes.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Invalid continuation JSON');
      }
      contJson = parsed as Record<string, unknown>;
    } catch {
      throw new PlaylistIngestionError(
        'PARSE_ERROR',
        'YouTube returned malformed continuation JSON.',
      );
    }

    const actions = Array.isArray(contJson.onResponseReceivedActions)
      ? contJson.onResponseReceivedActions
      : [];
    const nextItems: YouTubeContentItem[] = [];

    for (const action of actions) {
      if (!action || typeof action !== 'object') continue;
      const appendAction = (action as Record<string, unknown>)
        .appendContinuationItemsAction as Record<string, unknown> | undefined;
      if (appendAction && Array.isArray(appendAction.continuationItems)) {
        nextItems.push(
          ...(appendAction.continuationItems as YouTubeContentItem[]),
        );
      }
    }

    continuationToken = parseContentItems(
      nextItems,
      parsedUrl.listId,
      baseHost,
      seenIds,
      tracks,
    );
  }

  if (tracks.length === 0) {
    if (unavailableAlert) {
      throw new PlaylistIngestionError(
        'PRIVATE_OR_UNAVAILABLE',
        'This YouTube playlist is private or unavailable.',
      );
    }
    throw new PlaylistIngestionError(
      'EMPTY_PLAYLIST',
      'This YouTube playlist has no playable tracks.',
    );
  }

  const header = (ytInitialData.header as Record<string, unknown> | undefined)
    ?.playlistHeaderRenderer as Record<string, unknown> | undefined;
  const metadata = (
    ytInitialData.metadata as Record<string, unknown> | undefined
  )?.playlistMetadataRenderer as Record<string, unknown> | undefined;
  const microformat = (
    ytInitialData.microformat as Record<string, unknown> | undefined
  )?.microformatDataRenderer as Record<string, unknown> | undefined;

  const title =
    extractText(header?.title) ||
    (typeof metadata?.title === 'string' ? metadata.title.trim() : '') ||
    (typeof microformat?.title === 'string' ? microformat.title.trim() : '') ||
    'YouTube Playlist';

  const ownerName = extractText(header?.ownerText) || undefined;
  const description =
    extractText(header?.descriptionText) ||
    (typeof metadata?.description === 'string' && metadata.description.trim()
      ? metadata.description.trim()
      : undefined);

  const headerBanner = (
    header?.playlistHeaderBanner as Record<string, unknown> | undefined
  )?.heroPlaylistThumbnailRenderer as Record<string, unknown> | undefined;
  const headerArtwork = pickBestThumbnail(
    (headerBanner?.thumbnail as Record<string, unknown> | undefined)
      ?.thumbnails,
  );
  const microArtwork = pickBestThumbnail(
    (microformat?.thumbnail as Record<string, unknown> | undefined)?.thumbnails,
  );
  const artworkUrl =
    headerArtwork ?? microArtwork ?? tracks[0]?.artworkUrl ?? null;

  return {
    id: `youtube:${parsedUrl.listId}`,
    source: 'youtube',
    title,
    ...(description ? { description } : {}),
    ...(ownerName ? { ownerName } : {}),
    artworkUrl,
    sourceUrl: parsedUrl.canonicalUrl,
    tracks,
  };
}
