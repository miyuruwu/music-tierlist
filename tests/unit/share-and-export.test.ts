import { describe, expect, it } from 'vitest';
import { parseManualPlaylist } from '@/lib/import/manual';
import {
  buildChallengeUrl,
  decodeSharePayload,
  encodeSharePayload,
  exportAsCsv,
  exportAsJson,
  exportAsMarkdown,
  MAX_SHARE_PAYLOAD_LENGTH,
} from '@/lib/share/export';
import type { Playlist, Track } from '@/lib/types';

function makeTrack(index: number, overrides?: Partial<Track>): Track {
  return {
    id: `spotify:track-${index}`,
    externalId: `track-${index}`,
    source: 'spotify',
    title: `Song ${index}`,
    artist: `Artist ${index}`,
    artworkUrl: `https://i.scdn.co/image/art-${index}.jpg`,
    previewUrl: null,
    embedUrl: `https://open.spotify.com/embed/track/track-${index}`,
    externalUrl: `https://open.spotify.com/track/track-${index}`,
    durationMs: 200_000,
    originalIndex: index,
    ...overrides,
  };
}

function makeSamplePlaylist(tracks: Track[], overrides?: Partial<Playlist>): Playlist {
  return {
    id: 'spotify:pl-1',
    source: 'spotify',
    title: 'My Top Jams 🎧',
    ownerName: 'Yuuki',
    artworkUrl: 'https://i.scdn.co/image/cover.jpg',
    sourceUrl: 'https://open.spotify.com/playlist/pl-1',
    tracks,
    ...overrides,
  };
}

describe('exports (Markdown, RFC-4180 CSV, JSON) and challenge URL', () => {
  it('exports Markdown with rankings and sanitizes unsafe URLs', () => {
    const tracks = [
      makeTrack(0, { title: 'First Song', artist: 'Band A' }),
      makeTrack(1, {
        title: 'Second Song',
        artist: 'Band B',
        externalUrl: 'javascript:alert(1)',
      }),
    ];
    const playlist = makeSamplePlaylist(tracks);
    const md = exportAsMarkdown(playlist, tracks);

    expect(md).toContain('# My Top Jams 🎧 — Ranked Top List');
    expect(md).toContain(
      '1. **First Song** — Band A ([Link](https://open.spotify.com/track/track-0))',
    );
    expect(md).toContain('2. **Second Song** — Band B');
    expect(md).not.toContain('javascript:');
  });

  it('exports RFC-4180 CSV properly escaping commas, quotes, and newlines', () => {
    const tracks = [
      makeTrack(0, {
        title: 'Hello, "World"',
        artist: 'Line1\nLine2',
        originalIndex: 3,
        externalUrl: 'https://open.spotify.com/track/abc',
      }),
    ];
    const csv = exportAsCsv(tracks);
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe(
      'rank,title,artist,source,original_position,external_url',
    );
    expect(csv).toContain('"Hello, ""World"""');
    expect(csv).toContain('"Line1\nLine2"');
    expect(csv).toContain(',spotify,4,https://open.spotify.com/track/abc');
  });

  it('exports valid JSON containing playlist metadata and ranked tracks', () => {
    const tracks = [makeTrack(0), makeTrack(1)];
    const playlist = makeSamplePlaylist(tracks);
    const parsed = JSON.parse(exportAsJson(playlist, [tracks[1], tracks[0]]));

    expect(parsed.version).toBe(1);
    expect(parsed.playlist.title).toBe('My Top Jams 🎧');
    expect(parsed.rankedTracks).toHaveLength(2);
    expect(parsed.rankedTracks[0]).toMatchObject({
      rank: 1,
      id: 'spotify:track-1',
      title: 'Song 1',
    });
    expect(parsed.rankedTracks[1]).toMatchObject({
      rank: 2,
      id: 'spotify:track-0',
      title: 'Song 0',
    });
  });

  it('builds challenge URLs preserving base URL and stripping hashes', () => {
    const url = buildChallengeUrl(
      'https://ranker.example.com/?foo=bar#share=old',
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    );
    const parsed = new URL(url);
    expect(parsed.hash).toBe('');
    expect(parsed.searchParams.get('foo')).toBe('bar');
    expect(parsed.searchParams.get('playlist')).toBe(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    );
  });
});

