import type { Playlist, Track } from '@/lib/types';

export type ChoiceSide = 'challenger' | 'incumbent';

export interface UndoDelta {
  /** Index in rankedIds where the challenger was inserted if this comparison completed an insertion; otherwise null. */
  insertedAtIndex: number | null;
  prevNextIndex: number;
  prevLow: number;
  prevHigh: number;
  prevComparisonsCompleted: number;
}

export interface RankingSession {
  version: 1;
  playlist: Playlist;
  /** Ordered from rank #1 (index 0) to lowest (index length - 1). */
  rankedIds: string[];
  /** Index into playlist.tracks currently being inserted (1..N). */
  nextIndex: number;
  /** Binary search bounds [low, high) within rankedIds. */
  low: number;
  high: number;
  comparisonsCompleted: number;
  status: 'in_progress' | 'completed';
  /** True when the user chose to end comparisons early before placing all tracks. */
  endedEarly?: boolean;
  history: UndoDelta[];
  createdAt: string;
  updatedAt: string;
}

export interface Matchup {
  challenger: Track;
  incumbent: Track;
  incumbentRank: number;
  incumbentTotalRanked: number;
  currentTrackNumber: number;
  totalTracks: number;
}

export interface RankingProgress {
  tracksPlaced: number;
  totalTracks: number;
  comparisonsCompleted: number;
  maxRemainingComparisons: number;
  percentComplete: number;
}

function ceilLog2(x: number): number {
  if (x <= 1) return 0;
  return Math.ceil(Math.log2(x));
}

function buildTrackMap(tracks: Track[]): Map<string, Track> {
  const map = new Map<string, Track>();
  for (const track of tracks) {
    map.set(track.id, track);
  }
  return map;
}

/**
 * Initializes a new Binary Insertion Sort ranking session for a playlist.
 * Throws if the playlist is empty or contains duplicate Track.id values.
 */
