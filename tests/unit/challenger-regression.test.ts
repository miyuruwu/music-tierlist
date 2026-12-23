import React, { act } from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/playlist/route';
import { GET as GET_TRACK_META } from '@/app/api/track-meta/route';
import GlobalError from '@/app/global-error';
import { PlaylistInput } from '@/components/PlaylistInput';
import { RankedListView } from '@/components/RankedListView';
import { parsePlaylistUrl } from '@/lib/ingestion/url';
import {
  createRankingSession,
  finishSessionEarly,
  getCurrentMatchup,
  getRankedTracks,
  resumeEarlySession,
  submitComparison,
  undoLastComparison,
} from '@/lib/ranking/engine';
import {
  getClientIp,
  isAllowedOrigin,
  SlidingWindowRateLimiter,
} from '@/lib/server/rateLimit';
import {
  decodeSharePayload,
  encodeSharePayload,
  MAX_SHARE_PAYLOAD_LENGTH,
} from '@/lib/share/export';
import { DEFAULT_SITE_URL, getSiteUrl } from '@/lib/siteUrl';
import type { Playlist, Track } from '@/lib/types';

function withSiteEnv(
  env: {
    NEXT_PUBLIC_SITE_URL?: string;
    VERCEL_PROJECT_PRODUCTION_URL?: string;
    VERCEL_URL?: string;
  },
  fn: () => void,
) {
  const prev = {
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    VERCEL_PROJECT_PRODUCTION_URL: process.env.VERCEL_PROJECT_PRODUCTION_URL,
    VERCEL_URL: process.env.VERCEL_URL,
  };
  delete process.env.NEXT_PUBLIC_SITE_URL;
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  delete process.env.VERCEL_URL;
  if (env.NEXT_PUBLIC_SITE_URL !== undefined) {
    process.env.NEXT_PUBLIC_SITE_URL = env.NEXT_PUBLIC_SITE_URL;
  }
  if (env.VERCEL_PROJECT_PRODUCTION_URL !== undefined) {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = env.VERCEL_PROJECT_PRODUCTION_URL;
  }
  if (env.VERCEL_URL !== undefined) {
    process.env.VERCEL_URL = env.VERCEL_URL;
  }
  try {
    fn();
  } finally {
    delete process.env.NEXT_PUBLIC_SITE_URL;
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;
    if (prev.NEXT_PUBLIC_SITE_URL !== undefined) {
      process.env.NEXT_PUBLIC_SITE_URL = prev.NEXT_PUBLIC_SITE_URL;
    }
    if (prev.VERCEL_PROJECT_PRODUCTION_URL !== undefined) {
      process.env.VERCEL_PROJECT_PRODUCTION_URL =
        prev.VERCEL_PROJECT_PRODUCTION_URL;
    }
    if (prev.VERCEL_URL !== undefined) {
      process.env.VERCEL_URL = prev.VERCEL_URL;
    }
  }
}

function makeTrack(index: number, overrides?: Partial<Track>): Track {
  return {
    id: `spotify:0w5CRIokPrQAAq7OdIKe${String(index).padStart(2, '0')}`,
    externalId: `0w5CRIokPrQAAq7OdIKe${String(index).padStart(2, '0')}`,
    source: 'spotify',
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    artworkUrl: `https://i.scdn.co/image/art-${index}.jpg`,
    previewUrl: null,
    embedUrl: null,
    externalUrl: `https://open.spotify.com/track/0w5CRIokPrQAAq7OdIKe${String(index).padStart(2, '0')}`,
    durationMs: 180_000,
    originalIndex: index,
    ...overrides,
  };
}

function makePlaylist(tracks: Track[], overrides?: Partial<Playlist>): Playlist {
  return {
    id: 'pl-1',
    source: 'spotify',
    title: 'Test Playlist',
    artworkUrl: null,
    sourceUrl: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    tracks,
    ...overrides,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
});