describe('share payload encoding & decoding', () => {
  it('round-trips UTF-8, emojis, and non-ASCII track metadata losslessly', () => {
    const tracks = [
      makeTrack(0, {
        title: 'Automatic 🎵🔥',
        artist: '宇多田ヒカル',
      }),
      makeTrack(1, {
        title: 'Café Müller — Перемен',
        artist: 'Кино & Pina',
      }),
    ];
    const playlist = makeSamplePlaylist(tracks, {
      title: '日本語 & Emoji Playlist ✨',
    });

    const encoded = encodeSharePayload(playlist, tracks);
    expect(encoded.urlTooLong).toBe(false);
    expect(encoded.payload.length).toBeGreaterThan(0);
    expect(encoded.payload.length).toBeLessThanOrEqual(MAX_SHARE_PAYLOAD_LENGTH);

    const decoded = decodeSharePayload(`#share=${encoded.payload}`);
    expect(decoded).toEqual({
      v: 1,
      title: '日本語 & Emoji Playlist ✨',
      source: 'spotify',
      sourceUrl: 'https://open.spotify.com/playlist/pl-1',
      tracks: [
        {
          t: 'Automatic 🎵🔥',
          a: '宇多田ヒカル',
          u: 'https://open.spotify.com/track/track-0',
          img: 'https://i.scdn.co/image/art-0.jpg',
        },
        {
          t: 'Café Müller — Перемен',
          a: 'Кино & Pina',
          u: 'https://open.spotify.com/track/track-1',
          img: 'https://i.scdn.co/image/art-1.jpg',
        },
      ],
    });
  });

  it('strips optional img and u fields when full payload exceeds 8,000 chars', () => {
    const tracks = Array.from({ length: 45 }, (_, i) =>
      makeTrack(i, {
        title: `Track ${i}`,
        artist: `Artist ${i}`,
        artworkUrl: `https://i.scdn.co/image/${'a'.repeat(120)}-${i}.jpg`,
        externalUrl: `https://open.spotify.com/track/${'b'.repeat(120)}-${i}`,
      }),
    );
    const playlist = makeSamplePlaylist(tracks);

    const encoded = encodeSharePayload(playlist, tracks);
    expect(encoded.urlTooLong).toBe(false);
    expect(encoded.payload.length).toBeLessThanOrEqual(MAX_SHARE_PAYLOAD_LENGTH);

    const decoded = decodeSharePayload(`#share=${encoded.payload}`);
    expect(decoded).not.toBeNull();
    expect(decoded?.tracks).toHaveLength(45);
    expect(decoded?.tracks[0].u).toBeUndefined();
    expect(decoded?.tracks[0].img).toBeUndefined();
  });

  it('sets urlTooLong: true when even stripped payload exceeds 8,000 chars', () => {
    const tracks = Array.from({ length: 300 }, (_, i) =>
      makeTrack(i, {
        title: `Very Long Track Title Number ${i} With Extra Words`,
        artist: `Some Long Artist Name ${i}`,
      }),
    );
    const playlist = makeSamplePlaylist(tracks);

    const encoded = encodeSharePayload(playlist, tracks);
    expect(encoded.urlTooLong).toBe(true);
    expect(encoded.payload).toBe('');
  });

  it('sanitizes unsafe URL schemes in decoded payloads and rejects corrupt hashes', () => {
    const malicious = {
      v: 1,
      title: 'XSS Test',
      source: 'manual',
      sourceUrl: 'javascript:alert(1)',
      tracks: [
        {
          t: 'Song',
          a: 'Artist',
          u: 'javascript:evil()',
          img: 'data:text/html,<script>alert(1)</script>',
        },
        {
          t: 'Safe Song',
          a: 'Safe Artist',
          u: 'https://youtube.com/watch?v=123',
          img: 'https://i.ytimg.com/vi/123/hqdefault.jpg',
        },
      ],
    };

    const bytes = new TextEncoder().encode(JSON.stringify(malicious));
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const token = btoa(bin)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');

    const decoded = decodeSharePayload(`#share=${token}`);
    expect(decoded).not.toBeNull();
    expect(decoded?.sourceUrl).toBe('');
    expect(decoded?.tracks[0].u).toBeUndefined();
    expect(decoded?.tracks[0].img).toBeUndefined();
    expect(decoded?.tracks[1].u).toBe('https://youtube.com/watch?v=123');
    expect(decoded?.tracks[1].img).toBe(
      'https://i.ytimg.com/vi/123/hqdefault.jpg',
    );

    expect(decodeSharePayload('')).toBeNull();
    expect(decodeSharePayload('#other=abc')).toBeNull();
    expect(decodeSharePayload('#share=!!!invalid-base64!!!')).toBeNull();
    expect(decodeSharePayload('#share=e30')).toBeNull(); // `{}` missing fields
  });
});

