import type { Playlist, Track } from '@/lib/types';

export type ChoiceSide = 'challenger' | 'incumbent';

export interface RemovedTrackDelta {
  track: Track;
  playlistIndex: number;
  rankedIndex: number | null;
  prevStatus: RankingSession['status'];
  prevEndedEarly?: boolean;
}

export interface UndoDelta {
  /** Index in rankedIds where the challenger was inserted if this comparison completed an insertion; otherwise null. */
  insertedAtIndex: number | null;
  prevNextIndex: number;
  prevLow: number;
  prevHigh: number;
  prevComparisonsCompleted: number;
  /** Present when this step removed a track (e.g. duplicate removal). */
  removedTrack?: RemovedTrackDelta;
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
 * Reverts the most recent comparison or track removal decision,
 * including from a completed session back to its previous state.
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
      ...newRankedIds.slice(0, delta.insertedAtIndex),
      ...newRankedIds.slice(delta.insertedAtIndex + 1),
    ];
  }

  let newTracks = session.playlist.tracks;
  let restoredStatus: RankingSession['status'] = 'in_progress';
  let restoredEndedEarly = false;

  if (delta.removedTrack) {
    const { track, playlistIndex, rankedIndex, prevStatus, prevEndedEarly } =
      delta.removedTrack;
    const clampedPlaylistIndex = Math.max(
      0,
      Math.min(playlistIndex, newTracks.length),
    );
    newTracks = [
      ...newTracks.slice(0, clampedPlaylistIndex),
      track,
      ...newTracks.slice(clampedPlaylistIndex),
    ];

    if (rankedIndex !== null) {
      const clampedRankedIndex = Math.max(
        0,
        Math.min(rankedIndex, newRankedIds.length),
      );
      newRankedIds = [
        ...newRankedIds.slice(0, clampedRankedIndex),
        track.id,
        ...newRankedIds.slice(clampedRankedIndex),
      ];
    }

    restoredStatus = prevStatus;
    restoredEndedEarly = Boolean(prevEndedEarly);
  }

  return {
    ...session,
    playlist:
      newTracks === session.playlist.tracks
        ? session.playlist
        : {
            ...session.playlist,
            tracks: newTracks,
          },
    rankedIds: newRankedIds,
    nextIndex: delta.prevNextIndex,
    low: delta.prevLow,
    high: delta.prevHigh,
    comparisonsCompleted: delta.prevComparisonsCompleted,
    status: restoredStatus,
    endedEarly: restoredEndedEarly,
    history: newHistory,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Removes either the active challenger or incumbent track from an in-progress
 * ranking session (for example, when the user spots a duplicate song).
 * The removal is fully reversible via `undoLastComparison`.
 */
export function removeMatchupTrack(
  session: RankingSession,
  side: ChoiceSide,
): RankingSession {
  if (session.status === 'completed') {
    return session;
  }

  const totalTracks = session.playlist.tracks.length;
  if (session.nextIndex >= totalTracks || totalTracks <= 1) {
    return session;
  }

  if (side === 'challenger') {
    const challenger = session.playlist.tracks[session.nextIndex];
    if (!challenger) return session;

    const newTracks = [
      ...session.playlist.tracks.slice(0, session.nextIndex),
      ...session.playlist.tracks.slice(session.nextIndex + 1),
    ];

    const newNextIndex = session.nextIndex;
    const isCompleted = newNextIndex >= newTracks.length;

    const delta: UndoDelta = {
      insertedAtIndex: null,
      prevNextIndex: session.nextIndex,
      prevLow: session.low,
      prevHigh: session.high,
      prevComparisonsCompleted: session.comparisonsCompleted,
      removedTrack: {
        track: challenger,
        playlistIndex: session.nextIndex,
        rankedIndex: null,
        prevStatus: session.status,
        prevEndedEarly: session.endedEarly,
      },
    };

    return {
      ...session,
      playlist: {
        ...session.playlist,
        tracks: newTracks,
      },
      nextIndex: newNextIndex,
      low: 0,
      high: isCompleted ? 0 : session.rankedIds.length,
      status: isCompleted ? 'completed' : 'in_progress',
      endedEarly: false,
      history: [...session.history, delta],
      updatedAt: new Date().toISOString(),
    };
  }

  // side === 'incumbent'
  const mid = Math.floor((session.low + session.high) / 2);
  const incumbentId = session.rankedIds[mid];
  if (!incumbentId) return session;

  const playlistIndex = session.playlist.tracks.findIndex(
    (t) => t.id === incumbentId,
  );
  if (playlistIndex === -1) return session;

  const incumbent = session.playlist.tracks[playlistIndex];
  const challenger = session.playlist.tracks[session.nextIndex];
  if (!challenger) return session;

  const newTracks = [
    ...session.playlist.tracks.slice(0, playlistIndex),
    ...session.playlist.tracks.slice(playlistIndex + 1),
  ];
  const shiftedNextIndex =
    playlistIndex < session.nextIndex
      ? session.nextIndex - 1
      : session.nextIndex;

  const baseRankedIds = [
    ...session.rankedIds.slice(0, mid),
    ...session.rankedIds.slice(mid + 1),
  ];

  const nextLow = session.low;
  const nextHigh = session.high - 1;

  let newRankedIds = baseRankedIds;
  let insertedAtIndex: number | null = null;
  let newNextIndex = shiftedNextIndex;
  let newLow = nextLow;
  let newHigh = nextHigh;
  let newStatus: RankingSession['status'] = 'in_progress';

  if (baseRankedIds.length === 0 || nextLow >= nextHigh) {
    const insertIdx = baseRankedIds.length === 0 ? 0 : nextLow;
    newRankedIds = [
      ...baseRankedIds.slice(0, insertIdx),
      challenger.id,
      ...baseRankedIds.slice(insertIdx),
    ];
    insertedAtIndex = insertIdx;
    newNextIndex = shiftedNextIndex + 1;

    if (newNextIndex >= newTracks.length) {
      newStatus = 'completed';
      newLow = 0;
      newHigh = 0;
    } else {
      newLow = 0;
      newHigh = newRankedIds.length;
    }
  }

  const delta: UndoDelta = {
    insertedAtIndex,
    prevNextIndex: session.nextIndex,
    prevLow: session.low,
    prevHigh: session.high,
    prevComparisonsCompleted: session.comparisonsCompleted,
    removedTrack: {
      track: incumbent,
      playlistIndex,
      rankedIndex: mid,
      prevStatus: session.status,
      prevEndedEarly: session.endedEarly,
    },
  };

  return {
    ...session,
    playlist: {
      ...session.playlist,
      tracks: newTracks,
    },
    rankedIds: newRankedIds,
    nextIndex: newNextIndex,
    low: newLow,
    high: newHigh,
    status: newStatus,
    endedEarly: false,
    history: [...session.history, delta],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Removes an already-ranked track from a completed (or ended-early) session
 * while preserving the remaining order and supporting undo.
 * No-op if only one ranked track remains or the track ID is not found.
 */
export function removeRankedTrack(
  session: RankingSession,
  trackId: string,
): RankingSession {
  if (session.status !== 'completed' || session.rankedIds.length <= 1) {
    return session;
  }

  const rankedIndex = session.rankedIds.indexOf(trackId);
  if (rankedIndex === -1) {
    return session;
  }

  const playlistIndex = session.playlist.tracks.findIndex(
    (t) => t.id === trackId,
  );
  if (playlistIndex === -1) {
    return session;
  }

  const track = session.playlist.tracks[playlistIndex];
  const newTracks = [
    ...session.playlist.tracks.slice(0, playlistIndex),
    ...session.playlist.tracks.slice(playlistIndex + 1),
  ];
  const newRankedIds = [
    ...session.rankedIds.slice(0, rankedIndex),
    ...session.rankedIds.slice(rankedIndex + 1),
  ];

  const newNextIndex =
    playlistIndex < session.nextIndex
      ? session.nextIndex - 1
      : session.nextIndex;

  let newLow = session.low;
  let newHigh = session.high;
  let newEndedEarly = Boolean(session.endedEarly);

  if (newEndedEarly) {
    if (newNextIndex >= newTracks.length) {
      newEndedEarly = false;
      newLow = 0;
      newHigh = 0;
    } else {
      if (rankedIndex < newLow) {
        newLow -= 1;
        newHigh -= 1;
      } else if (rankedIndex < newHigh) {
        newHigh -= 1;
      }
      if (newLow < 0 || newLow >= newHigh || newHigh > newRankedIds.length) {
        newLow = 0;
        newHigh = newRankedIds.length;
      }
    }
  }

  const delta: UndoDelta = {
    insertedAtIndex: null,
    prevNextIndex: session.nextIndex,
    prevLow: session.low,
    prevHigh: session.high,
    prevComparisonsCompleted: session.comparisonsCompleted,
    removedTrack: {
      track,
      playlistIndex,
      rankedIndex,
      prevStatus: session.status,
      prevEndedEarly: session.endedEarly,
    },
  };

  return {
    ...session,
    playlist: {
      ...session.playlist,
      tracks: newTracks,
    },
    rankedIds: newRankedIds,
    nextIndex: newNextIndex,
    low: newLow,
    high: newHigh,
    status: 'completed',
    endedEarly: newEndedEarly,
    history: [...session.history, delta],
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
