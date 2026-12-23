import { describe, expect, it } from 'vitest';
import {
  createRankingSession,
  finishSessionEarly,
  getCurrentMatchup,
  getRankedTracks,
  getRankingProgress,
  removeMatchupTrack,
  removeRankedTrack,
  resumeEarlySession,
  submitComparison,
  undoLastComparison,
} from '@/lib/ranking/engine';
import type { Playlist, Track } from '@/lib/types';

function makeTrack(index: number, overrides?: Partial<Track>): Track {
  return {
    id: `track:${index}`,
    externalId: `ext-${index}`,
    source: 'spotify',
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    artworkUrl: `https://example.com/art/${index}.jpg`,
    previewUrl: null,
    embedUrl: `https://open.spotify.com/embed/track/ext-${index}`,
    externalUrl: `https://open.spotify.com/track/ext-${index}`,
    durationMs: 180_000 + index * 1000,
    originalIndex: index,
    ...overrides,
  };
}

function makePlaylist(count: number): Playlist {
  return {
    id: `playlist:${count}`,
    source: 'spotify',
    title: `Test Playlist (${count})`,
    artworkUrl: null,
    sourceUrl: 'https://open.spotify.com/playlist/test123',
    tracks: Array.from({ length: count }, (_, i) => makeTrack(i)),
  };
}

function ceilLog2(x: number): number {
  return x <= 1 ? 0 : Math.ceil(Math.log2(x));
}

function worstCaseUpperBound(n: number): number {
  let sum = 0;
  for (let k = 1; k < n; k++) {
    sum += ceilLog2(k + 1);
  }
  return sum;
}

