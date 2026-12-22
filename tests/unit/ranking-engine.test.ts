import { describe, expect, it } from 'vitest';
import {
  createRankingSession,
  finishSessionEarly,
  getCurrentMatchup,
  getRankedTracks,
  getRankingProgress,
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
});
