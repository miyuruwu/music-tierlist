import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import {
  createRankingSession,
  getRankedTracks,
  submitComparison,
  undoLastComparison,
  type ChoiceSide,
} from '@/lib/ranking/engine';
import { encodeSharePayload } from '@/lib/share/export';
import {
  clearRankingSession,
  loadRankingSession,
  saveRankingSession,
  SESSION_STORAGE_KEY,
} from '@/lib/storage/session';
import type { Playlist, Track } from '@/lib/types';
import {
  clearClientTrackMetaCache,
  HigherLowerArena,
} from '@/components/HigherLowerArena';
import { MusicTierlistApp } from '@/components/MusicTierlistApp';
import { PlaylistInput } from '@/components/PlaylistInput';
import { RankedListView } from '@/components/RankedListView';
import { TrackCard } from '@/components/TrackCard';

function makeTrack(index: number, overrides?: Partial<Track>): Track {
  return {
    id: `spotify:track-${index}`,
    externalId: `track-${index}`,
    source: 'spotify',
    title: `Track ${index}`,
    artist: `Artist ${index}`,
    artworkUrl: `https://i.scdn.co/image/art-${index}.jpg`,
    previewUrl: `https://p.scdn.co/mp3-preview/prev-${index}`,
    embedUrl: `https://open.spotify.com/embed/track/track-${index}`,
    externalUrl: `https://open.spotify.com/track/track-${index}`,
    durationMs: 185_000,
    originalIndex: index,
    ...overrides,
  };
}

function makePlaylist(count: number, overrides?: Partial<Playlist>): Playlist {
  const tracks = Array.from({ length: count }, (_, i) => makeTrack(i));
  return {
    id: 'spotify:pl-test',
    source: 'spotify',
    title: 'Test Vibes',
    artworkUrl: 'https://i.scdn.co/image/pl.jpg',
    sourceUrl: 'https://open.spotify.com/playlist/pl-test',
    tracks,
    ...overrides,
  };
}

function ArenaHarness({ playlist }: { playlist: Playlist }) {
  const [session, setSession] = useState(() => createRankingSession(playlist));

  if (session.status === 'completed') {
    return (
      <RankedListView
        playlist={session.playlist}
        rankedTracks={getRankedTracks(session)}
        comparisonsCompleted={session.comparisonsCompleted}
        canUndo={session.history.length > 0}
        onUndo={() => setSession((prev) => undoLastComparison(prev))}
        onRankAnother={() => setSession(createRankingSession(playlist))}
      />
    );
  }

  return (
    <HigherLowerArena
      session={session}
      onCompare={(winner: ChoiceSide) =>
        setSession((prev) => submitComparison(prev, winner))
      }
      onUndo={() => setSession((prev) => undoLastComparison(prev))}
      onReset={() => setSession(createRankingSession(playlist))}
    />
  );
}

