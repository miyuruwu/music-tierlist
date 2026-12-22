import { ingestSpotifyPlaylist } from '@/lib/ingestion/spotify';
import {
  PlaylistIngestionError,
  toPlaylistError,
  type IngestionOptions,
} from '@/lib/ingestion/types';
import { parsePlaylistUrl } from '@/lib/ingestion/url';
import { ingestYouTubePlaylist } from '@/lib/ingestion/youtube';
import type { PlaylistApiResponse } from '@/lib/types';

export * from '@/lib/ingestion/types';
export { parsePlaylistUrl, SPOTIFY_PLAYLIST_ID_REGEX, YOUTUBE_LIST_ID_REGEX } from '@/lib/ingestion/url';
export { ingestSpotifyPlaylist, assertSpotifyApiUrl } from '@/lib/ingestion/spotify';
export { ingestYouTubePlaylist } from '@/lib/ingestion/youtube';

/**
 * Validates and ingests a Spotify or YouTube / YouTube Music playlist URL.
 * Always resolves to a `PlaylistApiResponse` without throwing unhandled exceptions.
 */
export async function ingestPlaylist(
  rawUrl: string,
  options?: IngestionOptions,
): Promise<PlaylistApiResponse> {
  try {
    const parsedUrl = parsePlaylistUrl(rawUrl);

    if (parsedUrl.source === 'spotify') {
      const playlist = await ingestSpotifyPlaylist(parsedUrl, options);
      return { ok: true, playlist };
    }

    const playlist = await ingestYouTubePlaylist(parsedUrl, options);
    return { ok: true, playlist };
  } catch (err) {
    if (err instanceof PlaylistIngestionError) {
      return { ok: false, error: err.toPlaylistError() };
    }
    return { ok: false, error: toPlaylistError(err) };
  }
}
