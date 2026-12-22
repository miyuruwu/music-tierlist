import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/playlist/route';
import { GET as GET_TRACK_META } from '@/app/api/track-meta/route';
import { parseSpotifyTrackEmbedHtml } from '@/lib/ingestion/spotifyTrackMeta';
import { SlidingWindowRateLimiter } from '@/lib/server/rateLimit';
import type { PlaylistApiResponse } from '@/lib/types';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests', 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function makeJsonRequest(body: unknown): Request {
  return new Request('http://localhost:3000/api/playlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('POST /api/playlist route handler', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns 200 with PlaylistApiResponse for a valid Spotify playlist', async () => {
    const embedHtml = readFixture('spotify-embed.html');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/embed/playlist/')) {
          return new Response(embedHtml, { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const res = await POST(
      makeJsonRequest({
        url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as PlaylistApiResponse;
    expect(json.ok).toBe(true);
    if (json.ok) {
      expect(json.playlist.source).toBe('spotify');
      expect(json.playlist.tracks).toHaveLength(4);
    }
  });

  it('returns 200 with all >100 tracks for a valid YouTube Music playlist', async () => {
    const ytHtml = readFixture('youtube-initial.html');
    const ytCont = readFixture('youtube-continuation.json');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/playlist?list=')) {
          return new Response(ytHtml, { status: 200 });
        }
        if (url.includes('/youtubei/v1/browse')) {
          return new Response(ytCont, { status: 200 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }),
    );

    const res = await POST(
      makeJsonRequest({
        url: 'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
      }),
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as PlaylistApiResponse;
    expect(json.ok).toBe(true);
    if (json.ok) {
      expect(json.playlist.source).toBe('youtube');
      expect(json.playlist.tracks).toHaveLength(125);
    }
  });

  it('returns 400 INVALID_URL / UNSUPPORTED_URL for malformed bodies and bad URLs', async () => {
    // Malformed JSON
    const badJsonRes = await POST(makeJsonRequest('{not-valid-json'));
    expect(badJsonRes.status).toBe(400);
    const badJsonBody = (await badJsonRes.json()) as PlaylistApiResponse;
    expect(badJsonBody.ok).toBe(false);
    if (!badJsonBody.ok) expect(badJsonBody.error.code).toBe('INVALID_URL');

    // Empty url string
    const emptyRes = await POST(makeJsonRequest({ url: '   ' }));
    expect(emptyRes.status).toBe(400);

    // Unsupported track URL
    const unsupportedRes = await POST(
      makeJsonRequest({
        url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
      }),
    );
    expect(unsupportedRes.status).toBe(400);
    const unsupportedBody = (await unsupportedRes.json()) as PlaylistApiResponse;
    expect(unsupportedBody.ok).toBe(false);
    if (!unsupportedBody.ok) {
      expect(unsupportedBody.error.code).toBe('UNSUPPORTED_URL');
    }
  });

  it('maps 404 PRIVATE_OR_UNAVAILABLE, 422 EMPTY/TRUNCATED, 429 RATE_LIMITED, 502 PARSE_ERROR, and 504 NETWORK_ERROR', async () => {
    const spotifyUrl = 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';

    // 404 -> 404 PRIVATE_OR_UNAVAILABLE
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 404 })),
    );
    const r404 = await POST(makeJsonRequest({ url: spotifyUrl }));
    expect(r404.status).toBe(404);
    expect(((await r404.json()) as { ok: false; error: { code: string } }).error.code).toBe(
      'PRIVATE_OR_UNAVAILABLE',
    );

    // Empty -> 422 EMPTY_PLAYLIST
    const emptyHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            state: {
              data: { entity: { name: 'Empty', trackList: [] } },
            },
          },
        },
      },
    )}</script></body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(emptyHtml, { status: 200 })),
    );
    const rEmpty = await POST(makeJsonRequest({ url: spotifyUrl }));
    expect(rEmpty.status).toBe(422);
    expect(((await rEmpty.json()) as { ok: false; error: { code: string } }).error.code).toBe(
      'EMPTY_PLAYLIST',
    );

    // Truncated >=100 embed tracks without token -> 422 TRUNCATED_PLAYLIST
    const truncTracks = Array.from({ length: 100 }, (_, i) => ({
      uri: `spotify:track:tr${i}`,
      title: `Track ${i}`,
      subtitle: 'Artist',
    }));
    const truncHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            state: {
              data: { entity: { name: 'Big', trackList: truncTracks } },
            },
          },
        },
      },
    )}</script></body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/embed/playlist/')) {
          return new Response(truncHtml, { status: 200 });
        }
        return new Response('', { status: 401 });
      }),
    );
    const rTrunc = await POST(makeJsonRequest({ url: spotifyUrl }));
    expect(rTrunc.status).toBe(422);
    expect(((await rTrunc.json()) as { ok: false; error: { code: string } }).error.code).toBe(
      'TRUNCATED_PLAYLIST',
    );

    // 429 -> 429 RATE_LIMITED
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 429 })),
    );
    const r429 = await POST(makeJsonRequest({ url: spotifyUrl }));
    expect(r429.status).toBe(429);

    // Malformed HTML -> 502 PARSE_ERROR
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>bad</html>', { status: 200 })),
    );
    const rParse = await POST(makeJsonRequest({ url: spotifyUrl }));
    expect(rParse.status).toBe(502);

    // Network rejection -> 504 NETWORK_ERROR
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    const rNet = await POST(makeJsonRequest({ url: spotifyUrl }));
    expect(rNet.status).toBe(504);

    // Oversized body -> 413
    const hugeBody = JSON.stringify({ url: 'https://open.spotify.com/playlist/' + 'a'.repeat(5000) });
    const rHuge = await POST(makeJsonRequest(hugeBody));
    expect(rHuge.status).toBe(413);

    // Cross-origin Origin header -> 403
    const crossOriginReq = new Request('http://localhost:3000/api/playlist', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
      },
      body: JSON.stringify({ url: spotifyUrl }),
    });
    const rCross = await POST(crossOriginReq);
    expect(rCross.status).toBe(403);
  });
});