export function createRankingSession(playlist: Playlist): RankingSession {
  if (playlist.tracks.length === 0) {
    throw new Error('Cannot start ranking session on an empty playlist');
  }

  const seenIds = new Set<string>();
  for (const track of playlist.tracks) {
    if (seenIds.has(track.id)) {
      throw new Error('Duplicate track ID detected in playlist');
    }
    seenIds.add(track.id);
  }

  const now = new Date().toISOString();
  const firstId = playlist.tracks[0].id;

  if (playlist.tracks.length === 1) {
    return {
      version: 1,
      playlist,
      rankedIds: [firstId],
      nextIndex: 1,
      low: 0,
      high: 0,
      comparisonsCompleted: 0,
      status: 'completed',
      history: [],
      createdAt: now,
      updatedAt: now,
    };
  }

  return {
    version: 1,
    playlist,
    rankedIds: [firstId],
    nextIndex: 1,
    low: 0,
    high: 1,
    comparisonsCompleted: 0,
    status: 'in_progress',
    history: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Returns the active pairwise Higher-Lower matchup, or `null` if the session is completed.
 */
export function getCurrentMatchup(session: RankingSession): Matchup | null {
  if (session.status === 'completed') {
    return null;
  }

  const totalTracks = session.playlist.tracks.length;
  if (session.nextIndex >= totalTracks) {
    return null;
  }

  const mid = Math.floor((session.low + session.high) / 2);
  const incumbentId = session.rankedIds[mid];
  const trackMap = buildTrackMap(session.playlist.tracks);
  const challenger = session.playlist.tracks[session.nextIndex];
  const incumbent = incumbentId ? trackMap.get(incumbentId) : undefined;

  if (!challenger || !incumbent) {
    throw new Error('Corrupt ranking session state: missing track reference');
  }

  return {
    challenger,
    incumbent,
    incumbentRank: mid + 1,
    incumbentTotalRanked: session.rankedIds.length,
    currentTrackNumber: session.nextIndex + 1,
    totalTracks,
  };
}

/**
 * Advances the binary insertion sort by one comparison choice and returns a new immutable session.
 */
export function submitComparison(
  session: RankingSession,
  winner: ChoiceSide,
): RankingSession {
  if (session.status === 'completed') {
    return session;
  }

  const totalTracks = session.playlist.tracks.length;
  if (session.nextIndex >= totalTracks) {
    return session;
  }

  const mid = Math.floor((session.low + session.high) / 2);
  const nextLow = winner === 'challenger' ? session.low : mid + 1;
  const nextHigh = winner === 'challenger' ? mid : session.high;

  const delta: UndoDelta = {
    insertedAtIndex: nextLow === nextHigh ? nextLow : null,
    prevNextIndex: session.nextIndex,
    prevLow: session.low,
    prevHigh: session.high,
    prevComparisonsCompleted: session.comparisonsCompleted,
  };

  let newRankedIds = session.rankedIds;
  let newNextIndex = session.nextIndex;
  let newLow = nextLow;
  let newHigh = nextHigh;
  let newStatus: RankingSession['status'] = 'in_progress';

  if (nextLow === nextHigh) {
    const challengerId = session.playlist.tracks[session.nextIndex].id;
    newRankedIds = [
      ...session.rankedIds.slice(0, nextLow),
      challengerId,
      ...session.rankedIds.slice(nextLow),
    ];
    newNextIndex = session.nextIndex + 1;

    if (newNextIndex >= totalTracks) {
      newStatus = 'completed';
      newLow = 0;
      newHigh = 0;
    } else {
      newLow = 0;
      newHigh = newRankedIds.length;
    }
  }

  return {
    ...session,
    rankedIds: newRankedIds,
    nextIndex: newNextIndex,
    low: newLow,
    high: newHigh,
    comparisonsCompleted: session.comparisonsCompleted + 1,
    status: newStatus,
    history: [...session.history, delta],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Reverts the most recent comparison decision, including from a completed session back to in-progress.
 */
export function undoLastComparison(session: RankingSession): RankingSession {
  if (session.history.length === 0) {
    return session;
  }

  const delta = session.history[session.history.length - 1];
  const newHistory = session.history.slice(0, -1);

  let newRankedIds = session.rankedIds;
  if (delta.insertedAtIndex !== null) {
    newRankedIds = [
      ...session.rankedIds.slice(0, delta.insertedAtIndex),
      ...session.rankedIds.slice(delta.insertedAtIndex + 1),
    ];
  }

  return {
    ...session,
    rankedIds: newRankedIds,
    nextIndex: delta.prevNextIndex,
    low: delta.prevLow,
    high: delta.prevHigh,
    comparisonsCompleted: delta.prevComparisonsCompleted,
    status: 'in_progress',
    endedEarly: false,
    history: newHistory,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Ends an in-progress ranking session early so the user can view and export
 * the tracks placed so far while keeping state intact to resume later.
 */
export function finishSessionEarly(session: RankingSession): RankingSession {
  if (session.status === 'completed') {
    return session;
  }

  return {
    ...session,
    status: 'completed',
    endedEarly: true,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Resumes a session that was ended early, returning to the exact comparison
 * where the user left off.
 */
export function resumeEarlySession(session: RankingSession): RankingSession {
  if (
    session.status !== 'completed' ||
    !session.endedEarly ||
    session.nextIndex >= session.playlist.tracks.length ||
    session.low >= session.high ||
    session.high > session.rankedIds.length
  ) {
    return session;
  }

  return {
    ...session,
    status: 'in_progress',
    endedEarly: false,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Computes ranking progress and worst-case remaining comparisons.
 */
export function getRankingProgress(session: RankingSession): RankingProgress {
  const totalTracks = session.playlist.tracks.length;
  const tracksPlaced = session.rankedIds.length;
  const comparisonsCompleted = session.comparisonsCompleted;

  if (session.status === 'completed') {
    return {
      tracksPlaced,
      totalTracks,
      comparisonsCompleted,
      maxRemainingComparisons: 0,
      percentComplete: 100,
    };
  }

  const currentMaxRem = ceilLog2(session.high - session.low + 1);
  let futureMaxRem = 0;
  for (let k = session.nextIndex + 1; k < totalTracks; k++) {
    futureMaxRem += ceilLog2(k + 1);
  }

  const maxRemainingComparisons = currentMaxRem + futureMaxRem;
  const denom = comparisonsCompleted + maxRemainingComparisons;
  const percentComplete =
    denom === 0 ? 100 : Math.round((comparisonsCompleted / denom) * 100);

  return {
    tracksPlaced,
    totalTracks,
    comparisonsCompleted,
    maxRemainingComparisons,
    percentComplete,
  };
}

/**
 * Returns tracks ordered from #1 to #N according to `session.rankedIds`.
 */
export function getRankedTracks(session: RankingSession): Track[] {
  const trackMap = buildTrackMap(session.playlist.tracks);
  const ranked: Track[] = [];
  for (const id of session.rankedIds) {
    const track = trackMap.get(id);
    if (track) {
      ranked.push(track);
    }
  }
  return ranked;
}
