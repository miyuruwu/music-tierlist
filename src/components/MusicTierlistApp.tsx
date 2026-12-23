'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createRankingSession,
  finishSessionEarly,
  getRankedTracks,
  removeMatchupTrack,
  removeRankedTrack,
  resumeEarlySession,
  submitComparison,
  undoLastComparison,
  type ChoiceSide,
  type RankingSession,
} from '@/lib/ranking/engine';
import { decodeSharePayload, type SharedRankingPayload } from '@/lib/share/export';
import {
  clearRankingSession,
  loadRankingSession,
  saveRankingSession,
} from '@/lib/storage/session';
import type { Playlist, Track } from '@/lib/types';
import {
  HigherLowerArena,
  type TrackMetaPatch,
} from '@/components/HigherLowerArena';
import { IconDisc } from '@/components/Icons';
import {
  PlaylistInput,
  type PlaylistLoadMeta,
} from '@/components/PlaylistInput';
import { RankedListView } from '@/components/RankedListView';

type AppState =
  | {
      kind: 'input';
      initialUrl?: string;
      autoLoadInitialUrl?: boolean;
      notice?: string | null;
      savedSession?: RankingSession | null;
    }
  | { kind: 'ranking'; session: RankingSession; notice?: string | null }
  | { kind: 'completed'; session: RankingSession; notice?: string | null }
  | {
      kind: 'shared';
      shared: SharedRankingPayload;
      hasSavedSession: boolean;
    };

