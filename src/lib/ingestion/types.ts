import type { PlaylistError, PlaylistErrorCode } from '@/lib/types';

export type Fetcher = typeof fetch;

export interface SpotifyCredentials {
  clientId: string;
  clientSecret: string;
}

export interface IngestionOptions {
  fetcher?: Fetcher;
  timeoutMs?: number;
  spotifyCredentials?: SpotifyCredentials;
}

export interface ParsedSpotifyPlaylistUrl {
  source: 'spotify';
  playlistId: string;
  canonicalUrl: string;
  originalUrl: string;
}

export interface ParsedYouTubePlaylistUrl {
  source: 'youtube';
  listId: string;
  isMusic: boolean;
  canonicalUrl: string;
  originalUrl: string;
}

export type ParsedPlaylistUrl = ParsedSpotifyPlaylistUrl | ParsedYouTubePlaylistUrl;

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

export class PlaylistIngestionError extends Error {
  readonly code: PlaylistErrorCode;
  readonly details?: string;

  constructor(code: PlaylistErrorCode, message: string, details?: string) {
    super(message);
    this.name = 'PlaylistIngestionError';
    this.code = code;
    this.details = details;
  }

  toPlaylistError(): PlaylistError {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function toPlaylistError(err: unknown): PlaylistError {
  if (err instanceof PlaylistIngestionError) {
    return err.toPlaylistError();
  }
  if (err instanceof Error) {
    return {
      code: 'PARSE_ERROR',
      message: err.message || 'An unexpected error occurred while reading the playlist.',
    };
  }
  return {
    code: 'PARSE_ERROR',
    message: 'An unexpected error occurred while reading the playlist.',
  };
}

/**
 * Wraps `fetch` with an `AbortController` timeout and normalizes transport/timeout
 * rejections into `PlaylistIngestionError('NETWORK_ERROR', ...)`.
 */
export async function fetchWithTimeout(
  fetcher: Fetcher,
  url: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new PlaylistIngestionError(
        'NETWORK_ERROR',
        'The playlist request was aborted.',
      );
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    return await fetcher(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof PlaylistIngestionError) {
      throw err;
    }
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    throw new PlaylistIngestionError(
      'NETWORK_ERROR',
      isAbort
        ? 'Timed out while fetching playlist data. Please try again.'
        : 'Network error while fetching playlist data.',
      err instanceof Error ? err.message : undefined,
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