beforeEach(() => {
  localStorage.clear();
  clearClientTrackMetaCache();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('TrackCard component', () => {
  it('renders metadata, formatted duration, and artwork fallback on null or broken img', () => {
    const trackWithArt = makeTrack(0, {
      title: 'Midnight City',
      artist: 'M83',
      durationMs: 243_000,
    });

    const { rerender } = render(
      <TrackCard
        track={trackWithArt}
        roleLabel="Challenger"
        onPickHigher={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
      />,
    );

    expect(screen.getByText('Midnight City')).toBeInTheDocument();
    expect(screen.getByText('M83')).toBeInTheDocument();
    expect(screen.getByText('4:03')).toBeInTheDocument();

    const img = screen.getByAltText('Midnight City artwork');
    expect(img).toHaveAttribute('src', 'https://i.scdn.co/image/art-0.jpg');

    fireEvent.error(img);
    expect(screen.getByTestId('track-artwork-fallback')).toBeInTheDocument();

    const trackNoArt = makeTrack(1, {
      title: 'No Cover',
      artist: 'Indie Band',
      artworkUrl: null,
      durationMs: 65_000,
    });

    rerender(
      <TrackCard
        key={trackNoArt.id}
        track={trackNoArt}
        roleLabel="Incumbent • #1 of 1"
        onPickHigher={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
      />,
    );

    expect(screen.getByText('1:05')).toBeInTheDocument();
    expect(screen.getByTestId('track-artwork-fallback')).toBeInTheDocument();
  });

  it('handles audio preview play/pause and falls back gracefully without blocking comparison', async () => {
    const onTogglePlay = vi.fn();
    const onPickHigher = vi.fn();
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(HTMLMediaElement.prototype, 'pause')
      .mockImplementation(() => {});

    const track = makeTrack(0, { title: 'Preview Song' });
    const { rerender } = render(
      <TrackCard
        track={track}
        roleLabel="Challenger"
        onPickHigher={onPickHigher}
        isPlaying={false}
        onTogglePlay={onTogglePlay}
      />,
    );

    const playBtn = screen.getByRole('button', { name: 'Play Preview Song' });
    fireEvent.click(playBtn);
    expect(onTogglePlay).toHaveBeenCalledWith(track.id);

    rerender(
      <TrackCard
        track={track}
        roleLabel="Challenger"
        onPickHigher={onPickHigher}
        isPlaying={true}
        onTogglePlay={onTogglePlay}
      />,
    );

    await waitFor(() => {
      expect(playSpy).toHaveBeenCalled();
    });
    expect(screen.getByRole('button', { name: 'Pause Preview Song' })).toBeInTheDocument();

    rerender(
      <TrackCard
        track={track}
        roleLabel="Challenger"
        onPickHigher={onPickHigher}
        isPlaying={false}
        onTogglePlay={onTogglePlay}
      />,
    );
    expect(pauseSpy).toHaveBeenCalled();

    // Rejected play() promise shows fallback without disabling Pick Higher
    playSpy.mockRejectedValueOnce(new Error('NotAllowedError'));
    rerender(
      <TrackCard
        track={track}
        roleLabel="Challenger"
        onPickHigher={onPickHigher}
        isPlaying={true}
        onTogglePlay={onTogglePlay}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Audio preview unavailable')).toBeInTheDocument();
    });

    const pickBtn = screen.getByRole('button', { name: 'Pick Preview Song higher' });
    expect(pickBtn).toBeEnabled();
    fireEvent.click(pickBtn);
    expect(onPickHigher).toHaveBeenCalledTimes(1);
  });

  it('shows unavailable notice when previewUrl is null and handles <audio> error events', () => {
    const trackNoPreview = makeTrack(0, {
      title: 'YouTube Song',
      previewUrl: null,
      externalUrl: 'https://www.youtube.com/watch?v=abc',
    });

    const { container, rerender } = render(
      <TrackCard
        track={trackNoPreview}
        roleLabel="Challenger"
        onPickHigher={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
      />,
    );

    expect(screen.getByText('Audio preview unavailable')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open Link/i })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=abc',
    );
    expect(
      screen.getByRole('button', { name: 'Pick YouTube Song higher' }),
    ).toBeEnabled();

    const brokenAudioTrack = makeTrack(1, { title: 'Broken Stream' });
    rerender(
      <TrackCard
        key={brokenAudioTrack.id}
        track={brokenAudioTrack}
        roleLabel="Challenger"
        onPickHigher={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
      />,
    );

    const audioEl = container.querySelector('audio');
    expect(audioEl).not.toBeNull();
    fireEvent.error(audioEl!);
    expect(screen.getByText('Audio preview unavailable')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Pick Broken Stream higher' }),
    ).toBeEnabled();
  });

  it('mounts iframe only for allowlisted embed URLs and blocks unsafe embed URLs', () => {
    const allowlisted = makeTrack(0, {
      title: 'Embeddable Song',
      embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
    });

    const { rerender } = render(
      <TrackCard
        track={allowlisted}
        roleLabel="Challenger"
        onPickHigher={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
      />,
    );

    const embedToggle = screen.getByRole('button', { name: 'Embed Player' });
    fireEvent.click(embedToggle);

    const iframe = screen.getByTitle('Play Embeddable Song');
    expect(iframe).toHaveAttribute('src', 'https://www.youtube.com/embed/dQw4w9WgXcQ');

    const unsafeTrack = makeTrack(1, {
      title: 'Unsafe Embed Song',
      embedUrl: 'https://evil.example.com/embed/hack',
    });

    rerender(
      <TrackCard
        key={unsafeTrack.id}
        track={unsafeTrack}
        roleLabel="Challenger"
        onPickHigher={vi.fn()}
        isPlaying={false}
        onTogglePlay={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Embed Player' })).not.toBeInTheDocument();
    expect(screen.queryByTitle('Play Unsafe Embed Song')).not.toBeInTheDocument();
  });
});

describe('HigherLowerArena, Undo, and RankedListView flow', () => {
  it('completes a 4-track ranking, supports Undo from completed state, and renders every track once', () => {
    const playlist = makePlaylist(4);
    render(<ArenaHarness playlist={playlist} />);

    // Track 2 of 4: Track 1 (Challenger) vs Track 0 (Incumbent #1 of 1)
    expect(screen.getByText(/2 of 4/)).toBeInTheDocument();
    expect(screen.getByText('Incumbent • #1 of 1')).toBeInTheDocument();

    // Always pick Challenger so final order becomes Track 3, Track 2, Track 1, Track 0
    fireEvent.click(screen.getByRole('button', { name: 'Pick Track 1 higher' }));

    // Track 3 of 4 inserting into [Track 1, Track 0]:
    // 1st comparison: mid = 1 -> Track 2 vs Track 0 (#2 of 2)
    expect(screen.getByText(/3 of 4/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pick Track 2 higher' }));
    // 2nd comparison: mid = 0 -> Track 2 vs Track 1 (#1 of 2)
    fireEvent.click(screen.getByRole('button', { name: 'Pick Track 2 higher' }));

    // Track 4 of 4 inserting into [Track 2, Track 1, Track 0]:
    // 1st comparison: mid = 1 -> Track 3 vs Track 1 (#2 of 3)
    expect(screen.getByText(/4 of 4/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pick Track 3 higher' }));
    // Final comparison: mid = 0 -> Track 3 vs Track 2 (#1 of 3)
    fireEvent.click(screen.getByRole('button', { name: 'Pick Track 3 higher' }));

    // Now completed -> RankedListView
    expect(screen.getByText('Final Ranked List')).toBeInTheDocument();
    const rankedList = screen.getByRole('list', { name: 'Ranked tracks' });
    const items = within(rankedList).getAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent('Track 3');
    expect(items[1]).toHaveTextContent('Track 2');
    expect(items[2]).toHaveTextContent('Track 1');
    expect(items[3]).toHaveTextContent('Track 0');

    // Top 3 podium highlights exist
    expect(screen.getByTestId('podium-rank-1')).toHaveTextContent('Track 3');
    expect(screen.getByTestId('podium-rank-2')).toHaveTextContent('Track 2');
    expect(screen.getByTestId('podium-rank-3')).toHaveTextContent('Track 1');

    // Undo Last Choice from completed state returns to final matchup
    fireEvent.click(screen.getByRole('button', { name: 'Undo Last Choice' }));
    expect(screen.getByLabelText('Higher-Lower Comparison Arena')).toBeInTheDocument();
    expect(screen.getByText('Track 3')).toBeInTheDocument();
    expect(screen.getByText('Track 2')).toBeInTheDocument();

    // Pick Incumbent (Track 2) instead -> final order becomes Track 2, Track 3, Track 1, Track 0
    fireEvent.click(screen.getByRole('button', { name: 'Pick Track 2 higher' }));
    const updatedItems = within(
      screen.getByRole('list', { name: 'Ranked tracks' }),
    ).getAllByRole('listitem');
    expect(updatedItems[0]).toHaveTextContent('Track 2');
    expect(updatedItems[1]).toHaveTextContent('Track 3');
    expect(updatedItems[2]).toHaveTextContent('Track 1');
    expect(updatedItems[3]).toHaveTextContent('Track 0');
  });

  it('pauses/resets active audio when advancing matchups and supports keyboard shortcuts', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});

    const playlist = makePlaylist(3);
    render(<ArenaHarness playlist={playlist} />);

    // Start playing Track 1 preview
    fireEvent.click(screen.getByRole('button', { name: 'Play Track 1' }));
    expect(screen.getByRole('button', { name: 'Pause Track 1' })).toBeInTheDocument();

    // Use keyboard shortcut '1' to pick Challenger (Track 1)
    fireEvent.keyDown(window, { key: '1' });

    // Next matchup: Track 2 vs Track 1; audio should be stopped (no Pause button active)
    expect(screen.queryByRole('button', { name: /^Pause / })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play Track 2' })).toBeInTheDocument();
  });

  it('lazily fetches missing artwork and audio preview for imported Spotify tracks', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('0w5CRIokPrQAAq7OdIKesr')) {
          return new Response(
            JSON.stringify({
              ok: true,
              meta: {
                artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/save-world',
                previewUrl: 'https://p.scdn.co/mp3-preview/save-world',
                durationMs: 113333,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            meta: {
              artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/reality',
              previewUrl: 'https://p.scdn.co/mp3-preview/reality',
              durationMs: 181000,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    );

    const onTrackEnriched = vi.fn();
    const playlist: Playlist = {
      id: 'manual:spotify-export:0',
      source: 'manual',
      title: 'Exported Spotify Mix',
      artworkUrl: null,
      sourceUrl: '',
      tracks: [
        makeTrack(0, {
          id: 'spotify:0w5CRIokPrQAAq7OdIKesr',
          externalId: '0w5CRIokPrQAAq7OdIKesr',
          title: 'SAVE The World',
          artist: 'Toby Fox',
          artworkUrl: null,
          previewUrl: null,
          durationMs: null,
        }),
        makeTrack(1, {
          id: 'spotify:65X2rKeXgVceqex382wfuL',
          externalId: '65X2rKeXgVceqex382wfuL',
          title: 'Your Reality',
          artist: 'Dan Salvato',
          artworkUrl: null,
          previewUrl: null,
          durationMs: null,
        }),
      ],
    };

    render(
      <HigherLowerArena
        session={createRankingSession(playlist)}
        onCompare={vi.fn()}
        onUndo={vi.fn()}
        onReset={vi.fn()}
        onTrackEnriched={onTrackEnriched}
      />,
    );

    await waitFor(() => {
      expect(screen.getByAltText('SAVE The World artwork')).toHaveAttribute(
        'src',
        'https://image-cdn-ak.spotifycdn.com/image/save-world',
      );
      expect(
        screen.getByRole('button', { name: 'Play SAVE The World' }),
      ).toBeInTheDocument();
      expect(screen.getByAltText('Your Reality artwork')).toHaveAttribute(
        'src',
        'https://image-cdn-ak.spotifycdn.com/image/reality',
      );
      expect(
        screen.getByRole('button', { name: 'Play Your Reality' }),
      ).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(onTrackEnriched).toHaveBeenCalledTimes(2);
  });

  it('allows ending comparisons early with confirmation and resuming where left off', async () => {
    const playlist = makePlaylist(4, { title: 'Long Mix' });
    const session = submitComparison(createRankingSession(playlist), 'challenger');
    saveRankingSession(session);

    render(<MusicTierlistApp />);

    await waitFor(() => {
      expect(
        screen.getByLabelText('Higher-Lower Comparison Arena'),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Finish Early' }));
    expect(
      screen.getByRole('region', { name: 'Confirm finish early' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View Ranking Now' }));

    expect(
      screen.getByText('Partial Ranking (Ended Early)'),
    ).toBeInTheDocument();
    expect(screen.getByText(/2 of 4 tracks ranked/)).toBeInTheDocument();
    expect(loadRankingSession()?.endedEarly).toBe(true);

    const items = within(
      screen.getByRole('list', { name: 'Ranked tracks' }),
    ).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Track 1');
    expect(items[1]).toHaveTextContent('Track 0');

    // Resume Ranking returns directly to the arena at Track 3 of 4
    fireEvent.click(screen.getByRole('button', { name: 'Resume Ranking' }));
    expect(
      screen.getByLabelText('Higher-Lower Comparison Arena'),
    ).toBeInTheDocument();
    expect(screen.getByText(/3 of 4/)).toBeInTheDocument();
  });

  it('falls back to document.execCommand copy when navigator.clipboard is unavailable', async () => {
    const playlist = makePlaylist(2, { title: 'LAN Mix' });
    const origClipboard = Object.getOwnPropertyDescriptor(
      navigator,
      'clipboard',
    );
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    const execSpy = vi.fn().mockReturnValue(true);
    document.execCommand = execSpy;

    try {
      render(
        <RankedListView
          playlist={playlist}
          rankedTracks={playlist.tracks}
          onRankAnother={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Copy Markdown' }));

      await waitFor(() => {
        expect(screen.getByRole('status')).toHaveTextContent(
          'Copied Markdown list',
        );
      });
      expect(execSpy).toHaveBeenCalledWith('copy');
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
    }
  });

  it('restores missing Spotify artwork automatically when opening a #share= link', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          meta: {
            artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/shared-cover',
            previewUrl: null,
            durationMs: 113333,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const sharedTrack = makeTrack(0, {
      id: 'spotify:0w5CRIokPrQAAq7OdIKesr',
      externalId: '0w5CRIokPrQAAq7OdIKesr',
      title: 'SAVE The World',
      artist: 'Toby Fox',
      artworkUrl: null,
      externalUrl: 'https://open.spotify.com/track/0w5CRIokPrQAAq7OdIKesr',
    });
    const sharedPlaylist = makePlaylist(1, {
      title: 'Shared Without Img',
      source: 'manual',
      sourceUrl: '',
      tracks: [sharedTrack],
    });
    const encoded = encodeSharePayload(sharedPlaylist, [sharedTrack]);
    window.history.replaceState(null, '', `/#share=${encoded.payload}`);

    render(<MusicTierlistApp />);

    await waitFor(() => {
      const imgs = screen.getAllByAltText('SAVE The World artwork');
      expect(imgs.length).toBeGreaterThan(0);
      expect(imgs[0]).toHaveAttribute(
        'src',
        'https://image-cdn-ak.spotifycdn.com/image/shared-cover',
      );
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/track-meta?spotifyId=0w5CRIokPrQAAq7OdIKesr&kind=track',
    );
  });

  it('requires confirmation before discarding an active session via Switch Playlist', async () => {
    const playlist = makePlaylist(3, { title: 'Active Session' });
    const session = submitComparison(createRankingSession(playlist), 'challenger');
    saveRankingSession(session);

    render(<MusicTierlistApp />);

    await waitFor(() => {
      expect(
        screen.getByLabelText('Higher-Lower Comparison Arena'),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Switch Playlist' }));
    expect(
      screen.getByRole('region', { name: 'Confirm switch playlist' }),
    ).toBeInTheDocument();

    // Pressing Escape dismisses confirmation without discarding session
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(
      screen.queryByRole('region', { name: 'Confirm switch playlist' }),
    ).not.toBeInTheDocument();
    expect(loadRankingSession()).not.toBeNull();

    // Confirming Switch Anyway clears session and returns to input screen
    fireEvent.click(screen.getByRole('button', { name: 'Switch Playlist' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch Anyway' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Playlist URL')).toBeInTheDocument();
    });
    expect(loadRankingSession()).toBeNull();
  });

  it('virtualizes ranked lists with >100 tracks and requires confirmation on Rank Another Playlist', () => {
    const onRankAnother = vi.fn();
    const bigPlaylist = makePlaylist(250, { title: 'Mega Mix 250' });

    render(
      <RankedListView
        playlist={bigPlaylist}
        rankedTracks={bigPlaylist.tracks}
        onRankAnother={onRankAnother}
      />,
    );

    // Virtualized scroll container mounts only a small window of rows, not all 250
    expect(screen.getByTestId('virtualized-ranked-list')).toBeInTheDocument();
    const renderedRows = within(
      screen.getByRole('list', { name: 'Ranked tracks' }),
    ).getAllByRole('listitem');
    expect(renderedRows.length).toBeLessThan(60);
    expect(renderedRows.length).toBeGreaterThan(5);

    // Clicking Rank Another Playlist opens inline confirmation instead of clearing immediately
    fireEvent.click(
      screen.getByRole('button', { name: 'Rank Another Playlist' }),
    );
    expect(onRankAnother).not.toHaveBeenCalled();
    expect(
      screen.getByRole('region', { name: 'Confirm rank another playlist' }),
    ).toBeInTheDocument();

    // Confirming Start New invokes onRankAnother
    fireEvent.click(screen.getByRole('button', { name: 'Start New' }));
    expect(onRankAnother).toHaveBeenCalledTimes(1);
  });
});

describe('PlaylistInput, Session Persistence, and URL Precedence', () => {
  it('supports manual import fallback and displays structured API errors', async () => {
    const onLoaded = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'PRIVATE_OR_UNAVAILABLE',
            message: 'This playlist is private.',
          },
        }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<PlaylistInput onPlaylistLoaded={onLoaded} />);

    fireEvent.change(screen.getByLabelText('Playlist URL'), {
      target: { value: 'https://open.spotify.com/playlist/abc123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Load Playlist' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('PRIVATE_OR_UNAVAILABLE');
    });

    // Switch to manual import via helpful CTA
    fireEvent.click(
      screen.getByRole('button', { name: 'Switch to Manual / File Import' }),
    );
    fireEvent.change(screen.getByLabelText(/Paste Track List/i), {
      target: { value: 'Artist A - Song One\nArtist B - Song Two' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Import Tracks & Start Ranking' }),
    );

    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(onLoaded.mock.calls[0][0].tracks).toHaveLength(2);
  });

  it('imports Spotify Account Data Playlist1.json and lets user pick a playlist', async () => {
    const onLoaded = vi.fn();
    render(<PlaylistInput onPlaylistLoaded={onLoaded} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Manual / File Import' }));

    const playlistExport = JSON.stringify({
      playlists: [
        {
          name: 'First Mix',
          items: [
            {
              track: {
                trackName: 'Song One',
                artistName: 'Artist One',
                trackUri: 'spotify:track:0w5CRIokPrQAAq7OdIKesr',
              },
            },
          ],
        },
        {
          name: 'Second Mix',
          items: [
            {
              track: {
                trackName: 'Song Two',
                artistName: 'Artist Two',
                trackUri: 'spotify:track:21DN9F04vn9eCW5PA2AAVN',
              },
            },
            {
              track: {
                trackName: 'Song Three',
                artistName: 'Artist Three',
                trackUri: 'spotify:track:5W3cjX2J3tjhG8zb6u0qHn',
              },
            },
          ],
        },
      ],
    });

    const file = new File([playlistExport], 'Playlist1.json', {
      type: 'application/json',
    });
    const fileInput = screen.getByLabelText(/Upload \.txt/i);
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Imported playlists' })).toBeInTheDocument();
    });

    expect(screen.getByText('First Mix')).toBeInTheDocument();
    expect(screen.getByText('Second Mix')).toBeInTheDocument();

    const rankButtons = screen.getAllByRole('button', { name: 'Rank Playlist' });
    fireEvent.click(rankButtons[1]);

    expect(onLoaded).toHaveBeenCalledTimes(1);
    expect(onLoaded.mock.calls[0][0].title).toBe('Second Mix');
    expect(onLoaded.mock.calls[0][0].tracks).toHaveLength(2);
    expect(onLoaded.mock.calls[0][0].tracks[0].embedUrl).toBe(
      'https://open.spotify.com/embed/track/21DN9F04vn9eCW5PA2AAVN',
    );
  });

  it('persists session safely, clears corrupt JSON, and falls back on QuotaExceededError', () => {
    localStorage.setItem(SESSION_STORAGE_KEY, '{corrupt json');
    expect(loadRankingSession()).toBeNull();
    expect(localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();

    const playlist = makePlaylist(3);
    const session = submitComparison(createRankingSession(playlist), 'challenger');
    expect(session.history).toHaveLength(1);

    // First setItem throws QuotaExceededError, second succeeds (stripped history)
    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementationOnce(() => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      });

    saveRankingSession(session);
    expect(setItemSpy).toHaveBeenCalledTimes(2);
    const loaded = loadRankingSession();
    expect(loaded).not.toBeNull();
    expect(loaded?.history).toEqual([]);

    // Both failing fails softly without throwing
    setItemSpy.mockImplementation(() => {
      throw new Error('Storage disabled');
    });
    expect(() => saveRankingSession(session)).not.toThrow();
    clearRankingSession();
  });

  it('respects #share= URL precedence without overwriting saved localStorage session', async () => {
    const myPlaylist = makePlaylist(3, { title: 'My Saved Mix' });
    const mySession = createRankingSession(myPlaylist);
    saveRankingSession(mySession);

    const sharedPlaylist = makePlaylist(2, { title: 'Friend Shared List' });
    const encoded = encodeSharePayload(sharedPlaylist, sharedPlaylist.tracks);
    window.history.replaceState(null, '', `/#share=${encoded.payload}`);

    render(<MusicTierlistApp />);

    await waitFor(() => {
      expect(screen.getByText('Friend Shared List')).toBeInTheDocument();
    });
    expect(screen.getByText('Shared Ranking (Read-Only)')).toBeInTheDocument();

    // localStorage session was NOT overwritten or cleared
    expect(loadRankingSession()?.playlist.title).toBe('My Saved Mix');

    // Clicking Back to My Session restores saved session
    fireEvent.click(screen.getByRole('button', { name: 'Back to My Session' }));
    await waitFor(() => {
      expect(screen.getByText('My Saved Mix')).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Higher-Lower Comparison Arena')).toBeInTheDocument();
  });

  it('falls through on corrupt #share= and auto-loads ?playlist= query parameter', async () => {
    const playlist = makePlaylist(2, { title: 'Challenge Playlist' });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, playlist }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    window.history.replaceState(
      null,
      '',
      '/?playlist=https%3A%2F%2Fopen.spotify.com%2Fplaylist%2Fpl-test#share=corrupt!!!',
    );

    render(<MusicTierlistApp />);

    await waitFor(() => {
      expect(screen.getByText('Challenge Playlist')).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/playlist',
      expect.objectContaining({
        method: 'POST',
      }),
    );
    expect(screen.getByLabelText('Higher-Lower Comparison Arena')).toBeInTheDocument();
  });

  it('surfaces friendly urlTooLong notice on huge playlists and hides Challenge Link on manual playlists', () => {
    const hugePlaylist = makePlaylist(300, {
      source: 'manual',
      sourceUrl: '',
      tracks: Array.from({ length: 300 }, (_, i) =>
        makeTrack(i, {
          source: 'manual',
          title: `Very Long Track Title Number ${i} With Extra Words`,
          artist: `Some Long Artist Name ${i}`,
        }),
      ),
    });

    render(
      <RankedListView
        playlist={hugePlaylist}
        rankedTracks={hugePlaylist.tracks}
        onRankAnother={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('button', { name: 'Copy Challenge Link' }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy Shareable Link' }));
    expect(screen.getByRole('status')).toHaveTextContent(/too large/i);
  });

  it('clears manual import errors when editing playlist title or track text', () => {
    render(<PlaylistInput onPlaylistLoaded={vi.fn()} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Manual / File Import' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Import Tracks & Start Ranking' }),
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Playlist Name (optional)'), {
      target: { value: 'Night Drive' },
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: 'Import Tracks & Start Ranking' }),
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Paste Track List/i), {
      target: { value: 'M83 - Midnight City' },
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('aborts in-flight ?playlist= auto-load on Cancel and on tab switch', async () => {
    const signals: AbortSignal[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          const sig = init?.signal;
          if (sig) {
            signals.push(sig);
            sig.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          }
        }),
    );

    window.history.replaceState(
      null,
      '',
      '/?playlist=https%3A%2F%2Fopen.spotify.com%2Fplaylist%2Fpl-abort-1',
    );

    const { unmount } = render(<MusicTierlistApp />);

    const cancelBtn = await screen.findByRole('button', { name: 'Cancel' });
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);

    fireEvent.click(cancelBtn);
    expect(signals[0].aborted).toBe(true);
    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Cancel' }),
      ).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    unmount();

    // Also aborts when switching to Manual / File Import tab
    window.history.replaceState(
      null,
      '',
      '/?playlist=https%3A%2F%2Fopen.spotify.com%2Fplaylist%2Fpl-abort-2',
    );
    render(<MusicTierlistApp />);

    await screen.findByRole('button', { name: 'Cancel' });
    expect(signals).toHaveLength(2);
    expect(signals[1].aborted).toBe(false);

    fireEvent.click(screen.getByRole('tab', { name: 'Manual / File Import' }));
    expect(signals[1].aborted).toBe(true);
    expect(screen.getByLabelText(/Paste Track List/i)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows download feedback toast in RankedListView for .md, .csv, and .json exports', () => {
    const playlist = makePlaylist(2, { title: 'Download Toast Mix' });
    const origCreateObjectURL = Object.getOwnPropertyDescriptor(
      URL,
      'createObjectURL',
    );
    const origRevokeObjectURL = Object.getOwnPropertyDescriptor(
      URL,
      'revokeObjectURL',
    );
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:mock-url'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      render(
        <RankedListView
          playlist={playlist}
          rankedTracks={playlist.tracks}
          onRankAnother={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Download .md' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        /Downloaded download-toast-mix\.md/,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Download .csv' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        /Downloaded download-toast-mix\.csv/,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Download .json' }));
      expect(screen.getByRole('status')).toHaveTextContent(
        /Downloaded download-toast-mix\.json/,
      );

      expect(clickSpy).toHaveBeenCalledTimes(3);
    } finally {
      if (origCreateObjectURL) {
        Object.defineProperty(URL, 'createObjectURL', origCreateObjectURL);
      } else {
        delete (URL as { createObjectURL?: unknown }).createObjectURL;
      }
      if (origRevokeObjectURL) {
        Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectURL);
      } else {
        delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
      }
    }
  });

  it('renders keyboard legend in HigherLowerArena and quiet footer in MusicTierlistApp', async () => {
    const playlist = makePlaylist(3, { title: 'Legend Mix' });
    const { unmount } = render(
      <HigherLowerArena
        session={createRankingSession(playlist)}
        onCompare={vi.fn()}
        onUndo={vi.fn()}
        onReset={vi.fn()}
      />,
    );

    expect(screen.getByText(/Pick Challenger/)).toBeInTheDocument();
    expect(screen.getByText(/Pick Incumbent/)).toBeInTheDocument();
    unmount();

    render(<MusicTierlistApp />);
    await act(async () => {
      await Promise.resolve();
    });
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent(/Runs locally in your browser/i);
    expect(footer).toHaveTextContent(/No account or database required/i);
  });

  it('auto-removes exact duplicate songs on import when enabled and allows keeping them when unchecked', () => {
    const onPlaylistLoaded = vi.fn();
    render(<PlaylistInput onPlaylistLoaded={onPlaylistLoaded} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Manual / File Import' }));
    const checkbox = screen.getByLabelText(
      /Remove exact duplicate songs automatically on load/i,
    ) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    const textarea = screen.getByLabelText(/Paste Track List/i);
    fireEvent.change(textarea, {
      target: {
        value:
          'Aimer - Brave Shine\naimer - brave shine\nLiSA - crossing field',
      },
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Import Tracks & Start Ranking/i }),
    );

    expect(onPlaylistLoaded).toHaveBeenCalledTimes(1);
    expect(onPlaylistLoaded.mock.calls[0][0].tracks).toHaveLength(2);
    expect(onPlaylistLoaded.mock.calls[0][1]).toEqual({ duplicatesRemoved: 1 });

    // Unchecking preserves duplicates
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    fireEvent.click(
      screen.getByRole('button', { name: /Import Tracks & Start Ranking/i }),
    );

    expect(onPlaylistLoaded).toHaveBeenCalledTimes(2);
    expect(onPlaylistLoaded.mock.calls[1][0].tracks).toHaveLength(3);
    expect(onPlaylistLoaded.mock.calls[1][1]).toEqual({ duplicatesRemoved: 0 });
  });

  it('highlights possible duplicates in HigherLowerArena, removes them, and restores on undo', async () => {
    const playlist = makePlaylist(3, {
      title: 'Dup Check Mix',
      tracks: [
        makeTrack(0, { title: 'Brave Shine', artist: 'Aimer' }),
        makeTrack(1, { title: 'Brave Shine (TV Size)', artist: 'Aimer' }),
        makeTrack(2, { title: 'crossing field', artist: 'LiSA' }),
      ],
    });

    saveRankingSession(createRankingSession(playlist));
    render(<MusicTierlistApp />);

    await waitFor(() => {
      expect(
        screen.getByRole('region', { name: 'Higher-Lower Comparison Arena' }),
      ).toBeInTheDocument();
    });

    // Edition variant should show Possible duplicate hint on Challenger card
    const challengerCard = screen.getByTestId('track-card-challenger');
    expect(
      within(challengerCard).getByText('Possible duplicate'),
    ).toBeInTheDocument();

    // Remove the duplicate Challenger
    fireEvent.click(
      within(challengerCard).getByRole('button', {
        name: 'Remove Brave Shine (TV Size) as duplicate',
      }),
    );

    // Next track (crossing field) should immediately take over, with undo notice
    expect(
      screen.getByText(/Removed "Brave Shine \(TV Size\)" as duplicate/i),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('track-card-challenger')).getByText(
        'crossing field',
      ),
    ).toBeInTheDocument();

    // Verify localStorage saved the removal delta cleanly
    const reloaded = loadRankingSession();
    expect(reloaded?.playlist.tracks).toHaveLength(2);
    expect(reloaded?.history).toHaveLength(1);

    // Undo restores Brave Shine (TV Size)
    fireEvent.click(screen.getByRole('button', { name: 'Undo removal' }));
    expect(
      within(screen.getByTestId('track-card-challenger')).getByText(
        'Brave Shine (TV Size)',
      ),
    ).toBeInTheDocument();
  });

  it('allows removing duplicate tracks in RankedListView and undoing, while hiding remove in read-only mode', async () => {
    const playlist = makePlaylist(2, {
      title: 'Final Dup Mix',
      tracks: [
        makeTrack(0, { title: 'Track Alpha', artist: 'Artist A' }),
        makeTrack(1, { title: 'Track Alpha (Remastered)', artist: 'Artist A' }),
      ],
    });

    let session = createRankingSession(playlist);
    session = submitComparison(session, 'incumbent');
    saveRankingSession(session);

    render(<MusicTierlistApp />);

    await waitFor(() => {
      expect(
        screen.getByRole('region', { name: 'Final Ranked List' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Remove Track Alpha (Remastered) as duplicate',
      }),
    );

    expect(screen.getByText('Complete Ranking (1–1)')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Remove .* as duplicate/i }),
    ).not.toBeInTheDocument();

    // Undo restores the removed track
    fireEvent.click(screen.getByRole('button', { name: 'Undo Last Choice' }));
    expect(screen.getByText('Complete Ranking (1–2)')).toBeInTheDocument();
  });
});
