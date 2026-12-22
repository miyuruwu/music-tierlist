import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ingestPlaylist, parsePlaylistUrl } from '@/lib/ingestion';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests', 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

function makeYouTubeHtml(
  ytInitialData: Record<string, unknown>,
  ytcfgScript = 'ytcfg.set({"INNERTUBE_API_KEY": "key123", "INNERTUBE_CLIENT_VERSION": "2.2025"});',
): string {
  return `<!DOCTYPE html><html><body><script>${ytcfgScript} var ytInitialData = ${JSON.stringify(ytInitialData)};</script></body></html>`;
}

describe('YouTube & YouTube Music URL validation', () => {
  it('accepts music.youtube.com, www.youtube.com, youtube.com, m.youtube.com playlist and watch+list URLs', () => {
    const p1 = parsePlaylistUrl(
      'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
    );
    expect(p1).toEqual({
      source: 'youtube',
      listId: 'PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
      isMusic: true,
      canonicalUrl:
        'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
      originalUrl:
        'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
    });

    const p2 = parsePlaylistUrl(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL_123-abc',
    );
    expect(p2.source).toBe('youtube');
    if (p2.source === 'youtube') {
      expect(p2.isMusic).toBe(false);
      expect(p2.listId).toBe('PL_123-abc');
    }

    const p3 = parsePlaylistUrl(
      'https://m.youtube.com/playlist?list=RDCLAK5uy_n9Fbdw7e6ap-98_A-8JYBmPv64v-Uaq1g',
    );
    expect(p3.source).toBe('youtube');
  });

  it('rejects single video URLs without list= as UNSUPPORTED_URL without fetching', async () => {
    const fetcher = vi.fn();
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=',
    ]) {
      const res = await ingestPlaylist(url, { fetcher });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('UNSUPPORTED_URL');
      }
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects unknown hosts and malformed list IDs as INVALID_URL without fetching', async () => {
    const fetcher = vi.fn();
    for (const url of [
      'https://youtu.be/dQw4w9WgXcQ',
      'https://youtube.evil.com/playlist?list=PL123',
      'https://www.youtube.com/playlist?list=bad$id!',
      'https://www.youtube.com/playlist',
    ]) {
      const res = await ingestPlaylist(url, { fetcher });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('INVALID_URL');
      }
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('YouTube & YouTube Music playlist ingestion', () => {
  it('parses >100 tracks via continuation, skips tombstones, disambiguates duplicates, and preserves music.youtube.com URLs', async () => {
    const initialHtml = readFixture('youtube-initial.html');
    const contJson = readFixture('youtube-continuation.json');

    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://www.youtube.com/playlist?list=')) {
        return new Response(initialHtml, { status: 200 });
      }
      if (url.startsWith('https://www.youtube.com/youtubei/v1/browse?key=AIzaSyTestKey123')) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        expect(body.continuation).toBe('CONT_TOKEN_PAGE_2');
        expect(body.context?.client?.clientVersion).toBe('2.20250101.00.00');
        return new Response(contJson, { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
      { fetcher },
    );

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.playlist.source).toBe('youtube');
    expect(res.playlist.title).toBe('Synthwave & Focus Mix');
    expect(res.playlist.ownerName).toBe('Grace Hopper');
    expect(res.playlist.sourceUrl).toBe(
      'https://music.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
    );
    expect(res.playlist.tracks).toHaveLength(125);
    expect(new Set(res.playlist.tracks.map((t) => t.id)).size).toBe(125);

    // Tombstones were skipped cleanly
    expect(
      res.playlist.tracks.some((t) =>
        ['[Deleted video]', '[Private video]', 'No Video ID Tombstone'].includes(
          t.title,
        ),
      ),
    ).toBe(false);

    // First track preserves music.youtube.com externalUrl & embeds via www.youtube.com/embed/
    expect(res.playlist.tracks[0]).toMatchObject({
      id: 'youtube:ytVid001XY',
      externalId: 'ytVid001XY',
      previewUrl: null,
      embedUrl: 'https://www.youtube.com/embed/ytVid001XY',
      externalUrl:
        'https://music.youtube.com/watch?v=ytVid001XY&list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI',
      durationMs: 150_000,
      originalIndex: 0,
    });

    // Missing artist falls back to Unknown Artist
    expect(res.playlist.tracks[5].artist).toBe('Unknown Artist');

    // Duplicate videoId at index 15 is disambiguated
    expect(res.playlist.tracks[15].id).toBe('youtube:ytVid001XY#15');
    expect(res.playlist.tracks[15].externalId).toBe('ytVid001XY');

    // Continuation track lengthText '3:20' -> 200_000ms
    expect(res.playlist.tracks[124].durationMs).toBe(200_000);
    expect(res.playlist.tracks.map((t) => t.originalIndex)).toEqual(
      Array.from({ length: 125 }, (_, i) => i),
    );
  });

  it('fails explicitly with PARSE_ERROR when continuation token exists without ytcfg API key/clientVersion', async () => {
    const htmlWithoutCfg = makeYouTubeHtml(
      {
        contents: {
          twoColumnBrowseResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  content: {
                    sectionListRenderer: {
                      contents: [
                        {
                          itemSectionRenderer: {
                            contents: [
                              {
                                playlistVideoListRenderer: {
                                  contents: [
                                    {
                                      playlistVideoRenderer: {
                                        videoId: 'vid1',
                                        title: { simpleText: 'Track 1' },
                                        shortBylineText: {
                                          runs: [{ text: 'Artist 1' }],
                                        },
                                      },
                                    },
                                    {
                                      continuationItemRenderer: {
                                        continuationEndpoint: {
                                          continuationCommand: {
                                            token: 'MISSING_CFG_TOKEN',
                                          },
                                        },
                                      },
                                    },
                                  ],
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      },
      '',
    );

    const res = await ingestPlaylist(
      'https://www.youtube.com/playlist?list=PL123456',
      {
        fetcher: (async () =>
          new Response(htmlWithoutCfg, { status: 200 })) as typeof fetch,
      },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('PARSE_ERROR');
    }
  });

  it('guards against cyclic continuation tokens and terminates cleanly', async () => {
    const initialHtml = makeYouTubeHtml({
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              playlistVideoListRenderer: {
                                contents: [
                                  {
                                    playlistVideoRenderer: {
                                      videoId: 'vid1',
                                      title: { simpleText: 'Track 1' },
                                      shortBylineText: { runs: [{ text: 'A1' }] },
                                    },
                                  },
                                  {
                                    continuationItemRenderer: {
                                      continuationEndpoint: {
                                        continuationCommand: { token: 'LOOP_TOKEN' },
                                      },
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });

    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/playlist?list=')) {
        return new Response(initialHtml, { status: 200 });
      }
      return new Response(
        JSON.stringify({
          onResponseReceivedActions: [
            {
              appendContinuationItemsAction: {
                continuationItems: [
                  {
                    playlistVideoRenderer: {
                      videoId: 'vid2',
                      title: { simpleText: 'Track 2' },
                      shortBylineText: { runs: [{ text: 'A2' }] },
                    },
                  },
                  {
                    continuationItemRenderer: {
                      continuationEndpoint: {
                        continuationCommand: { token: 'LOOP_TOKEN' },
                      },
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;

    const res = await ingestPlaylist(
      'https://www.youtube.com/playlist?list=PL_LOOP',
      { fetcher },
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.playlist.tracks).toHaveLength(2);
    }
    // Initial HTML + 1 continuation call, stopped when LOOP_TOKEN repeated
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('maps private/unavailable alerts, empty playlists, 429, network errors, and parse errors', async () => {
    const url = 'https://www.youtube.com/playlist?list=PL_TEST';

    // Private alert with 0 tracks -> PRIVATE_OR_UNAVAILABLE
    const privateHtml = makeYouTubeHtml({
      alerts: [{ alertRenderer: { text: { simpleText: 'This playlist is private.' } } }],
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [],
        },
      },
    });
    const rPriv = await ingestPlaylist(url, {
      fetcher: (async () => new Response(privateHtml, { status: 200 })) as typeof fetch,
    });
    expect(rPriv.ok).toBe(false);
    if (!rPriv.ok) expect(rPriv.error.code).toBe('PRIVATE_OR_UNAVAILABLE');

    // Only tombstones -> EMPTY_PLAYLIST
    const tombstonesOnlyHtml = makeYouTubeHtml({
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              playlistVideoListRenderer: {
                                contents: [
                                  {
                                    playlistVideoRenderer: {
                                      videoId: 'del1',
                                      title: { simpleText: '[Deleted video]' },
                                      isPlayable: false,
                                    },
                                  },
                                ],
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    });
    const rEmpty = await ingestPlaylist(url, {
      fetcher: (async () =>
        new Response(tombstonesOnlyHtml, { status: 200 })) as typeof fetch,
    });
    expect(rEmpty.ok).toBe(false);
    if (!rEmpty.ok) expect(rEmpty.error.code).toBe('EMPTY_PLAYLIST');

    // 429 -> RATE_LIMITED
    const r429 = await ingestPlaylist(url, {
      fetcher: (async () => new Response('', { status: 429 })) as typeof fetch,
    });
    expect(r429.ok).toBe(false);
    if (!r429.ok) expect(r429.error.code).toBe('RATE_LIMITED');

    // Network rejection -> NETWORK_ERROR
    const rNet = await ingestPlaylist(url, {
      fetcher: (async () => {
        throw new Error('socket hang up');
      }) as typeof fetch,
    });
    expect(rNet.ok).toBe(false);
    if (!rNet.ok) expect(rNet.error.code).toBe('NETWORK_ERROR');

    // Missing ytInitialData -> PARSE_ERROR
    const rParse = await ingestPlaylist(url, {
      fetcher: (async () =>
        new Response('<html><body>Missing data</body></html>', {
          status: 200,
        })) as typeof fetch,
    });
    expect(rParse.ok).toBe(false);
    if (!rParse.ok) expect(rParse.error.code).toBe('PARSE_ERROR');
  });
});
