import type { RankingSession, UndoDelta } from '@/lib/ranking/engine';
import type { Playlist, PlaylistSource, Track } from '@/lib/types';

export const SESSION_STORAGE_KEY = 'music_tierlist_session_v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlaylistSource(value: unknown): value is PlaylistSource {
  return value === 'spotify' || value === 'youtube' || value === 'manual';
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidTrack(value: unknown): value is Track {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    isPlaylistSource(value.source) &&
    typeof value.title === 'string' &&
    typeof value.artist === 'string' &&
    (value.artworkUrl === null || typeof value.artworkUrl === 'string') &&
    (value.previewUrl === null || typeof value.previewUrl === 'string') &&
    (value.embedUrl === null || typeof value.embedUrl === 'string') &&
    (value.externalUrl === null || typeof value.externalUrl === 'string') &&
    (value.durationMs === null || typeof value.durationMs === 'number') &&
    typeof value.originalIndex === 'number'
  );
}

function isValidPlaylist(value: unknown): value is Playlist {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== 'string' ||
    !isPlaylistSource(value.source) ||
    typeof value.title !== 'string' ||
    (value.artworkUrl !== null && typeof value.artworkUrl !== 'string') ||
    typeof value.sourceUrl !== 'string' ||
    !Array.isArray(value.tracks) ||
    value.tracks.length === 0
  ) {
    return false;
  }

  const seenIds = new Set<string>();
  for (const track of value.tracks) {
    if (!isValidTrack(track)) return false;
    if (seenIds.has(track.id)) return false;
    seenIds.add(track.id);
  }
  return true;
}

function isValidRemovedTrackDelta(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isValidTrack(value.track) &&
    isNonNegativeInt(value.playlistIndex) &&
    (value.rankedIndex === null || isNonNegativeInt(value.rankedIndex)) &&
    (value.prevStatus === 'in_progress' || value.prevStatus === 'completed') &&
    (value.prevEndedEarly === undefined ||
      typeof value.prevEndedEarly === 'boolean')
  );
}

function isValidUndoDelta(value: unknown): value is UndoDelta {
  if (!isRecord(value)) return false;
  return (
    (value.insertedAtIndex === null || isNonNegativeInt(value.insertedAtIndex)) &&
    isNonNegativeInt(value.prevNextIndex) &&
    isNonNegativeInt(value.prevLow) &&
    isNonNegativeInt(value.prevHigh) &&
    isNonNegativeInt(value.prevComparisonsCompleted) &&
    (value.removedTrack === undefined ||
      isValidRemovedTrackDelta(value.removedTrack))
  );
}

function validateSessionShape(raw: unknown): RankingSession | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (!isValidPlaylist(raw.playlist)) return null;

  if (!Array.isArray(raw.rankedIds) || raw.rankedIds.length === 0) {
    return null;
  }

  const validTrackIds = new Set(raw.playlist.tracks.map((t) => t.id));
  const seenRankedIds = new Set<string>();
  for (const id of raw.rankedIds) {
    if (typeof id !== 'string' || !validTrackIds.has(id) || seenRankedIds.has(id)) {
      return null;
    }
    seenRankedIds.add(id);
  }

  if (raw.rankedIds.length > raw.playlist.tracks.length) {
    return null;
  }

  if (raw.status !== 'in_progress' && raw.status !== 'completed') {
    return null;
  }

  if (
    !isNonNegativeInt(raw.nextIndex) ||
    !isNonNegativeInt(raw.low) ||
    !isNonNegativeInt(raw.high) ||
    !isNonNegativeInt(raw.comparisonsCompleted)
  ) {
    return null;
  }

  if (raw.status === 'in_progress') {
    if (
      raw.nextIndex >= raw.playlist.tracks.length ||
      raw.low >= raw.high ||
      raw.high > raw.rankedIds.length
    ) {
      return null;
    }
  }

  if (typeof raw.createdAt !== 'string' || typeof raw.updatedAt !== 'string') {
    return null;
  }

  const history: UndoDelta[] = Array.isArray(raw.history)
    ? raw.history.filter(isValidUndoDelta)
    : [];

  const endedEarly =
    raw.endedEarly === true &&
    raw.status === 'completed' &&
    raw.nextIndex < raw.playlist.tracks.length &&
    raw.low < raw.high &&
    raw.high <= raw.rankedIds.length;

  return {
    version: 1,
    playlist: raw.playlist,
    rankedIds: raw.rankedIds,
    nextIndex: raw.nextIndex,
    low: raw.low,
    high: raw.high,
    comparisonsCompleted: raw.comparisonsCompleted,
    status: raw.status,
    ...(endedEarly ? { endedEarly: true } : {}),
    history,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

/**
 * Loads and validates the saved RankingSession from `window.localStorage`.
 * Returns `null` if missing, corrupt, or invalid (and clears corrupt entries safely).
 */
export function loadRankingSession(): RankingSession | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    const validated = validateSessionShape(parsed);
    if (!validated) {
      clearRankingSession();
      return null;
    }
    return validated;
  } catch {
    clearRankingSession();
    return null;
  }
}

/**
 * Persists the RankingSession to `window.localStorage`.
 * Falls back to stripping `history` on quota/storage errors, and fails softly if storage is unavailable.
 */
export function saveRankingSession(session: RankingSession): void {
  if (typeof window === 'undefined') return;

  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    try {
      const compactSession: RankingSession = {
        ...session,
        history: [],
      };
      window.localStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify(compactSession),
      );
    } catch {
      // Fail softly when localStorage is unavailable or quota is still exceeded.
    }
  }
}

/**
 * Clears the stored RankingSession from `window.localStorage`.
 */
export function clearRankingSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
}