describe('manual import fallback (plain text, CSV, JSON)', () => {
  it('rejects empty or whitespace-only inputs cleanly', () => {
    const res1 = parseManualPlaylist('');
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.error.code).toBe('EMPTY_PLAYLIST');

    const res2 = parseManualPlaylist('   \n\t  ');
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.error.code).toBe('EMPTY_PLAYLIST');
  });

  it('parses plain text Artist - Title and Title-only lines', () => {
    const res = parseManualPlaylist(
      'Daft Punk - Harder, Better, Faster, Stronger\nBohemian Rhapsody\nRadiohead — Paranoid Android',
      { title: 'Late Night Mix' },
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.playlist.source).toBe('manual');
    expect(res.playlist.title).toBe('Late Night Mix');
    expect(res.playlist.tracks).toHaveLength(3);
    expect(res.playlist.tracks[0]).toMatchObject({
      id: 'manual:0',
      artist: 'Daft Punk',
      title: 'Harder, Better, Faster, Stronger',
      originalIndex: 0,
    });
    expect(res.playlist.tracks[1]).toMatchObject({
      id: 'manual:1',
      artist: 'Unknown Artist',
      title: 'Bohemian Rhapsody',
      originalIndex: 1,
    });
    expect(res.playlist.tracks[2]).toMatchObject({
      id: 'manual:2',
      artist: 'Radiohead',
      title: 'Paranoid Android',
      originalIndex: 2,
    });
  });

  it('parses RFC-4180 CSV with headers and exported CSV round-trip', () => {
    const csvInput = [
      'rank,title,artist,source,original_position,external_url',
      '1,"Hello, ""World""",Artist A,spotify,5,https://open.spotify.com/track/1',
      '2,Unsafe Link Track,Artist B,youtube,2,javascript:alert(1)',
    ].join('\r\n');

    const res = parseManualPlaylist(csvInput);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.playlist.source).toBe('manual');
    expect(res.playlist.tracks).toHaveLength(2);
    expect(res.playlist.tracks[0]).toMatchObject({
      id: 'manual:0',
      title: 'Hello, "World"',
      artist: 'Artist A',
      externalUrl: 'https://open.spotify.com/track/1',
      originalIndex: 0,
    });
    expect(res.playlist.tracks[1]).toMatchObject({
      id: 'manual:1',
      title: 'Unsafe Link Track',
      artist: 'Artist B',
      externalUrl: null,
      originalIndex: 1,
    });
  });

  it('parses JSON playlists, disambiguates duplicate IDs, and sanitizes URLs/embeds', () => {
    const jsonInput = JSON.stringify({
      title: 'JSON Backup',
      sourceUrl: 'javascript:alert(1)',
      tracks: [
        {
          id: 'dup-id',
          title: 'Track One',
          artist: 'Artist One',
          artworkUrl: 'https://cdn.example.com/1.jpg',
          previewUrl: 'data:audio/mp3;base64,AAAA',
          embedUrl: 'https://open.spotify.com/embed/track/abc123',
          externalUrl: 'https://open.spotify.com/track/abc123',
        },
        {
          id: 'dup-id',
          title: 'Track Two',
          artist: 'Artist Two',
          artworkUrl: 'javascript:evil()',
          embedUrl: 'https://open.spotify.com/embed/../evil',
          externalUrl: 'https://www.youtube.com/watch?v=xyz',
        },
        {
          title: 'Track Three',
          artist: 'Artist Three',
          embedUrl: 'https://www.youtube.com/embed/xyz',
        },
      ],
    });

    const res = parseManualPlaylist(jsonInput);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.playlist.source).toBe('manual');
    expect(res.playlist.title).toBe('JSON Backup');
    expect(res.playlist.sourceUrl).toBe('');
    expect(res.playlist.tracks).toHaveLength(3);

    const ids = res.playlist.tracks.map((t) => t.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe('dup-id');
    expect(ids[1]).toBe('dup-id#1');
    expect(ids[2]).toBe('manual:2');

    expect(res.playlist.tracks[0].artworkUrl).toBe('https://cdn.example.com/1.jpg');
    expect(res.playlist.tracks[0].previewUrl).toBeNull();
    expect(res.playlist.tracks[0].embedUrl).toBe(
      'https://open.spotify.com/embed/track/abc123',
    );
    expect(res.playlist.tracks[1].artworkUrl).toBeNull();
    expect(res.playlist.tracks[1].embedUrl).toBeNull();
    expect(res.playlist.tracks[2].embedUrl).toBe(
      'https://www.youtube.com/embed/xyz',
    );
    expect(res.playlist.tracks.map((t) => t.originalIndex)).toEqual([0, 1, 2]);
  });

  it('returns PARSE_ERROR on malformed JSON', () => {
    const res = parseManualPlaylist('{ "tracks": [invalid json');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('PARSE_ERROR');
    }
  });
});
