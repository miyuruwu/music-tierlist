import type { PlaylistApiResponse } from '../../src/lib/types';

export const SPOTIFY_PLAYLIST_URL =
  'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M';

export const YOUTUBE_MUSIC_PLAYLIST_URL =
  'https://music.youtube.com/playlist?list=PLtestYtMusic123';

export const EMPTY_PLAYLIST_URL =
  'https://open.spotify.com/playlist/empty0000000000000001';

export const PRIVATE_PLAYLIST_URL =
  'https://open.spotify.com/playlist/private00000000000001';

export const INVALID_PLAYLIST_URL = 'https://evil.example.com/not-a-playlist';

export const SPOTIFY_FIXTURE_RESPONSE: PlaylistApiResponse = {
  ok: true,
  playlist: {
    id: 'spotify:37i9dQZF1DXcBWIGoYBM5M',
    source: 'spotify',
    title: 'Late Night Synth & City Pop',
    description: 'Curated E2E Spotify test playlist',
    ownerName: 'Test Curator',
    artworkUrl: 'https://i.scdn.co/image/playlist-cover-sp.jpg',
    sourceUrl: SPOTIFY_PLAYLIST_URL,
    tracks: [
      {
        id: 'spotify:sp0',
        externalId: 'sp0',
        source: 'spotify',
        title: '東京フラッシュ (Tokyo Flash) ★',
        artist: 'Vaundy',
        artworkUrl: 'https://i.scdn.co/image/sp-art-0.jpg',
        previewUrl: 'https://p.scdn.co/mp3-preview/sp-prev-0.mp3',
        embedUrl: 'https://open.spotify.com/embed/track/sp0',
        externalUrl: 'https://open.spotify.com/track/sp0',
        durationMs: 261_000,
        originalIndex: 0,
      },
      {
        id: 'spotify:sp1',
        externalId: 'sp1',
        source: 'spotify',
        title: 'Midnight City',
        artist: 'M83',
        artworkUrl: 'https://i.scdn.co/image/sp-art-1.jpg',
        previewUrl: 'https://p.scdn.co/mp3-preview/sp-prev-1.mp3',
        embedUrl: 'https://open.spotify.com/embed/track/sp1',
        externalUrl: 'https://open.spotify.com/track/sp1',
        durationMs: 243_000,
        originalIndex: 1,
      },
      {
        id: 'spotify:sp2',
        externalId: 'sp2',
        source: 'spotify',
        title: 'Nightcall',
        artist: 'Kavinsky',
        artworkUrl: 'https://i.scdn.co/image/sp-art-2.jpg',
        previewUrl: null,
        embedUrl: 'https://open.spotify.com/embed/track/sp2',
        externalUrl: 'https://open.spotify.com/track/sp2',
        durationMs: 258_000,
        originalIndex: 2,
      },
      {
        id: 'spotify:sp3',
        externalId: 'sp3',
        source: 'spotify',
        title: 'Plastic Love',
        artist: 'Mariya Takeuchi',
        artworkUrl: 'https://i.scdn.co/image/sp-art-3.jpg',
        previewUrl: 'https://p.scdn.co/mp3-preview/sp-prev-3.mp3',
        embedUrl: 'https://open.spotify.com/embed/track/sp3',
        externalUrl: 'https://open.spotify.com/track/sp3',
        durationMs: 295_000,
        originalIndex: 3,
      },
      {
        id: 'spotify:sp4',
        externalId: 'sp4',
        source: 'spotify',
        title: 'Resonance',
        artist: 'HOME',
        artworkUrl: 'https://i.scdn.co/image/sp-art-4.jpg',
        previewUrl: null,
        embedUrl: 'https://open.spotify.com/embed/track/sp4',
        externalUrl: 'https://open.spotify.com/track/sp4',
        durationMs: 212_000,
        originalIndex: 4,
      },
    ],
  },
};

export const YOUTUBE_MUSIC_FIXTURE_RESPONSE: PlaylistApiResponse = {
  ok: true,
  playlist: {
    id: 'youtube:PLtestYtMusic123',
    source: 'youtube',
    title: 'Focus & Lo-Fi Sessions',
    ownerName: 'Chill Channel',
    artworkUrl: 'https://i.ytimg.com/vi/yt0/hqdefault.jpg',
    sourceUrl: YOUTUBE_MUSIC_PLAYLIST_URL,
    tracks: [
      {
        id: 'youtube:yt0',
        externalId: 'yt0',
        source: 'youtube',
        title: 'Feather',
        artist: 'Nujabes',
        artworkUrl: 'https://i.ytimg.com/vi/yt0/hqdefault.jpg',
        previewUrl: null,
        embedUrl: 'https://www.youtube.com/embed/yt0',
        externalUrl: 'https://music.youtube.com/watch?v=yt0&list=PLtestYtMusic123',
        durationMs: 175_000,
        originalIndex: 0,
      },
      {
        id: 'youtube:yt1',
        externalId: 'yt1',
        source: 'youtube',
        title: 'Aruarian Dance',
        artist: 'Nujabes',
        artworkUrl: 'https://i.ytimg.com/vi/yt1/hqdefault.jpg',
        previewUrl: null,
        embedUrl: 'https://www.youtube.com/embed/yt1',
        externalUrl: 'https://music.youtube.com/watch?v=yt1&list=PLtestYtMusic123',
        durationMs: 250_000,
        originalIndex: 1,
      },
      {
        id: 'youtube:yt2',
        externalId: 'yt2',
        source: 'youtube',
        title: 'Hidden Track (No Artwork)',
        artist: 'Unknown Tape',
        artworkUrl: null,
        previewUrl: null,
        embedUrl: 'https://www.youtube.com/embed/yt2',
        externalUrl: 'https://music.youtube.com/watch?v=yt2&list=PLtestYtMusic123',
        durationMs: 190_000,
        originalIndex: 2,
      },
      {
        id: 'youtube:yt3',
        externalId: 'yt3',
        source: 'youtube',
        title: 'Luv(sic) pt3',
        artist: 'Shing02',
        artworkUrl: 'https://i.ytimg.com/vi/yt3/hqdefault.jpg',
        previewUrl: null,
        embedUrl: 'https://www.youtube.com/embed/yt3',
        externalUrl: 'https://music.youtube.com/watch?v=yt3&list=PLtestYtMusic123',
        durationMs: 336_000,
        originalIndex: 3,
      },
    ],
  },
};

export const ERROR_EMPTY_PLAYLIST: PlaylistApiResponse = {
  ok: false,
  error: {
    code: 'EMPTY_PLAYLIST',
    message: 'This playlist contains no playable tracks.',
  },
};

export const ERROR_PRIVATE_PLAYLIST: PlaylistApiResponse = {
  ok: false,
  error: {
    code: 'PRIVATE_OR_UNAVAILABLE',
    message: 'This playlist is private or unavailable.',
  },
};

export const ERROR_INVALID_URL: PlaylistApiResponse = {
  ok: false,
  error: {
    code: 'INVALID_URL',
    message: 'Please enter a valid Spotify or YouTube / YouTube Music playlist URL.',
  },
};
