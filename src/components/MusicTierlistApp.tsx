'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  createRankingSession,
  getRankedTracks,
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
import { HigherLowerArena } from '@/components/HigherLowerArena';
import { PlaylistInput } from '@/components/PlaylistInput';
import { RankedListView } from '@/components/RankedListView';

type AppState =
  | { kind: 'booting' }
  | {
      kind: 'input';
      initialUrl?: string;
      autoLoadInitialUrl?: boolean;
      notice?: string | null;
      savedSession?: RankingSession | null;
    }
  | { kind: 'ranking'; session: RankingSession }
  | { kind: 'completed'; session: RankingSession }
  | {
      kind: 'shared';
      shared: SharedRankingPayload;
      hasSavedSession: boolean;
    };

function sharedPayloadToViewData(shared: SharedRankingPayload): {
  playlist: Playlist;
  rankedTracks: Track[];
} {
  const tracks: Track[] = shared.tracks.map((entry, idx) => ({
    id: `shared:${idx}`,
    source: shared.source,
    title: entry.t,
    artist: entry.a,
    artworkUrl: entry.img ?? null,
    previewUrl: null,
    embedUrl: null,
    externalUrl: entry.u ?? null,
    durationMs: null,
    originalIndex: idx,
  }));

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
    return { kind: 'booting' };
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
  const [state, setState] = useState<AppState>({ kind: 'booting' });

  useEffect(() => {
    setState(resolveInitialAppState());

    const onHashChange = () => {
      const hash = window.location.hash ?? '';
      if (hash.startsWith('#share=')) {
        const decoded = decodeSharePayload(hash);
        if (decoded) {
          const saved = loadRankingSession();
          setState({
            kind: 'shared',
            shared: decoded,
            hasSavedSession: saved !== null,
          });
        }
      }
    };

    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handlePlaylistLoaded = useCallback((playlist: Playlist) => {
    const session = createRankingSession(playlist);
    saveRankingSession(session);
    clearBrowserUrlParams();

    setState(
      session.status === 'completed'
        ? { kind: 'completed', session }
        : { kind: 'ranking', session },
    );
  }, []);

  const handleCompare = useCallback((winner: ChoiceSide) => {
    setState((prev) => {
      if (prev.kind !== 'ranking') return prev;
      const next = submitComparison(prev.session, winner);
      saveRankingSession(next);
      return next.status === 'completed'
        ? { kind: 'completed', session: next }
        : { kind: 'ranking', session: next };
    });
  }, []);

  const handleUndo = useCallback(() => {
    setState((prev) => {
      if (prev.kind !== 'ranking' && prev.kind !== 'completed') return prev;
      const next = undoLastComparison(prev.session);
      if (next === prev.session) return prev;
      saveRankingSession(next);
      return next.status === 'completed'
        ? { kind: 'completed', session: next }
        : { kind: 'ranking', session: next };
    });
  }, []);

  const handleRankAnother = useCallback(() => {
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

  return (
    <main className="mx-auto min-h-screen w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      {state.kind === 'booting' && (
        <div className="flex min-h-[40vh] items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
        </div>
      )}

      {state.kind === 'input' && (
        <div className="space-y-6">
          {state.savedSession && (
            <div className="mx-auto flex w-full max-w-3xl flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-400/35 bg-indigo-500/10 px-4 py-3 text-sm text-indigo-100">
              <span>
                You have a saved ranking session for{' '}
                <strong className="font-semibold text-white">
                  {state.savedSession.playlist.title}
                </strong>
                .
              </span>
              <button
                type="button"
                onClick={handleResumeSavedSession}
                className="rounded-lg bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-400"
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
        <HigherLowerArena
          session={state.session}
          onCompare={handleCompare}
          onUndo={handleUndo}
          onReset={handleRankAnother}
        />
      )}

      {state.kind === 'completed' && (
        <RankedListView
          playlist={state.session.playlist}
          rankedTracks={getRankedTracks(state.session)}
          comparisonsCompleted={state.session.comparisonsCompleted}
          canUndo={state.session.history.length > 0}
          onUndo={handleUndo}
          onRankAnother={handleRankAnother}
        />
      )}

      {state.kind === 'shared' && (() => {
        const viewData = sharedPayloadToViewData(state.shared);
        return (
          <RankedListView
            playlist={viewData.playlist}
            rankedTracks={viewData.rankedTracks}
            isReadOnly
            hasSavedSession={state.hasSavedSession}
            onBackToSession={handleBackToSession}
            onRankAnother={handleRankAnother}
          />
        );
      })()}
    </main>
  );
}