/** Deterministic Fisher-Yates shuffle using a simple LCG PRNG. */
function deterministicShuffle<T>(items: T[], seed: number): T[] {
  const arr = [...items];
  let state = seed >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function simulateGroundTruth(count: number, seed: number) {
  const playlist = makePlaylist(count);
  const groundTruthOrder = deterministicShuffle(
    playlist.tracks.map((t) => t.id),
    seed,
  );
  const rankOf = new Map<string, number>();
  groundTruthOrder.forEach((id, rankIdx) => rankOf.set(id, rankIdx));

  let session = createRankingSession(playlist);
  let prevMaxRemaining = getRankingProgress(session).maxRemainingComparisons;

  while (session.status === 'in_progress') {
    const matchup = getCurrentMatchup(session);
    expect(matchup).not.toBeNull();
    if (!matchup) break;

    const challengerRank = rankOf.get(matchup.challenger.id)!;
    const incumbentRank = rankOf.get(matchup.incumbent.id)!;
    const winner = challengerRank < incumbentRank ? 'challenger' : 'incumbent';

    const nextSession = submitComparison(session, winner);
    const nextProgress = getRankingProgress(nextSession);

    expect(nextProgress.maxRemainingComparisons).toBeLessThan(prevMaxRemaining);
    prevMaxRemaining = nextProgress.maxRemainingComparisons;
    session = nextSession;
  }

  expect(session.status).toBe('completed');
  expect(getCurrentMatchup(session)).toBeNull();

  const finalProgress = getRankingProgress(session);
  expect(finalProgress.maxRemainingComparisons).toBe(0);
  expect(finalProgress.percentComplete).toBe(100);
  expect(finalProgress.tracksPlaced).toBe(count);
  expect(session.comparisonsCompleted).toBeLessThanOrEqual(
    worstCaseUpperBound(count),
  );

  const rankedTracks = getRankedTracks(session);
  expect(rankedTracks).toHaveLength(count);
  expect(new Set(rankedTracks.map((t) => t.id)).size).toBe(count);
  expect(rankedTracks.map((t) => t.id)).toEqual(groundTruthOrder);
}

describe('ranking engine', () => {
  it('rejects an empty playlist', () => {
    const emptyPlaylist = makePlaylist(0);
    expect(() => createRankingSession(emptyPlaylist)).toThrow(
      'Cannot start ranking session on an empty playlist',
    );
  });

  it('rejects duplicate Track.id values in a playlist', () => {
    const playlist: Playlist = {
      id: 'dup',
      source: 'spotify',
      title: 'Duplicate IDs',
      artworkUrl: null,
      sourceUrl: 'https://open.spotify.com/playlist/dup',
      tracks: [
        makeTrack(0, { id: 'spotify:same' }),
        makeTrack(1, { id: 'spotify:same' }),
      ],
    };

    expect(() => createRankingSession(playlist)).toThrow(
      'Duplicate track ID detected in playlist',
    );
  });

  it('completes immediately for a single-track playlist (N=1)', () => {
    const playlist = makePlaylist(1);
    const session = createRankingSession(playlist);

    expect(session.status).toBe('completed');
    expect(session.rankedIds).toEqual(['track:0']);
    expect(session.comparisonsCompleted).toBe(0);
    expect(getCurrentMatchup(session)).toBeNull();

    const progress = getRankingProgress(session);
    expect(progress).toEqual({
      tracksPlaced: 1,
      totalTracks: 1,
      comparisonsCompleted: 0,
      maxRemainingComparisons: 0,
      percentComplete: 100,
    });

    expect(getRankedTracks(session)).toEqual([playlist.tracks[0]]);
    // submitComparison on completed session is a no-op
    expect(submitComparison(session, 'challenger')).toBe(session);
  });

  it('reproduces exact ground-truth rankings for N=2, 10, 50, and 100 tracks', () => {
    // N=2: both possible orderings
    simulateGroundTruth(2, 1);
    simulateGroundTruth(2, 2);

    // N=10
    simulateGroundTruth(10, 42);
    simulateGroundTruth(10, 99);

    // N=50
    simulateGroundTruth(50, 2025);
    simulateGroundTruth(50, 777);

    // N=100
    simulateGroundTruth(100, 123456);
  });

  it('supports undo from mid-session and from completed state without mutating prior states', () => {
    const playlist = makePlaylist(4);
    const s0 = createRankingSession(playlist);

    // Empty history undo is a no-op
    expect(undoLastComparison(s0)).toBe(s0);

    // Step 1: track:1 vs track:0 -> pick track:1 (inserts at 0)
    const m0 = getCurrentMatchup(s0);
    expect(m0?.challenger.id).toBe('track:1');
    expect(m0?.incumbent.id).toBe('track:0');

    const s1 = submitComparison(s0, 'challenger');
    expect(s0.rankedIds).toEqual(['track:0']); // immutability
    expect(s1.rankedIds).toEqual(['track:1', 'track:0']);
    expect(s1.comparisonsCompleted).toBe(1);

    // Undo insertion
    const s1Undone = undoLastComparison(s1);
    expect(s1Undone.rankedIds).toEqual(['track:0']);
    expect(s1Undone.comparisonsCompleted).toBe(0);
    expect(s1Undone.status).toBe('in_progress');
    expect(getCurrentMatchup(s1Undone)?.challenger.id).toBe('track:1');

    // Run to completion choosing challenger every time
    let current = s0;
    while (current.status === 'in_progress') {
      current = submitComparison(current, 'challenger');
    }
    expect(current.status).toBe('completed');
    const originalTop = getRankedTracks(current).map((t) => t.id);
    expect(originalTop).toEqual(['track:3', 'track:2', 'track:1', 'track:0']);

    // Undo from completed back to final comparison and pick incumbent instead
    const reopened = undoLastComparison(current);
    expect(reopened.status).toBe('in_progress');
    const finalMatchup = getCurrentMatchup(reopened);
    expect(finalMatchup).not.toBeNull();
    expect(finalMatchup?.challenger.id).toBe('track:3');

    const recompleted = submitComparison(reopened, 'incumbent');
    expect(recompleted.status).toBe('completed');
    expect(getRankedTracks(recompleted).map((t) => t.id)).toEqual([
      'track:2',
      'track:3',
      'track:1',
      'track:0',
    ]);
  });

  it('supports finishing early and resuming at the exact saved matchup', () => {
    const playlist = makePlaylist(5);
    const s0 = createRankingSession(playlist);
    const s1 = submitComparison(s0, 'challenger'); // rankedIds: [track:1, track:0], nextIndex: 2

    const ended = finishSessionEarly(s1);
    expect(ended.status).toBe('completed');
    expect(ended.endedEarly).toBe(true);
    expect(getCurrentMatchup(ended)).toBeNull();
    expect(getRankedTracks(ended).map((t) => t.id)).toEqual([
      'track:1',
      'track:0',
    ]);

    const resumed = resumeEarlySession(ended);
    expect(resumed.status).toBe('in_progress');
    expect(resumed.endedEarly).toBe(false);
    expect(getCurrentMatchup(resumed)?.challenger.id).toBe('track:2');
    expect(resumed.comparisonsCompleted).toBe(1);
  });

  it('removes challenger during comparison and restores cleanly on undo', () => {
    const playlist = makePlaylist(4);
    const s0 = createRankingSession(playlist);
    // Matchup: track:1 (challenger) vs track:0 (incumbent)
    const afterRemove = removeMatchupTrack(s0, 'challenger');

    expect(afterRemove.playlist.tracks.map((t) => t.id)).toEqual([
      'track:0',
      'track:2',
      'track:3',
    ]);
    expect(afterRemove.status).toBe('in_progress');
    expect(getCurrentMatchup(afterRemove)?.challenger.id).toBe('track:2');
    expect(getCurrentMatchup(afterRemove)?.incumbent.id).toBe('track:0');

    // Undo restores track:1 at exact matchup
    const undone = undoLastComparison(afterRemove);
    expect(undone.playlist.tracks.map((t) => t.id)).toEqual([
      'track:0',
      'track:1',
      'track:2',
      'track:3',
    ]);
    expect(getCurrentMatchup(undone)?.challenger.id).toBe('track:1');
    expect(getCurrentMatchup(undone)?.incumbent.id).toBe('track:0');
  });

  it('completes session when removing the final challenger and restores on undo', () => {
    const playlist = makePlaylist(2);
    const s0 = createRankingSession(playlist);
    const afterRemove = removeMatchupTrack(s0, 'challenger');

    expect(afterRemove.status).toBe('completed');
    expect(getRankedTracks(afterRemove).map((t) => t.id)).toEqual(['track:0']);

    const undone = undoLastComparison(afterRemove);
    expect(undone.status).toBe('in_progress');
    expect(getCurrentMatchup(undone)?.challenger.id).toBe('track:1');
  });

  it('removes incumbent when it is the only placed track and restores on undo', () => {
    const playlist = makePlaylist(3);
    const s0 = createRankingSession(playlist);
    // rankedIds = [track:0], challenger = track:1 -> remove incumbent track:0
    const afterRemove = removeMatchupTrack(s0, 'incumbent');

    expect(afterRemove.status).toBe('in_progress');
    expect(afterRemove.rankedIds).toEqual(['track:1']);
    expect(getCurrentMatchup(afterRemove)?.challenger.id).toBe('track:2');
    expect(getCurrentMatchup(afterRemove)?.incumbent.id).toBe('track:1');

    const undone = undoLastComparison(afterRemove);
    expect(undone.rankedIds).toEqual(['track:0']);
    expect(undone.playlist.tracks.map((t) => t.id)).toEqual([
      'track:0',
      'track:1',
      'track:2',
    ]);
    expect(getCurrentMatchup(undone)?.challenger.id).toBe('track:1');
    expect(getCurrentMatchup(undone)?.incumbent.id).toBe('track:0');
  });

  it('removes incumbent mid-binary-search (both shrinking range and converging) with exact undo', () => {
    const playlist = makePlaylist(5);
    let s = createRankingSession(playlist);
    // Place track:1 above track:0 -> ranked [1, 0]
    s = submitComparison(s, 'challenger');
    // Place track:2 below track:1 and below track:0 -> ranked [1, 0, 2]
    s = submitComparison(s, 'incumbent'); // vs track:0 (mid=1) -> low=2, high=2 -> [1, 0, 2]
    expect(s.rankedIds).toEqual(['track:1', 'track:0', 'track:2']);
    expect(getCurrentMatchup(s)?.challenger.id).toBe('track:3');
    expect(getCurrentMatchup(s)?.incumbent.id).toBe('track:0'); // low=0, high=3, mid=1

    // Remove incumbent track:0 while high - low >= 2 -> range shrinks to [0, 2)
    const afterMidRemove = removeMatchupTrack(s, 'incumbent');
    expect(afterMidRemove.rankedIds).toEqual(['track:1', 'track:2']);
    expect(afterMidRemove.low).toBe(0);
    expect(afterMidRemove.high).toBe(2);
    expect(getCurrentMatchup(afterMidRemove)?.challenger.id).toBe('track:3');

    // Undo restores exact mid-search state
    const restoredMid = undoLastComparison(afterMidRemove);
    expect(restoredMid.rankedIds).toEqual(['track:1', 'track:0', 'track:2']);
    expect(restoredMid.low).toBe(0);
    expect(restoredMid.high).toBe(3);
    expect(getCurrentMatchup(restoredMid)?.incumbent.id).toBe('track:0');

    // Now test convergence: narrow track:3 to [0, 1) against track:1, then remove incumbent track:1
    const narrowed = submitComparison(s, 'challenger'); // low=0, high=1, incumbent = track:1
    expect(narrowed.low).toBe(0);
    expect(narrowed.high).toBe(1);
    const converged = removeMatchupTrack(narrowed, 'incumbent');
    expect(converged.rankedIds).toEqual(['track:3', 'track:0', 'track:2']);
    expect(getCurrentMatchup(converged)?.challenger.id).toBe('track:4');

    const restoredNarrow = undoLastComparison(converged);
    expect(restoredNarrow.rankedIds).toEqual(['track:1', 'track:0', 'track:2']);
    expect(restoredNarrow.low).toBe(0);
    expect(restoredNarrow.high).toBe(1);
    expect(getCurrentMatchup(restoredNarrow)?.challenger.id).toBe('track:3');
    expect(getCurrentMatchup(restoredNarrow)?.incumbent.id).toBe('track:1');
  });

  it('removes a track from completed and ended-early lists and restores on undo', () => {
    const playlist = makePlaylist(4);
    let s = createRankingSession(playlist);
    s = submitComparison(s, 'challenger'); // ranked: [track:1, track:0], nextIndex: 2

    // Ended-early partial session
    const partial = finishSessionEarly(s);
    const partialAfterRemove = removeRankedTrack(partial, 'track:1');
    expect(getRankedTracks(partialAfterRemove).map((t) => t.id)).toEqual([
      'track:0',
    ]);
    expect(partialAfterRemove.endedEarly).toBe(true);
    // Resuming after removing from partial still yields a valid matchup
    const resumed = resumeEarlySession(partialAfterRemove);
    expect(resumed.status).toBe('in_progress');
    expect(getCurrentMatchup(resumed)?.challenger.id).toBe('track:2');
    expect(getCurrentMatchup(resumed)?.incumbent.id).toBe('track:0');

    // Undo restores partial session cleanly
    const partialUndone = undoLastComparison(partialAfterRemove);
    expect(partialUndone.status).toBe('completed');
    expect(partialUndone.endedEarly).toBe(true);
    expect(getRankedTracks(partialUndone).map((t) => t.id)).toEqual([
      'track:1',
      'track:0',
    ]);

    // Cannot remove the last remaining ranked track
    expect(removeRankedTrack(partialAfterRemove, 'track:0')).toBe(
      partialAfterRemove,
    );
  });
});
