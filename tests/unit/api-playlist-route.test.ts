import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/playlist/route';
import { GET as GET_TRACK_META } from '@/app/api/track-meta/route';
import { parseSpotifyTrackEmbedHtml } from '@/lib/ingestion/spotifyTrackMeta';
import { getClientIp, SlidingWindowRateLimiter } from '@/lib/server/rateLimit';
import { getSiteUrl } from '@/lib/siteUrl';
import type { PlaylistApiResponse } from '@/lib/types';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests', 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function makeJsonRequest(
  body: unknown,
  extraHeaders?: Record<string, string>,
): Request {
  return new Request('http://localhost:3000/api/playlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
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

  it('sets Cache-Control: no-store on /api/playlist success and error responses', async () => {
    const embedHtml = readFixture('spotify-embed.html');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/embed/playlist/')) {
          return new Response(embedHtml, { status: 200 });
        }
        return new Response('', { status: 404 });
      }),
    );

    const okRes = await POST(
      makeJsonRequest(
        { url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M' },
        { 'x-vercel-forwarded-for': '198.51.100.10' },
      ),
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('cache-control')).toBe('no-store');

    const badRes = await POST(
      makeJsonRequest(
        { url: 'not-a-url' },
        { 'x-vercel-forwarded-for': '198.51.100.11' },
      ),
    );
    expect(badRes.status).toBe(400);
    expect(badRes.headers.get('cache-control')).toBe('no-store');

    const crossOriginRes = await POST(
      new Request('http://localhost:3000/api/playlist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.example',
          'x-real-ip': '198.51.100.12',
        },
        body: JSON.stringify({
          url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        }),
      }),
    );
    expect(crossOriginRes.status).toBe(403);
    expect(crossOriginRes.headers.get('cache-control')).toBe('no-store');
  });

  it('sets edge CDN Cache-Control on /api/track-meta for fresh and cached useful hits, and no-store when empty', async () => {
    const expectedEdgeCacheControl =
      'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800';
    const freshTrackId = '1111111111111111111111';
    const emptyTrackId = '2222222222222222222222';

    const embedHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      {
        props: {
          pageProps: {
            state: {
              data: {
                entity: {
                  duration: 198000,
                  audioPreview: { url: 'https://p.scdn.co/mp3-preview/cachetest' },
                  visualIdentity: {
                    image: [
                      {
                        url: 'https://image-cdn-ak.spotifycdn.com/image/cachecover',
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

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/embed/track/${freshTrackId}`)) {
        return new Response(embedHtml, { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. Fresh useful metadata hit
    const freshRes = await GET_TRACK_META(
      new Request(
        `http://localhost:3000/api/track-meta?spotifyId=${freshTrackId}`,
        { headers: { 'x-vercel-forwarded-for': '198.51.100.20' } },
      ),
    );
    expect(freshRes.status).toBe(200);
    expect(freshRes.headers.get('cache-control')).toBe(expectedEdgeCacheControl);
    const callsAfterFresh = fetchMock.mock.calls.length;
    expect(callsAfterFresh).toBeGreaterThan(0);

    // 2. In-memory cached hit (must not call upstream fetch again)
    const cachedRes = await GET_TRACK_META(
      new Request(
        `http://localhost:3000/api/track-meta?spotifyId=${freshTrackId}`,
        { headers: { 'x-vercel-forwarded-for': '198.51.100.21' } },
      ),
    );
    expect(cachedRes.status).toBe(200);
    expect(cachedRes.headers.get('cache-control')).toBe(expectedEdgeCacheControl);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFresh);

    // 3. No useful metadata -> no-store
    const emptyRes = await GET_TRACK_META(
      new Request(
        `http://localhost:3000/api/track-meta?spotifyId=${emptyTrackId}`,
        { headers: { 'x-vercel-forwarded-for': '198.51.100.22' } },
      ),
    );
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get('cache-control')).toBe('no-store');
  });
});

describe('getClientIp and getSiteUrl', () => {
  it('resolves client IP with x-vercel-forwarded-for > x-real-ip > x-forwarded-for > local', () => {
    const reqVercel = new Request('http://localhost:3000/api/playlist', {
      headers: {
        'x-vercel-forwarded-for': ' 203.0.113.10 , 10.0.0.1 ',
        'x-real-ip': '198.51.100.2',
        'x-forwarded-for': '192.0.2.3',
      },
    });
    expect(getClientIp(reqVercel)).toBe('203.0.113.10');

    const reqRealIp = new Request('http://localhost:3000/api/playlist', {
      headers: {
        'x-real-ip': ' 198.51.100.2 ',
        'x-forwarded-for': '192.0.2.3, 10.0.0.1',
      },
    });
    expect(getClientIp(reqRealIp)).toBe('198.51.100.2');

    const reqXff = new Request('http://localhost:3000/api/playlist', {
      headers: {
        'x-forwarded-for': ' 192.0.2.3 , 10.0.0.1 ',
      },
    });
    expect(getClientIp(reqXff)).toBe('192.0.2.3');

    const reqNone = new Request('http://localhost:3000/api/playlist');
    expect(getClientIp(reqNone)).toBe('local');
  });

  it('resolves site URL from env precedence, normalizes bare hostnames, and rejects invalid protocols', () => {
    const origPublic = process.env.NEXT_PUBLIC_SITE_URL;
    const origProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const origPreview = process.env.VERCEL_URL;

    try {
      delete process.env.NEXT_PUBLIC_SITE_URL;
      delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      delete process.env.VERCEL_URL;
      expect(getSiteUrl()).toBe('https://music-tierlist.vercel.app');

      process.env.VERCEL_URL = 'preview-123.vercel.app/';
      expect(getSiteUrl()).toBe('https://preview-123.vercel.app');

      process.env.VERCEL_PROJECT_PRODUCTION_URL = 'prod-domain.vercel.app/';
      expect(getSiteUrl()).toBe('https://prod-domain.vercel.app');

      process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3000///';
      expect(getSiteUrl()).toBe('http://localhost:3000');

      delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      delete process.env.VERCEL_URL;
      process.env.NEXT_PUBLIC_SITE_URL = 'javascript:alert(1)';
      expect(getSiteUrl()).toBe('https://music-tierlist.vercel.app');

      process.env.NEXT_PUBLIC_SITE_URL = 'not a valid url :::';
      expect(getSiteUrl()).toBe('https://music-tierlist.vercel.app');
    } finally {
      if (origPublic === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
      else process.env.NEXT_PUBLIC_SITE_URL = origPublic;

      if (origProd === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
      else process.env.VERCEL_PROJECT_PRODUCTION_URL = origProd;

      if (origPreview === undefined) delete process.env.VERCEL_URL;
      else process.env.VERCEL_URL = origPreview;
    }
  });
});