describe('GET /api/track-meta and parseSpotifyTrackEmbedHtml', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('extracts visualIdentity.image, audioPreview.url, and duration from Spotify track embed HTML', () => {
    const html = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  duration: 113333,
                  audioPreview: {
                    url: 'https://p.scdn.co/mp3-preview/sample123',
                  },
                  visualIdentity: {
                    image: [
                      {
                        url: 'https://image-cdn-ak.spotifycdn.com/image/small',
                        maxWidth: 64,
                        maxHeight: 64,
                      },
                      {
                        url: 'https://image-cdn-ak.spotifycdn.com/image/large',
                        maxWidth: 640,
                        maxHeight: 640,
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    )}</script></body></html>`;

    const meta = parseSpotifyTrackEmbedHtml(html);
    expect(meta).toEqual({
      artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/large',
      previewUrl: 'https://p.scdn.co/mp3-preview/sample123',
      durationMs: 113333,
    });
  });

  it('returns 400 for invalid spotifyId and 200 with metadata for valid spotifyId', async () => {
    const badRes = await GET_TRACK_META(
      new Request('http://localhost:3000/api/track-meta?spotifyId=bad!'),
    );
    expect(badRes.status).toBe(400);

    const embedHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  duration: 215000,
                  audioPreview: {
                    url: 'https://p.scdn.co/mp3-preview/abc999',
                  },
                  visualIdentity: {
                    image: [
                      {
                        url: 'https://image-cdn-ak.spotifycdn.com/image/cover640',
                        maxWidth: 640,
                        maxHeight: 640,
                      },
                    ],
                  },
                },
              },
            },
          },
        },
      },
    )}</script></body></html>`;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/embed/track/0w5CRIokPrQAAq7OdIKesr')) {
          return new Response(embedHtml, { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const okRes = await GET_TRACK_META(
      new Request(
        'http://localhost:3000/api/track-meta?spotifyId=0w5CRIokPrQAAq7OdIKesr',
      ),
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      ok: boolean;
      meta: {
        artworkUrl: string | null;
        previewUrl: string | null;
        durationMs: number | null;
      };
    };
    expect(body.ok).toBe(true);
    expect(body.meta).toEqual({
      artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/cover640',
      previewUrl: 'https://p.scdn.co/mp3-preview/abc999',
      durationMs: 215000,
    });
  });

  it('uses Upstash Redis pipeline when configured and falls back cleanly on network errors', async () => {
    const origUrl = process.env.UPSTASH_REDIS_REST_URL;
    const origToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.UPSTASH_REDIS_REST_URL = 'https://demo.upstash.io';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'secret-token';

    try {
      const limiter = new SlidingWindowRateLimiter('test', 2, 60_000);

      // Upstash responds count=3 (> max 2) -> rate limited
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(
            JSON.stringify([{ result: 3 }, { result: 1 }, { result: 45_000 }]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
      );
      const blocked = await limiter.check('1.2.3.4');
      expect(blocked).toEqual({
        allowed: false,
        retryAfterSec: 45,
        backend: 'upstash',
      });

      // Upstash network failure -> gracefully falls back to memory limiter
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new Error('redis unreachable');
        }),
      );
      const fallback = await limiter.check('1.2.3.4');
      expect(fallback.allowed).toBe(true);
      expect(fallback.backend).toBe('memory');
    } finally {
      if (origUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
      else process.env.UPSTASH_REDIS_REST_URL = origUrl;
      if (origToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
      else process.env.UPSTASH_REDIS_REST_TOKEN = origToken;
    }
  });
});
