import { describe, expect, it } from 'vitest';
import {
  countDuplicateTracks,
  deduplicatePlaylist,
  deduplicateTracks,
  findPossibleDuplicate,
} from '@/lib/playlist/dedupe';
import type { Playlist, Track } from '@/lib/types';

function makeTrack(index: number, overrides?: Partial<Track>): Track {
  return {
    id: `track:${index}`,
    source: 'spotify',
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    artworkUrl: null,
    previewUrl: null,
    embedUrl: null,
    externalUrl: null,
    durationMs: null,
    originalIndex: index,
    ...overrides,
  };
}

describe('playlist deduplication utility', () => {
  it('removes exact duplicates by externalId and merges missing metadata', () => {
    const first = makeTrack(0, {
      id: 'spotify:abc',
      externalId: 'abc',
      title: 'Brave Shine',
      artist: 'Aimer',
      artworkUrl: null,
    });
    const dup = makeTrack(1, {
      id: 'spotify:abc#1',
      externalId: 'abc',
      title: 'Brave Shine',
      artist: 'Aimer',
      artworkUrl: 'https://i.scdn.co/image/art.jpg',
      previewUrl: 'https://p.scdn.co/mp3-preview/prev',
    });
    const unique = makeTrack(2, {
      id: 'spotify:def',
      externalId: 'def',
      title: 'crossing field',
      artist: 'LiSA',
    });

    const result = deduplicateTracks([first, dup, unique]);
    expect(result.removedCount).toBe(1);
    expect(result.tracks).toHaveLength(2);
    expect(result.tracks[0].id).toBe('spotify:abc');
    expect(result.tracks[0].artworkUrl).toBe('https://i.scdn.co/image/art.jpg');
    expect(result.tracks[0].previewUrl).toBe(
      'https://p.scdn.co/mp3-preview/prev',
    );
    expect(result.tracks[1].id).toBe('spotify:def');
  });

  it('removes exact duplicates by normalized title + artist (case and whitespace)', () => {
    const tracks = [
      makeTrack(0, { title: 'Plastic Love', artist: 'Mariya Takeuchi' }),
      makeTrack(1, { title: '  plastic   love ', artist: 'MARIYA TAKEUCHI' }),
      makeTrack(2, { title: 'Plastic Love', artist: 'Cover Band' }),
    ];

    const result = deduplicateTracks(tracks);
    expect(result.removedCount).toBe(1);
    expect(result.tracks.map((t) => t.id)).toEqual(['track:0', 'track:2']);
    expect(countDuplicateTracks(tracks)).toBe(1);
  });

  it('returns the same playlist reference when no duplicates exist', () => {
    const playlist: Playlist = {
      id: 'pl:1',
      source: 'manual',
      title: 'Unique Mix',
      artworkUrl: null,
      sourceUrl: '',
      tracks: [makeTrack(0), makeTrack(1)],
    };

    const res = deduplicatePlaylist(playlist);
    expect(res.removedCount).toBe(0);
    expect(res.playlist).toBe(playlist);
  });

  it('detects possible edition-variant duplicates for arena hints', () => {
    const original = makeTrack(0, {
      title: 'Brave Shine',
      artist: 'Aimer',
    });
    const tvSize = makeTrack(1, {
      title: 'Brave Shine (TV Size)',
      artist: 'Aimer',
    });
    const remaster = makeTrack(2, {
      title: 'Brave Shine - Remastered 2023',
      artist: 'Aimer',
    });
    const differentSong = makeTrack(3, {
      title: 'Ref:rain',
      artist: 'Aimer',
    });

    expect(findPossibleDuplicate(tvSize, [original])).toEqual(original);
    expect(findPossibleDuplicate(remaster, [original])).toEqual(original);
    expect(findPossibleDuplicate(differentSong, [original])).toBeNull();
  });
});
