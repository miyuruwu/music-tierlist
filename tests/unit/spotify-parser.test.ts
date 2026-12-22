import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  assertSpotifyApiUrl,
  ingestPlaylist,
  parsePlaylistUrl,
} from '@/lib/ingestion';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests', 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function makeEmbedHtmlWithTracks(
  count: number,
  extraEntityProps: Record<string, unknown> = {},
): string {
  const trackList = Array.from({ length: count }, (_, idx) => ({
    uri: `spotify:track:trackId${String(idx + 1).padStart(4, '0')}`,
    title: `Track ${idx + 1}`,
    subtitle: `Artist ${idx + 1}`,
    duration: 180_000 + idx * 1000,
    audioPreview: null,
  }));

  const nextData = {
    props: {
      pageProps: {
        state: {
          data: {
            entity: {
              type: 'playlist',
              name: 'Test Playlist',
              subtitle: 'Tester',
              trackList,
              ...extraEntityProps,
            },
          },
        },
      },
    },
  };

  return `<!DOCTYPE html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
}

describe('Spotify URL validation & SSRF guards', () => {
  it('accepts standard, intl-prefixed, query-param, and spotify: URI forms', () => {
    const p1 = parsePlaylistUrl(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123',
    );
    expect(p1).toEqual({
      source: 'spotify',
      playlistId: '37i9dQZF1DXcBWIGoYBM5M',
      canonicalUrl: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      originalUrl:
        'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc123',
    });

    const p2 = parsePlaylistUrl(
      'https://open.spotify.com/intl-de/playlist/37i9dQZF1DXcBWIGoYBM5M',
    );
    expect(p2.source).toBe('spotify');
    if (p2.source === 'spotify') {
      expect(p2.playlistId).toBe('37i9dQZF1DXcBWIGoYBM5M');
    }

    const p3 = parsePlaylistUrl('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
    expect(p3.source).toBe('spotify');
    if (p3.source === 'spotify') {
      expect(p3.playlistId).toBe('37i9dQZF1DXcBWIGoYBM5M');
    }
  });

  it('rejects non-playlist Spotify URLs with UNSUPPORTED_URL without fetching', async () => {
    const fetcher = vi.fn();
    for (const url of [
      'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
      'https://open.spotify.com/album/1ATL5GLyefJaxhQzSPVrLX',
      'https://open.spotify.com/artist/4Z8W4fKeB5YxbusRsdQVPb',
      'https://open.spotify.com/user/spotify',
      'spotify:track:4uLU6hMCjMI75M1A2tKUQC',
    ]) {
      const res = await ingestPlaylist(url, { fetcher });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('UNSUPPORTED_URL');
      }
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects empty, unknown hosts, invalid schemes, and malformed IDs with INVALID_URL without fetching', async () => {
    const fetcher = vi.fn();
    for (const url of [
      '',
      '   ',
      'not-a-url',
      'javascript:alert(1)',
      'http://127.0.0.1:8080/playlist/37i9dQZF1DXcBWIGoYBM5M',
      'https://evil.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      'https://open.spotify.com/playlist/bad-id-with-dash',
      'https://open.spotify.com/playlist/',
    ]) {
      const res = await ingestPlaylist(url, { fetcher });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_URL');
      }
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('enforces strict https://api.spotify.com/ origin on pagination next URLs', () => {
    expect(
      assertSpotifyApiUrl(
        'https://api.spotify.com/v1/playlists/abc/tracks?offset=100&limit=100',
      ),
    ).toContain('https://api.spotify.com/');

    expect(() =>
      assertSpotifyApiUrl('https://evil.com/v1/playlists/abc/tracks'),
    ).toThrow(/invalid pagination URL/i);
    expect(() =>
      assertSpotifyApiUrl('http://api.spotify.com/v1/playlists/abc/tracks'),
    ).toThrow();
    expect(() =>
      assertSpotifyApiUrl('https://api.spotify.com.evil.com/v1/tracks'),
    ).toThrow();
  });
});

describe('Spotify playlist ingestion', () => {
  it('parses zero-key embed HTML fixture, disambiguates duplicates, and sanitizes unsafe URLs', async () => {
    const embedHtml = readFixture('spotify-embed.html');
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/embed/playlist/')) {
        return new Response(embedHtml, { status: 200 });
      }
      if (url.includes('open.spotify.com/playlist/')) {
        return new Response('<html><meta name="music:song_count" content="4"></html>', {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      { fetcher },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.playlist.source).toBe('spotify');
    expect(res.playlist.title).toBe('Late Night Coding');
    expect(res.playlist.ownerName).toBe('Ada Lovelace');
    expect(res.playlist.artworkUrl).toBe(
      'https://i.scdn.co/image/ab67706f00000003large',
    );
    expect(res.playlist.tracks).toHaveLength(4);

    // Track 0
    expect(res.playlist.tracks[0]).toMatchObject({
      id: 'spotify:4uLU6hMCjMI75M1A2tKUQC',
      externalId: '4uLU6hMCjMI75M1A2tKUQC',
      title: 'Midnight City',
      artist: 'M83',
      previewUrl: 'https://p.scdn.co/mp3-preview/midnight-city-preview',
      embedUrl: 'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC',
      externalUrl: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
      durationMs: 243000,
      originalIndex: 0,
    });

    // Track 1: missing previewUrl
    expect(res.playlist.tracks[1].previewUrl).toBeNull();

    // Track 2: duplicate ID disambiguated & unsafe javascript:/data: URLs sanitized
    expect(res.playlist.tracks[2].id).toBe('spotify:4uLU6hMCjMI75M1A2tKUQC#2');
    expect(res.playlist.tracks[2].externalId).toBe('4uLU6hMCjMI75M1A2tKUQC');
    expect(res.playlist.tracks[2].previewUrl).toBeNull();
    // Unsafe data: coverArt falls back to playlist artwork
    expect(res.playlist.tracks[2].artworkUrl).toBe(
      'https://i.scdn.co/image/ab67706f00000003large',
    );

    // Track 3: empty subtitle falls back to Unknown Artist
    expect(res.playlist.tracks[3].artist).toBe('Unknown Artist');
  });

  it('paginates >100 tracks in Path B via anonymous web player token without dropping tracks', async () => {
    const embed100Html = makeEmbedHtmlWithTracks(100);
    const page1 = readFixture('spotify-api-page1.json');
    const page2 = readFixture('spotify-api-page2.json');

    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/embed/playlist/')) {
        return new Response(embed100Html, { status: 200 });
      }
      if (url.includes('/get_access_token')) {
        return new Response(JSON.stringify({ accessToken: 'anon-token-123' }), {
          status: 200,
        });
      }
      if (url.includes('offset=0')) {
        return new Response(page1, { status: 200 });
      }
      if (url.includes('offset=100')) {
        return new Response(page2, { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      { fetcher },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // 99 valid from page1 (1 null tombstone skipped) + 25 valid from page2 = 124
    expect(res.playlist.tracks).toHaveLength(124);
    expect(new Set(res.playlist.tracks.map((t) => t.id)).size).toBe(124);
    expect(res.playlist.tracks[0].id).toBe('spotify:spTrack001AbCdEf');
    expect(res.playlist.tracks[10].id).toBe('spotify:spTrack001AbCdEf#10');
    expect(res.playlist.tracks[123].artist).toBe('Unknown Artist');
    expect(res.playlist.tracks[122].artist).toBe('Artist 123, Feat 123');
    expect(res.playlist.tracks.map((t) => t.originalIndex)).toEqual(
      Array.from({ length: 124 }, (_, i) => i),
    );
  });

  it('fails explicitly with TRUNCATED_PLAYLIST when >=100 embed tracks cannot paginate', async () => {
    const embed100Html = makeEmbedHtmlWithTracks(100);
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/embed/playlist/')) {
        return new Response(embed100Html, { status: 200 });
      }
      if (url.includes('/get_access_token')) {
        return new Response(JSON.stringify({}), { status: 401 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      { fetcher },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('TRUNCATED_PLAYLIST');
    }
  });

  it('ingests full >100-track playlist via Official API (Path A) and rejects SSRF next URLs', async () => {
    const page1 = readFixture('spotify-api-page1.json');
    const page2 = readFixture('spotify-api-page2.json');

    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://accounts.spotify.com/api/token') {
        return new Response(JSON.stringify({ access_token: 'bearer-xyz' }), {
          status: 200,
        });
      }
      if (url.includes('/v1/playlists/37i9dQZF1DXcBWIGoYBM5M?fields=')) {
        return new Response(
          JSON.stringify({
            id: '37i9dQZF1DXcBWIGoYBM5M',
            name: 'API Playlist',
            description: 'Official API description',
            owner: { display_name: 'Spotify' },
            images: [{ url: 'https://i.scdn.co/image/api-cover', width: 640, height: 640 }],
            external_urls: {
              spotify: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('offset=0')) {
        return new Response(page1, { status: 200 });
      }
      if (url.includes('offset=100')) {
        return new Response(page2, { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      {
        fetcher,
        spotifyCredentials: { clientId: 'cid', clientSecret: 'csec' },
      },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.playlist.title).toBe('API Playlist');
    expect(res.playlist.tracks).toHaveLength(124);

    // Verify SSRF guard rejects non-Spotify next URL without sending Bearer token
    const ssrfFetcherMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://accounts.spotify.com/api/token') {
        return new Response(JSON.stringify({ access_token: 'secret-bearer' }), {
          status: 200,
        });
      }
      if (url.includes('?fields=')) {
        return new Response(JSON.stringify({ name: 'SSRF Test', images: [] }), {
          status: 200,
        });
      }
      if (url.includes('offset=0')) {
        return new Response(
          JSON.stringify({
            items: [{ track: { id: 't1', name: 'Song 1', artists: [{ name: 'A' }] } }],
            next: 'https://attacker.example.com/steal-token',
          }),
          { status: 200 },
        );
      }
      throw new Error(`SSRF fetch attempted to ${url}`);
    });

    const ssrfRes = await ingestPlaylist(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      {
        fetcher: ssrfFetcherMock as typeof fetch,
        spotifyCredentials: { clientId: 'cid', clientSecret: 'csec' },
      },
    );
    expect(ssrfRes.ok).toBe(false);
    if (!ssrfRes.ok) {
      expect(ssrfRes.error.code).toBe('PARSE_ERROR');
    }
    expect(
      ssrfFetcherMock.mock.calls.some(([u]) =>
        String(u).includes('attacker.example.com'),
      ),
    ).toBe(false);
  });

  it('falls back from Path A 403/404 to Path B public embed', async () => {
    const embedHtml = readFixture('spotify-embed.html');
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://accounts.spotify.com/api/token') {
        return new Response(JSON.stringify({ access_token: 'bearer-xyz' }), {
          status: 200,
        });
      }
      if (url.startsWith('https://api.spotify.com/')) {
        return new Response(JSON.stringify({ error: { status: 404 } }), {
          status: 404,
        });
      }
      if (url.includes('/embed/playlist/')) {
        return new Response(embedHtml, { status: 200 });
      }
      if (url.includes('open.spotify.com/playlist/')) {
        return new Response('', { status: 404 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      {
        fetcher,
        spotifyCredentials: { clientId: 'cid', clientSecret: 'csec' },
      },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.playlist.tracks).toHaveLength(4);
    }
  });

  it('maps 404/403, 429, 500/timeout, empty playlist, and malformed HTML cleanly', async () => {
    const url = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';

    // 404 -> PRIVATE_OR_UNAVAILABLE
    const r404 = await ingestPlaylist(url, {
      fetcher: (async () => new Response('', { status: 404 })) as typeof fetch,
    });
    expect(r404.ok).toBe(false);
    if (!r404.ok) expect(r404.error.code).toBe('PRIVATE_OR_UNAVAILABLE');

    // 429 -> RATE_LIMITED
    const r429 = await ingestPlaylist(url, {
      fetcher: (async () => new Response('', { status: 429 })) as typeof fetch,
    });
    expect(r429.ok).toBe(false);
    if (!r429.ok) expect(r429.error.code).toBe('RATE_LIMITED');

    // 500 -> NETWORK_ERROR
    const r500 = await ingestPlaylist(url, {
      fetcher: (async () => new Response('', { status: 500 })) as typeof fetch,
    });
    expect(r500.ok).toBe(false);
    if (!r500.ok) expect(r500.error.code).toBe('NETWORK_ERROR');

    // Rejected fetch -> NETWORK_ERROR
    const rNet = await ingestPlaylist(url, {
      fetcher: (async () => {
        throw new Error('ECONNRESET');
      }) as typeof fetch,
    });
    expect(rNet.ok).toBe(false);
    if (!rNet.ok) expect(rNet.error.code).toBe('NETWORK_ERROR');

    // Empty playlist -> EMPTY_PLAYLIST
    const emptyHtml = makeEmbedHtmlWithTracks(0);
    const rEmpty = await ingestPlaylist(url, {
      fetcher: (async () => new Response(emptyHtml, { status: 200 })) as typeof fetch,
    });
    expect(rEmpty.ok).toBe(false);
    if (!rEmpty.ok) expect(rEmpty.error.code).toBe('EMPTY_PLAYLIST');

    // Malformed HTML -> PARSE_ERROR
    const rParse = await ingestPlaylist(url, {
      fetcher: (async () =>
        new Response('<html><body>No data</body></html>', {
          status: 200,
        })) as typeof fetch,
    });
    expect(rParse.ok).toBe(false);
    if (!rParse.ok) expect(rParse.error.code).toBe('PARSE_ERROR');

    // Timeout -> NETWORK_ERROR
    const rTimeout = await ingestPlaylist(url, {
      timeoutMs: 15,
      fetcher: ((_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        })) as typeof fetch,
    });
    expect(rTimeout.ok).toBe(false);
    if (!rTimeout.ok) expect(rTimeout.error.code).toBe('NETWORK_ERROR');
  });
});