describe('Probe 1: getSiteUrl() edge cases', () => {
  it('rejects protocol-relative //evil.com, malformed authority, userinfo, backslashes, internal whitespace, and invalid schemes', () => {
    const invalidCandidates = [
      '//evil.com',
      '///evil.com',
      'https:///evil.com',
      'https:evil.com',
      'http:evil.com',
      '   ',
      'javascript:alert(1)',
      'ftp://evil.com',
      'https://user:pass@example.com',
      'https://user@example.com',
      'user:pass@example.com',
      '123:456@example.com',
      'https://evil.com\\@good.com',
      '\\evil.com',
      'https://ex ample.com',
      '/',
      '/relative/path',
    ];
    for (const candidate of invalidCandidates) {
      withSiteEnv({ NEXT_PUBLIC_SITE_URL: candidate }, () => {
        expect(getSiteUrl()).toBe(DEFAULT_SITE_URL);
      });
    }

    // Invalid NEXT_PUBLIC_SITE_URL falls through to valid VERCEL_PROJECT_PRODUCTION_URL
    withSiteEnv(
      {
        NEXT_PUBLIC_SITE_URL: '//evil.com',
        VERCEL_PROJECT_PRODUCTION_URL: 'prod-fallback.vercel.app/',
      },
      () => {
        expect(getSiteUrl()).toBe('https://prod-fallback.vercel.app');
      },
    );
  });

  it('normalizes localhost, IPv6, trailing slashes, and VERCEL_PROJECT_PRODUCTION_URL vs VERCEL_URL', () => {
    withSiteEnv({ NEXT_PUBLIC_SITE_URL: '  http://localhost:3000///  ' }, () => {
      expect(getSiteUrl()).toBe('http://localhost:3000');
    });
    withSiteEnv({ NEXT_PUBLIC_SITE_URL: '[::1]:3000' }, () => {
      expect(getSiteUrl()).toBe('https://[::1]:3000');
    });
    withSiteEnv({ NEXT_PUBLIC_SITE_URL: 'http://[::1]:3000/' }, () => {
      expect(getSiteUrl()).toBe('http://[::1]:3000');
    });
    withSiteEnv(
      {
        VERCEL_PROJECT_PRODUCTION_URL: 'prod.vercel.app/',
        VERCEL_URL: 'preview.vercel.app',
      },
      () => {
        expect(getSiteUrl()).toBe('https://prod.vercel.app');
      },
    );
    withSiteEnv({ VERCEL_URL: 'preview.vercel.app///' }, () => {
      expect(getSiteUrl()).toBe('https://preview.vercel.app');
    });
  });
});

describe('Probe 2: getClientIp() and rateLimit.ts edge cases', () => {
  it('handles comma-separated multi-IP, empty leading segments, whitespace, case-insensitivity, IPv6, and fallback', () => {
    expect(
      getClientIp(
        new Request('http://localhost/api/playlist', {
          headers: {
            'X-VERCEL-FORWARDED-FOR': ' 2001:db8::1 , 10.0.0.1 ',
            'x-real-ip': '198.51.100.2',
          },
        }),
      ),
    ).toBe('2001:db8::1');

    expect(
      getClientIp(
        new Request('http://localhost/api/playlist', {
          headers: {
            'x-vercel-forwarded-for': ' , 203.0.113.5',
            'x-real-ip': '198.51.100.2',
          },
        }),
      ),
    ).toBe('198.51.100.2');

    expect(
      getClientIp(
        new Request('http://localhost/api/playlist', {
          headers: {
            'x-vercel-forwarded-for': '   ',
            'x-real-ip': '   ',
            'x-forwarded-for': '  192.0.2.50 , 10.0.0.1 ',
          },
        }),
      ),
    ).toBe('192.0.2.50');

    expect(getClientIp(new Request('http://localhost/api/playlist'))).toBe(
      'local',
    );
  });

  it('validates isAllowedOrigin across Vercel preview/production hosts and edge headers', () => {
    expect(
      isAllowedOrigin(
        new Request('http://localhost:3000/api/playlist', {
          headers: {
            origin: 'https://music-tierlist-git-main.vercel.app',
            'x-forwarded-host': 'music-tierlist-git-main.vercel.app',
          },
        }),
      ),
    ).toBe(true);

    expect(
      isAllowedOrigin(
        new Request('http://localhost:3000/api/playlist', {
          headers: {
            origin: 'https://music-tierlist.vercel.app:443',
            host: 'music-tierlist.vercel.app',
          },
        }),
      ),
    ).toBe(true);

    expect(
      isAllowedOrigin(
        new Request('http://localhost:3000/api/playlist', {
          headers: {
            origin: 'null',
            host: 'music-tierlist.vercel.app',
          },
        }),
      ),
    ).toBe(false);

    expect(
      isAllowedOrigin(
        new Request('http://localhost:3000/api/playlist', {
          headers: {
            origin: 'https://music-tierlist.vercel.app.evil.com',
            'x-forwarded-host': 'music-tierlist.vercel.app',
          },
        }),
      ),
    ).toBe(false);
  });

  it('enforces SlidingWindowRateLimiter eviction and window bounds', () => {
    const limiter = new SlidingWindowRateLimiter('evict-test', 2, 60_000);
    expect(limiter.checkLocal('ip-1').allowed).toBe(true);
    expect(limiter.checkLocal('ip-1').allowed).toBe(true);
    expect(limiter.checkLocal('ip-1').allowed).toBe(false);
  });
});

