'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  getCurrentMatchup,
  getRankingProgress,
  type ChoiceSide,
  type RankingSession,
} from '@/lib/ranking/engine';
import { TrackCard } from '@/components/TrackCard';

export interface HigherLowerArenaProps {
  session: RankingSession;
  onCompare: (winner: ChoiceSide) => void;
  onUndo: () => void;
  onReset: () => void;
}

export function HigherLowerArena({
  session,
  onCompare,
  onUndo,
  onReset,
}: HigherLowerArenaProps) {
  const matchup = getCurrentMatchup(session);
  const progress = getRankingProgress(session);

  const matchupKey = matchup
    ? `${session.playlist.id}:${session.nextIndex}:${session.low}:${session.high}:${session.comparisonsCompleted}`
    : 'none';

  const [activeAudio, setActiveAudio] = useState<{
    trackId: string;
    matchupKey: string;
  } | null>(null);

  const activeAudioTrackId =
    activeAudio && activeAudio.matchupKey === matchupKey
      ? activeAudio.trackId
      : null;

  const canUndo = session.history.length > 0;

  const handleCompare = useCallback(
    (winner: ChoiceSide) => {
      setActiveAudio(null);
      onCompare(winner);
    },
    [onCompare],
  );

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    setActiveAudio(null);
    onUndo();
  }, [canUndo, onUndo]);

  const handleReset = useCallback(() => {
    setActiveAudio(null);
    onReset();
  }, [onReset]);

  const handleTogglePlay = useCallback(
    (trackId: string) => {
      setActiveAudio((prev) => {
        if (prev && prev.matchupKey === matchupKey && prev.trackId === trackId) {
          return null;
        }
        return { trackId, matchupKey };
      });
    },
    [matchupKey],
  );

  const handlePlaybackEnded = useCallback(
    (trackId: string) => {
      setActiveAudio((prev) => {
        if (prev && prev.matchupKey === matchupKey && prev.trackId === trackId) {
          return null;
        }
        return prev;
      });
    },
    [matchupKey],
  );

  useEffect(() => {
    if (!matchup) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === '1' || event.key === 'ArrowLeft') {
        event.preventDefault();
        handleCompare('challenger');
      } else if (event.key === '2' || event.key === 'ArrowRight') {
        event.preventDefault();
        handleCompare('incumbent');
      } else if (
        (event.key === 'z' || event.key === 'Z' || event.key === 'u' || event.key === 'U') &&
        canUndo
      ) {
        event.preventDefault();
        handleUndo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [matchup, canUndo, handleCompare, handleUndo]);

  if (!matchup) {
    return null;
  }

  return (
    <section aria-label="Higher-Lower Comparison Arena" className="mx-auto w-full max-w-5xl">
      {/* Header & Progress */}
      <div className="mb-6 rounded-2xl border border-white/10 bg-[#12131d]/90 p-5 shadow-lg shadow-black/30">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded-md border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-emerald-300">
                {session.playlist.source}
              </span>
              <h1 className="text-lg font-bold text-white sm:text-xl">
                {session.playlist.title}
              </h1>
            </div>
            <p className="mt-1 text-xs text-slate-300 sm:text-sm">
              Track{' '}
              <span className="font-semibold text-white">
                {matchup.currentTrackNumber} of {matchup.totalTracks}
              </span>{' '}
              •{' '}
              <span className="font-semibold text-white">
                {progress.comparisonsCompleted}
              </span>{' '}
              comparisons done •{' '}
              <span>
                Est. ≤ {progress.maxRemainingComparisons} remaining
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!canUndo}
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-100 transition hover:bg-white/15 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Undo
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-300 transition hover:border-rose-400/40 hover:bg-rose-500/10 hover:text-rose-200"
            >
              Switch Playlist
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs text-slate-400">
            <span>
              {progress.tracksPlaced} of {progress.totalTracks} tracks placed
            </span>
            <span className="font-mono font-semibold text-emerald-300">
              {progress.percentComplete}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Ranking progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percentComplete}
            className="h-2.5 w-full overflow-hidden rounded-full bg-white/10"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-indigo-500 transition-all duration-300"
              style={{ width: `${progress.percentComplete}%` }}
            />
          </div>
        </div>
      </div>

      {/* Prompt */}
      <div className="mb-5 text-center">
        <p className="text-sm font-medium text-slate-200 sm:text-base">
          Which track belongs <span className="font-bold text-emerald-300">higher</span> in your ranking?
        </p>
        <p className="mt-1 text-xs text-slate-400">
          Shortcuts: <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">1</kbd> /{' '}
          <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">←</kbd> left,{' '}
          <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">2</kbd> /{' '}
          <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">→</kbd> right,{' '}
          <kbd className="rounded bg-white/10 px-1.5 py-0.5 font-mono">Z</kbd> undo
        </p>
      </div>

      {/* Comparison Cards */}
      <div className="grid grid-cols-1 items-stretch gap-5 md:grid-cols-[1fr_auto_1fr]">
        <TrackCard
          key={matchup.challenger.id}
          track={matchup.challenger}
          roleLabel="Challenger"
          variant="challenger"
          shortcutHint="1 / ←"
          onPickHigher={() => handleCompare('challenger')}
          isPlaying={activeAudioTrackId === matchup.challenger.id}
          onTogglePlay={handleTogglePlay}
          onPlaybackEnded={handlePlaybackEnded}
        />

        <div className="flex items-center justify-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-[#1a1c2b] text-xs font-extrabold tracking-wider text-slate-200 shadow-inner">
            VS
          </div>
        </div>

        <TrackCard
          key={matchup.incumbent.id}
          track={matchup.incumbent}
          roleLabel={`Incumbent • #${matchup.incumbentRank} of ${matchup.incumbentTotalRanked}`}
          variant="incumbent"
          shortcutHint="2 / →"
          onPickHigher={() => handleCompare('incumbent')}
          isPlaying={activeAudioTrackId === matchup.incumbent.id}
          onTogglePlay={handleTogglePlay}
          onPlaybackEnded={handlePlaybackEnded}
        />
      </div>
    </section>
  );
}