const SPOTIFY_TRACK_URL_RE =
  /^https?:\/\/open\.spotify\.com\/(track|episode)\/([A-Za-z0-9]{22})(?:[/?#]|$)/i;
const YOUTUBE_VIDEO_URL_RE =
  /^https?:\/\/(?:(?:www|m|music)\.)?(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtu\.be\/)([A-Za-z0-9_-]{11})(?:[&#?]|$)/i;

function sharedPayloadToViewData(shared: SharedRankingPayload): {
  playlist: Playlist;
  rankedTracks: Track[];
} {
  const tracks: Track[] = shared.tracks.map((entry, idx) => {
    const externalUrl = entry.u ?? null;
    const spotifyMatch = externalUrl
      ? SPOTIFY_TRACK_URL_RE.exec(externalUrl)
      : null;
    const youtubeMatch = externalUrl
      ? YOUTUBE_VIDEO_URL_RE.exec(externalUrl)
      : null;

    const externalId = spotifyMatch
      ? spotifyMatch[2]
      : youtubeMatch
        ? youtubeMatch[1]
        : undefined;

    const trackSource = spotifyMatch
      ? 'spotify'
      : youtubeMatch
        ? 'youtube'
        : shared.source;

    const derivedArtwork =
      entry.img ??
      (youtubeMatch
        ? `https://i.ytimg.com/vi/${youtubeMatch[1]}/hqdefault.jpg`
        : null);

    const embedUrl = spotifyMatch
      ? `https://open.spotify.com/embed/${spotifyMatch[1].toLowerCase()}/${spotifyMatch[2]}`
      : youtubeMatch
        ? `https://www.youtube.com/embed/${youtubeMatch[1]}`
        : null;

    return {
      id: `shared:${idx}`,
      ...(externalId ? { externalId } : {}),
      source: trackSource,
      title: entry.t,
      artist: entry.a,
      artworkUrl: derivedArtwork,
      previewUrl: null,
      embedUrl,
      externalUrl,
      durationMs: null,
      originalIndex: idx,
    };
  });

  return {
    playlist: {
      id: 'shared:playlist',
      source: shared.source,
      title: shared.title,
      artworkUrl: tracks[0]?.artworkUrl ?? null,
      sourceUrl: shared.sourceUrl,
      tracks,
    },
    rankedTracks: tracks,
  };
}

function resolveInitialAppState(): AppState {
  if (typeof window === 'undefined') {
    return { kind: 'input' };
  }

  const hash = window.location.hash ?? '';
  let notice: string | null = null;

  // 1. Highest priority: #share=<payload>
  if (hash.startsWith('#share=')) {
    const decoded = decodeSharePayload(hash);
    if (decoded) {
      const saved = loadRankingSession();
      return {
        kind: 'shared',
        shared: decoded,
        hasSavedSession: saved !== null,
      };
    }
    notice = 'The shared ranking link was invalid or corrupted.';
  }

  // 2. Second priority: ?playlist=<url>
  const searchParams = new URLSearchParams(window.location.search);
  const playlistParam = searchParams.get('playlist')?.trim() ?? '';
  const saved = loadRankingSession();

  if (playlistParam) {
    return {
      kind: 'input',
      initialUrl: playlistParam,
      autoLoadInitialUrl: true,
      notice,
      savedSession: saved,
    };
  }

  // 3. Third priority: saved localStorage session
  if (saved) {
    return saved.status === 'completed'
      ? { kind: 'completed', session: saved }
      : { kind: 'ranking', session: saved };
  }

  return { kind: 'input', notice };
}

function clearBrowserUrlParams() {
  if (typeof window === 'undefined') return;
  if (window.location.search || window.location.hash) {
    window.history.replaceState(null, '', window.location.pathname);
  }
}

export function MusicTierlistApp() {
  // Render landing input immediately during SSR for instant LCP and crawlable HTML,
  // then hydrate into #share=, ?playlist=, or saved localStorage session on mount.
  const [state, setState] = useState<AppState>({ kind: 'input' });
  const pendingSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestEnrichedSessionRef = useRef<RankingSession | null>(null);

  const flushDebouncedSave = useCallback(() => {
    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
    }
    if (latestEnrichedSessionRef.current) {
      saveRankingSession(latestEnrichedSessionRef.current);
      latestEnrichedSessionRef.current = null;
    }
  }, []);

  const scheduleDebouncedSave = useCallback((session: RankingSession) => {
    latestEnrichedSessionRef.current = session;
    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
    }
    pendingSaveTimerRef.current = setTimeout(() => {
      pendingSaveTimerRef.current = null;
      if (latestEnrichedSessionRef.current) {
        saveRankingSession(latestEnrichedSessionRef.current);
        latestEnrichedSessionRef.current = null;
      }
    }, 400);
  }, []);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setState(resolveInitialAppState());
      }
    });

    const onHashChange = () => {
      setState(resolveInitialAppState());
    };

    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
      flushDebouncedSave();
    };
  }, [flushDebouncedSave]);

  const handlePlaylistLoaded = useCallback(
    (playlist: Playlist, meta?: PlaylistLoadMeta) => {
      flushDebouncedSave();
      const session = createRankingSession(playlist);
      saveRankingSession(session);
      clearBrowserUrlParams();

      const removed = meta?.duplicatesRemoved ?? 0;
      const notice =
        removed > 0
          ? `Removed ${removed} exact duplicate ${removed === 1 ? 'song' : 'songs'} automatically on load.`
          : null;

      setState(
        session.status === 'completed'
          ? { kind: 'completed', session, notice }
          : { kind: 'ranking', session, notice },
      );
    },
    [flushDebouncedSave],
  );

  const handleCompare = useCallback(
    (winner: ChoiceSide) => {
      setState((prev) => {
        if (prev.kind !== 'ranking') return prev;
        const next = submitComparison(prev.session, winner);
        if (pendingSaveTimerRef.current) {
          clearTimeout(pendingSaveTimerRef.current);
          pendingSaveTimerRef.current = null;
          latestEnrichedSessionRef.current = null;
        }
        saveRankingSession(next);
        return next.status === 'completed'
          ? { kind: 'completed', session: next }
          : { kind: 'ranking', session: next };
      });
    },
    [],
  );

  const handleRemoveMatchupTrack = useCallback((side: ChoiceSide) => {
    setState((prev) => {
      if (prev.kind !== 'ranking') return prev;
      const next = removeMatchupTrack(prev.session, side);
      if (next === prev.session) return prev;
      if (pendingSaveTimerRef.current) {
        clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
        latestEnrichedSessionRef.current = null;
      }
      saveRankingSession(next);
      if (next.status === 'completed') {
        const removedTitle =
          next.history[next.history.length - 1]?.removedTrack?.track.title;
        return {
          kind: 'completed',
          session: next,
          notice: removedTitle
            ? `Removed "${removedTitle}" as duplicate.`
            : null,
        };
      }
      return { kind: 'ranking', session: next };
    });
  }, []);

  const handleRemoveRankedTrack = useCallback((trackId: string) => {
    setState((prev) => {
      if (prev.kind !== 'completed') return prev;
      const next = removeRankedTrack(prev.session, trackId);
      if (next === prev.session) return prev;
      if (pendingSaveTimerRef.current) {
        clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
        latestEnrichedSessionRef.current = null;
      }
      saveRankingSession(next);
      return { kind: 'completed', session: next };
    });
  }, []);

  const handleUndo = useCallback(() => {
    setState((prev) => {
      if (prev.kind !== 'ranking' && prev.kind !== 'completed') return prev;
      const next = undoLastComparison(prev.session);
      if (next === prev.session) return prev;
      if (pendingSaveTimerRef.current) {
        clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
        latestEnrichedSessionRef.current = null;
      }
      saveRankingSession(next);
      return next.status === 'completed'
        ? { kind: 'completed', session: next }
        : { kind: 'ranking', session: next };
    });
  }, []);

  const handleFinishEarly = useCallback(() => {
    setState((prev) => {
      if (prev.kind !== 'ranking') return prev;
      const next = finishSessionEarly(prev.session);
      if (pendingSaveTimerRef.current) {
        clearTimeout(pendingSaveTimerRef.current);
        pendingSaveTimerRef.current = null;
        latestEnrichedSessionRef.current = null;
      }
      saveRankingSession(next);
      return { kind: 'completed', session: next };
    });
  }, []);

  const handleResumeEarly = useCallback(() => {
    setState((prev) => {
      if (prev.kind !== 'completed') return prev;
      const next = resumeEarlySession(prev.session);
      if (next === prev.session) return prev;
      saveRankingSession(next);
      return { kind: 'ranking', session: next };
    });
  }, []);

  const handleTrackEnriched = useCallback(
    (trackId: string, patch: TrackMetaPatch) => {
      setState((prev) => {
        if (prev.kind !== 'ranking' && prev.kind !== 'completed') return prev;
        let changed = false;
        const updatedTracks = prev.session.playlist.tracks.map((track) => {
          if (track.id !== trackId) return track;
          const nextArtwork = track.artworkUrl ?? patch.artworkUrl;
          const nextPreview = track.previewUrl ?? patch.previewUrl;
          const nextDuration = track.durationMs ?? patch.durationMs;
          if (
            nextArtwork === track.artworkUrl &&
            nextPreview === track.previewUrl &&
            nextDuration === track.durationMs
          ) {
            return track;
          }
          changed = true;
          return {
            ...track,
            artworkUrl: nextArtwork,
            previewUrl: nextPreview,
            durationMs: nextDuration,
          };
        });

        if (!changed) return prev;

        const nextSession: RankingSession = {
          ...prev.session,
          playlist: {
            ...prev.session.playlist,
            tracks: updatedTracks,
          },
        };
        scheduleDebouncedSave(nextSession);
        return { ...prev, session: nextSession };
      });
    },
    [scheduleDebouncedSave],
  );

  const handleRankAnother = useCallback(() => {
    if (pendingSaveTimerRef.current) {
      clearTimeout(pendingSaveTimerRef.current);
      pendingSaveTimerRef.current = null;
      latestEnrichedSessionRef.current = null;
    }
    setState((prev) => {
      if (prev.kind === 'shared') {
        if (typeof window !== 'undefined' && window.location.hash) {
          window.history.replaceState(
            null,
            '',
            `${window.location.pathname}${window.location.search}`,
          );
        }
        const saved = loadRankingSession();
        return { kind: 'input', savedSession: saved };
      }

      clearRankingSession();
      clearBrowserUrlParams();
      return { kind: 'input' };
    });
  }, []);

  const handleBackToSession = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
    }
    const saved = loadRankingSession();
    if (saved) {
      setState(
        saved.status === 'completed'
          ? { kind: 'completed', session: saved }
          : { kind: 'ranking', session: saved },
      );
      return;
    }
    setState({ kind: 'input' });
  }, []);

  const handleResumeSavedSession = useCallback(() => {
    const saved = loadRankingSession();
    if (!saved) return;
    clearBrowserUrlParams();
    setState(
      saved.status === 'completed'
        ? { kind: 'completed', session: saved }
        : { kind: 'ranking', session: saved },
    );
  }, []);

  const stageLabel =
    state.kind === 'ranking'
      ? 'Listening deck'
      : state.kind === 'completed'
        ? 'Final catalog'
        : state.kind === 'shared'
          ? 'Shared list'
          : 'Head-to-head ranker';

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-page)]">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-6 sm:px-8">
          <div className="flex min-w-0 items-center gap-2 text-[var(--text-primary)]">
            <IconDisc className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="truncate text-base font-medium leading-none tracking-[-0.01em]">
              Playlist Tierlist
            </span>
          </div>
          <span className="shrink-0 font-mono text-xs text-[var(--text-muted)]">
            {stageLabel}
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-6 py-8 sm:px-8 sm:py-12">
        {state.kind === 'input' && (
          <div className="animate-enter space-y-6">
            {state.savedSession && (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3 text-sm text-[var(--text-secondary)]">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                  />
                  <span className="truncate">
                    Saved session for{' '}
                    <span className="font-medium text-[var(--text-primary)]">
                      {state.savedSession.playlist.title}
                    </span>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleResumeSavedSession}
                  className="min-h-8 shrink-0 rounded-lg bg-[var(--text-primary)] px-3 py-1.5 text-xs font-medium text-[var(--bg-recessed)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
                >
                  Resume Saved Session
                </button>
              </div>
            )}

            <PlaylistInput
              onPlaylistLoaded={handlePlaylistLoaded}
              initialUrl={state.initialUrl}
              autoLoadInitialUrl={state.autoLoadInitialUrl}
              initialNotice={state.notice}
            />
          </div>
        )}

        {state.kind === 'ranking' && (
          <div className="animate-enter">
            <HigherLowerArena
              session={state.session}
              onCompare={handleCompare}
              onRemoveTrack={handleRemoveMatchupTrack}
              onUndo={handleUndo}
              onReset={handleRankAnother}
              onFinishEarly={handleFinishEarly}
              onTrackEnriched={handleTrackEnriched}
              initialNotice={state.notice}
            />
          </div>
        )}

        {state.kind === 'completed' && (
          <div className="animate-enter">
            <RankedListView
              playlist={state.session.playlist}
              rankedTracks={getRankedTracks(state.session)}
              comparisonsCompleted={state.session.comparisonsCompleted}
              isPartial={Boolean(state.session.endedEarly)}
              totalPlaylistTracks={state.session.playlist.tracks.length}
              onResumeRanking={
                state.session.endedEarly ? handleResumeEarly : undefined
              }
              canUndo={state.session.history.length > 0}
              onUndo={handleUndo}
              onRemoveTrack={handleRemoveRankedTrack}
              onRankAnother={handleRankAnother}
              onTrackEnriched={handleTrackEnriched}
              initialNotice={state.notice}
            />
          </div>
        )}

        {state.kind === 'shared' && (() => {
          const viewData = sharedPayloadToViewData(state.shared);
          return (
            <div className="animate-enter">
              <RankedListView
                playlist={viewData.playlist}
                rankedTracks={viewData.rankedTracks}
                isReadOnly
                hasSavedSession={state.hasSavedSession}
                onBackToSession={handleBackToSession}
                onRankAnother={handleRankAnother}
              />
            </div>
          );
        })()}
      </main>

      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-page)]">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-center px-6 py-5 text-center sm:px-8">
          <p className="font-mono text-xs text-[var(--text-muted)]">
            Runs locally in your browser · No account or database required
          </p>
        </div>
      </footer>
    </div>
  );
}