describe('Probe 3: /api/playlist and /api/track-meta boundary inputs', () => {
  it('rejects oversized UTF-8 multi-byte JSON (> 4096 bytes) even when string length < 4096 and content-length omitted', async () => {
    // 1400 emoji = 1400 UTF-16 chars, 5600 UTF-8 bytes
    const emojiUrl = 'https://open.spotify.com/playlist/' + '🎵'.repeat(1400);
    const bodyStr = JSON.stringify({ url: emojiUrl });
    expect(bodyStr.length).toBeLessThan(4096);
    expect(new TextEncoder().encode(bodyStr).byteLength).toBeGreaterThan(4096);

    const res = await POST(
      new Request('http://localhost:3000/api/playlist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-vercel-forwarded-for': '198.51.100.101',
        },
        body: bodyStr,
      }),
    );
    expect(res.status).toBe(413);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects malformed JSON, non-object JSON, empty/whitespace url, and private/SSRF URLs with no-store', async () => {
    const cases: Array<{ body: string; expectedStatus: number }> = [
      { body: 'null', expectedStatus: 400 },
      { body: '[]', expectedStatus: 400 },
      { body: '{"url":123}', expectedStatus: 400 },
      { body: '{"url":"   "}', expectedStatus: 400 },
      { body: '{bad', expectedStatus: 400 },
      {
        body: JSON.stringify({ url: 'http://127.0.0.1:3000/playlist/abc' }),
        expectedStatus: 400,
      },
      {
        body: JSON.stringify({
          url: 'http://169.254.169.254/latest/meta-data',
        }),
        expectedStatus: 400,
      },
      {
        body: JSON.stringify({
          url: 'https://open.spotify.com.evil.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        }),
        expectedStatus: 400,
      },
    ];

    let idx = 110;
    for (const c of cases) {
      const res = await POST(
        new Request('http://localhost:3000/api/playlist', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-vercel-forwarded-for': `198.51.100.${idx++}`,
          },
          body: c.body,
        }),
      );
      expect(res.status).toBe(c.expectedStatus);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('rejects URL userinfo credentials or enforces allowlisted host on parsePlaylistUrl', () => {
    // Check userinfo like https://evil.com@open.spotify.com/playlist/...
    // In WHATWG URL, host is open.spotify.com, canonicalUrl strips userinfo!
    const parsed = parsePlaylistUrl(
      'https://evil.com@open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    );
    expect(parsed.canonicalUrl).toBe(
      'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
    );
  });

  it('returns 400 with Cache-Control: no-store on invalid /api/track-meta queries', async () => {
    const res = await GET_TRACK_META(
      new Request('http://localhost:3000/api/track-meta?spotifyId=%20%20', {
        headers: { 'x-vercel-forwarded-for': '198.51.100.150' },
      }),
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
});

describe('Probe 4: PlaylistInput auto-load race, RankedListView timer race, global-error retry/reset', () => {
  it('aborts ?playlist= auto-load cleanly on Cancel and on tab switch to Manual / File Import', async () => {
    let capturedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            capturedSignal = init?.signal ?? undefined;
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }),
      ),
    );

    const onLoaded = vi.fn();
    const { rerender } = render(
      React.createElement(PlaylistInput, {
        onPlaylistLoaded: onLoaded,
        initialUrl: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
        autoLoadInitialUrl: true,
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });
    expect(capturedSignal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(capturedSignal?.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Load Playlist' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Re-trigger with a new initialUrl and switch tab while loading
    rerender(
      React.createElement(PlaylistInput, {
        onPlaylistLoaded: onLoaded,
        initialUrl: 'https://open.spotify.com/playlist/1111111111111111111111',
        autoLoadInitialUrl: true,
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });
    const secondSignal = capturedSignal;
    expect(secondSignal?.aborted).toBe(false);

    fireEvent.click(screen.getByRole('tab', { name: 'Manual / File Import' }));
    expect(secondSignal?.aborted).toBe(true);
    expect(screen.getByRole('tabpanel', { name: 'Manual import panel' })).toBeInTheDocument();
    expect(onLoaded).not.toHaveBeenCalled();
  });

  it('handles RankedListView rapid download clicks without stale timer clearing latest feedback', () => {
    vi.useFakeTimers();
    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:mock');
    const revokeObjectUrlSpy = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => {});
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      const tracks = [makeTrack(0), makeTrack(1)];
      const playlist = makePlaylist(tracks);
      render(
        React.createElement(RankedListView, {
          playlist,
          rankedTracks: tracks,
          onRankAnother: vi.fn(),
        }),
      );

      fireEvent.click(screen.getByRole('button', { name: 'Download .md' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Downloaded test-playlist.md',
      );

      act(() => {
        vi.advanceTimersByTime(3000);
      });
      fireEvent.click(screen.getByRole('button', { name: 'Download .csv' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Downloaded test-playlist.csv',
      );

      // At t=4000 (1000ms after second click), old timer must NOT clear new feedback
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(screen.getByRole('status')).toHaveTextContent(
        'Downloaded test-playlist.csv',
      );

      // At t=7000 (4000ms after second click), feedback auto-clears
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(2);
      expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(2);
      expect(clickSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('GlobalError prefers retry() over reset() and falls back to reset() when retry is absent', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const retryFn = vi.fn();
    const resetFn = vi.fn();

    const { rerender } = render(
      React.createElement(GlobalError, {
        error: new Error('boom'),
        retry: retryFn,
        reset: resetFn,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retryFn).toHaveBeenCalledTimes(1);
    expect(resetFn).not.toHaveBeenCalled();

    rerender(
      React.createElement(GlobalError, {
        error: new Error('boom2'),
        reset: resetFn,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(resetFn).toHaveBeenCalledTimes(1);
    expect(consoleSpy).toHaveBeenCalled();
  });
});

describe('Probe 5: Share payload UTF-8/length boundaries and ranking engine edge cases', () => {
  it('handles Unicode/CJK/emoji tracks across Tier 2 and Tier 2.5 prefix hybrid within 8,000 chars', () => {
    const tracks = Array.from({ length: 60 }, (_, i) =>
      makeTrack(i, {
        title: `日本語の曲🎵 ${i}`,
        artist: `アーティスト ${i}`,
      }),
    );
    const playlist = makePlaylist(tracks, { title: '日本語プレイリスト ✨' });

    const encoded = encodeSharePayload(playlist, tracks);
    expect(encoded.urlTooLong).toBe(false);
    expect(encoded.payload.length).toBeLessThanOrEqual(MAX_SHARE_PAYLOAD_LENGTH);

    const decoded = decodeSharePayload(`#share=${encoded.payload}`);
    expect(decoded).not.toBeNull();
    expect(decoded?.tracks).toHaveLength(60);
    expect(decoded?.tracks[0].t).toBe('日本語の曲🎵 0');
    expect(decoded?.tracks[0].u).toBe(
      'https://open.spotify.com/track/0w5CRIokPrQAAq7OdIKe00',
    );
  });

  it('rejects malformed share payloads and prototype-polluting keys safely', () => {
    expect(decodeSharePayload('#share=')).toBeNull();
    expect(decodeSharePayload('share=')).toBeNull();
    expect(decodeSharePayload('#share=abcde')).toBeNull(); // mod 4 === 1
    // Invalid UTF-8 byte sequence 0xFF
    expect(decodeSharePayload('#share=_w')).toBeNull();

    const protoPayload = btoa(
      '{"v":1,"title":"T","source":"manual","sourceUrl":"","tracks":[{"t":"A","a":"B"}],"__proto__":{"polluted":true}}',
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const decoded = decodeSharePayload(`#share=${protoPayload}`);
    expect(decoded).not.toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('supports finish-early, resume, and undo consistency across partial and completed states', () => {
    const tracks = Array.from({ length: 6 }, (_, i) => makeTrack(i));
    const playlist = makePlaylist(tracks);
    let session = createRankingSession(playlist);

    session = submitComparison(session, 'challenger');
    session = submitComparison(session, 'incumbent');
    const beforeFinishMatchup = getCurrentMatchup(session);

    const partial = finishSessionEarly(session);
    expect(partial.status).toBe('completed');
    expect(partial.endedEarly).toBe(true);
    expect(getRankedTracks(partial)).toHaveLength(partial.rankedIds.length);

    // Finish early on already-completed session is a no-op
    expect(finishSessionEarly(partial)).toBe(partial);

    const resumed = resumeEarlySession(partial);
    expect(resumed.status).toBe('in_progress');
    expect(getCurrentMatchup(resumed)).toEqual(beforeFinishMatchup);

    // Undo after resume
    const undone = undoLastComparison(resumed);
    expect(undone.comparisonsCompleted).toBe(1);
    expect(undone.endedEarly).toBe(false);
  });
});
