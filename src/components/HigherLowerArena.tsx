'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearClientTrackMetaCache,
  fetchTrackMetaCached,
  getCachedTrackMeta,
  getSpotifyLookupTarget,
  type TrackMetaPatch,
} from '@/lib/client/trackMetaClient';
import { findPossibleDuplicate } from '@/lib/playlist/dedupe';
import {
  getCurrentMatchup,
  getRankedTracks,
  getRankingProgress,
  type ChoiceSide,
  type RankingSession,
} from '@/lib/ranking/engine';
import type { Track } from '@/lib/types';
import { IconUndo } from '@/components/Icons';
import { TrackCard } from '@/components/TrackCard';

export { clearClientTrackMetaCache, type TrackMetaPatch };

export interface HigherLowerArenaProps {
  session: RankingSession;
  onCompare: (winner: ChoiceSide) => void;
  onRemoveTrack?: (side: ChoiceSide) => void;
  onUndo: () => void;
  onReset: () => void;
  onFinishEarly?: () => void;
  onTrackEnriched?: (trackId: string, patch: TrackMetaPatch) => void;
  initialNotice?: string | null;
}

type ConfirmAction = 'finish_early' | 'switch_playlist' | null;

function mergeTrackMeta(track: Track, patch: TrackMetaPatch | undefined): Track {
  if (!patch) return track;
  const artworkUrl = track.artworkUrl ?? patch.artworkUrl;
  const previewUrl = track.previewUrl ?? patch.previewUrl;
  const durationMs = track.durationMs ?? patch.durationMs;
  if (
    artworkUrl === track.artworkUrl &&
    previewUrl === track.previewUrl &&
    durationMs === track.durationMs
  ) {
    return track;
  }
  return {
    ...track,
    artworkUrl,
    previewUrl,
    durationMs,
  };
}

export function HigherLowerArena({
  session,
  onCompare,
  onRemoveTrack,
  onUndo,
  onReset,
  onFinishEarly,
  onTrackEnriched,
  initialNotice = null,
}: HigherLowerArenaProps) {
  const matchup = getCurrentMatchup(session);
  const progress = getRankingProgress(session);

  const [localMetaByTrackId, setLocalMetaByTrackId] = useState<
    Record<string, TrackMetaPatch>
  >({});
  const [loadingTrackIds, setLoadingTrackIds] = useState<
    Record<string, boolean>
  >({});
  const reportedTrackIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    reportedTrackIdsRef.current.clear();
  }, [session.playlist.id]);

  const challengerRaw = matchup?.challenger;
  const incumbentRaw = matchup?.incumbent;
  const upcomingTrack = session.playlist.tracks[session.nextIndex + 1];

  const challengerId = challengerRaw?.id ?? '';
  const incumbentId = incumbentRaw?.id ?? '';
  const upcomingTrackId = upcomingTrack?.id ?? '';

  const activeTracksRef = useRef<{
    challenger?: Track;
    incumbent?: Track;
    upcoming?: Track;
  }>({});

  useEffect(() => {
    activeTracksRef.current = {
      challenger: challengerRaw,
      incumbent: incumbentRaw,
      upcoming: upcomingTrack,
    };
  }, [challengerRaw, incumbentRaw, upcomingTrack]);

  useEffect(() => {
    const { challenger, incumbent, upcoming } = activeTracksRef.current;
    if (!challenger || !incumbent) return;

    let cancelled = false;
    const candidates: Array<{ track: Track; isVisible: boolean }> = [
      { track: challenger, isVisible: true },
      { track: incumbent, isVisible: true },
    ];
    if (upcoming) {
      candidates.push({ track: upcoming, isVisible: false });
    }

    const clearLoading = (trackId: string) => {
      setLoadingTrackIds((prev) => {
        if (!Object.hasOwn(prev, trackId)) return prev;
        const next = { ...prev };
        delete next[trackId];
        return next;
      });
    };

    const reportOnce = (trackId: string, meta: TrackMetaPatch) => {
      if (!reportedTrackIdsRef.current.has(trackId)) {
        reportedTrackIdsRef.current.add(trackId);
        onTrackEnriched?.(trackId, meta);
      }
    };

    for (const { track, isVisible } of candidates) {
      const target = getSpotifyLookupTarget(track, true);
      if (!target) {
        clearLoading(track.id);
        continue;
      }

      const cached = getCachedTrackMeta(target.cacheKey);
      if (cached) {
        clearLoading(track.id);
        if (
          cached.artworkUrl ||
          cached.previewUrl ||
          cached.durationMs !== null
        ) {
          reportOnce(track.id, cached);
          setLocalMetaByTrackId((prev) =>
            Object.hasOwn(prev, track.id)
              ? prev
              : { ...prev, [track.id]: cached },
          );
        }
        continue;
      }

      if (isVisible) {
        setLoadingTrackIds((prev) =>
          Object.hasOwn(prev, track.id) ? prev : { ...prev, [track.id]: true },
        );
      }

      void fetchTrackMetaCached(target).then((meta) => {
        clearLoading(track.id);
        if (cancelled) return;
        if (
          meta &&
          (meta.artworkUrl || meta.previewUrl || meta.durationMs !== null)
        ) {
          setLocalMetaByTrackId((prev) => ({ ...prev, [track.id]: meta }));
          reportOnce(track.id, meta);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [challengerId, incumbentId, upcomingTrackId, onTrackEnriched]);

  const matchupKey = matchup
    ? `${session.playlist.id}:${session.nextIndex}:${session.low}:${session.high}:${session.comparisonsCompleted}`
    : 'none';

  const [activeAudio, setActiveAudio] = useState<{
    trackId: string;
    matchupKey: string;
  } | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [removalNotice, setRemovalNotice] = useState<string | null>(null);

  const activeAudioTrackId =
    activeAudio && activeAudio.matchupKey === matchupKey
      ? activeAudio.trackId
      : null;

  const canUndo = session.history.length > 0;

  const handleCompare = useCallback(
    (winner: ChoiceSide) => {
      setActiveAudio(null);
      setConfirmAction(null);
      setRemovalNotice(null);
      onCompare(winner);
    },
    [onCompare],
  );

  const handleRemoveTrack = useCallback(
    (side: ChoiceSide, title: string) => {
      if (!onRemoveTrack) return;
      setActiveAudio(null);
      setConfirmAction(null);
      setRemovalNotice(`Removed "${title}" as duplicate.`);
      onRemoveTrack(side);
    },
    [onRemoveTrack],
  );

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    setActiveAudio(null);
    setConfirmAction(null);
    setRemovalNotice(null);
    onUndo();
  }, [canUndo, onUndo]);

  const handleConfirmSwitch = useCallback(() => {
    setActiveAudio(null);
    setConfirmAction(null);
    onReset();
  }, [onReset]);

  const handleConfirmFinishEarly = useCallback(() => {
    setActiveAudio(null);
    setConfirmAction(null);
    onFinishEarly?.();
  }, [onFinishEarly]);

  const handleTogglePlay = useCallback(
    (trackId: string) => {
      setActiveAudio((prev) => {
        if (
          prev &&
          prev.matchupKey === matchupKey &&
          prev.trackId === trackId
        ) {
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
        if (
          prev &&
          prev.matchupKey === matchupKey &&
          prev.trackId === trackId
        ) {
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

      if (event.key === 'Escape' && confirmAction !== null) {
        event.preventDefault();
        setConfirmAction(null);
        return;
      }

      // Suppress comparison/undo hotkeys while a confirmation banner is active
      if (confirmAction !== null) return;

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
        (event.key === 'z' ||
          event.key === 'Z' ||
          event.key === 'u' ||
          event.key === 'U') &&
        canUndo
      ) {
        event.preventDefault();
        handleUndo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [matchup, canUndo, confirmAction, handleCompare, handleUndo]);

  if (!matchup) {
    return null;
  }

  const challengerTrack = mergeTrackMeta(
    matchup.challenger,
    Object.hasOwn(localMetaByTrackId, matchup.challenger.id)
      ? localMetaByTrackId[matchup.challenger.id]
      : undefined,
  );
  const incumbentTrack = mergeTrackMeta(
    matchup.incumbent,
    Object.hasOwn(localMetaByTrackId, matchup.incumbent.id)
      ? localMetaByTrackId[matchup.incumbent.id]
      : undefined,
  );

  const placedTracks = getRankedTracks(session);
  const challengerDuplicate = findPossibleDuplicate(challengerTrack, placedTracks);
  const activeNotice = removalNotice ?? initialNotice;

  return (
    <section
      aria-label="Higher-Lower Comparison Arena"
      className="mx-auto w-full max-w-5xl"
    >
      {/* Screen-reader polite announcement on matchup change */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {`Now comparing ${challengerTrack.title} by ${challengerTrack.artist} versus ${incumbentTrack.title} by ${incumbentTrack.artist}.`}
      </div>

      {/* Session Header & Progress */}
      <div className="mb-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 max-w-full flex-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-3">
              <h1 className="min-w-0 max-w-full truncate text-xl font-medium text-[var(--text-primary)]">
                {session.playlist.title}
              </h1>
              <span className="shrink-0 font-mono text-xs capitalize text-[var(--text-muted)]">
                {session.playlist.source}
              </span>
            </div>
            <p className="mt-1 font-mono text-xs tabular-nums text-[var(--text-secondary)]">
              Track {matchup.currentTrackNumber} of {matchup.totalTracks}
              <span className="mx-2 text-[var(--text-muted)]">/</span>
              {progress.comparisonsCompleted} comparisons done
              <span className="mx-2 text-[var(--text-muted)]">/</span>
              Est. ≤ {progress.maxRemainingComparisons} remaining
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleUndo}
              disabled={!canUndo}
              className="inline-flex min-h-10 sm:min-h-9 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[var(--bg-raised-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <IconUndo />
              <span>Undo</span>
            </button>
            {onFinishEarly && (
              <button
                type="button"
                aria-expanded={confirmAction === 'finish_early'}
                onClick={() =>
                  setConfirmAction((prev) =>
                    prev === 'finish_early' ? null : 'finish_early',
                  )
                }
                className="inline-flex min-h-10 sm:min-h-9 items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
              >
                Finish Early
              </button>
            )}
            <button
              type="button"
              aria-expanded={confirmAction === 'switch_playlist'}
              onClick={() =>
                setConfirmAction((prev) =>
                  prev === 'switch_playlist' ? null : 'switch_playlist',
                )
              }
              className="inline-flex min-h-10 sm:min-h-9 items-center rounded-lg border border-[var(--border-hairline)] bg-transparent px-3 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
            >
              Switch Playlist
            </button>
          </div>
        </div>

        {confirmAction === 'finish_early' && onFinishEarly && (
          <div
            role="region"
            aria-label="Confirm finish early"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)]"
          >
            <p className="tabular-nums">
              End now with{' '}
              <span className="font-medium">
                {progress.tracksPlaced} of {progress.totalTracks}
              </span>{' '}
              tracks ranked? You can resume later from the results view.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmFinishEarly}
                className="min-h-8 rounded-lg bg-[var(--text-primary)] px-3 py-1.5 text-xs font-medium text-[var(--bg-recessed)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
              >
                View Ranking Now
              </button>
            </div>
          </div>
        )}

        {confirmAction === 'switch_playlist' && (
          <div
            role="region"
            aria-label="Confirm switch playlist"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--semantic-negative-border)] bg-[var(--semantic-negative-bg)] px-4 py-3 text-xs text-[var(--text-primary)]"
          >
            <p className="tabular-nums">
              Discard your current progress ({progress.comparisonsCompleted}{' '}
              comparisons) and switch to another playlist?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSwitch}
                className="min-h-8 rounded-lg bg-[var(--text-primary)] px-3 py-1.5 text-xs font-medium text-[var(--bg-recessed)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
              >
                Switch Anyway
              </button>
            </div>
          </div>
        )}

        {/* Progress Bar (transform-only) */}
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between font-mono text-xs tabular-nums text-[var(--text-muted)]">
            <span>
              {progress.tracksPlaced} of {progress.totalTracks} tracks placed
            </span>
            <span className="text-[var(--text-secondary)]">
              {progress.percentComplete}%
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Ranking progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percentComplete}
            className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-raised)]"
          >
            <div
              className="h-full w-full origin-left rounded-full bg-[var(--accent)] transition-transform duration-300 ease-[var(--ease-out)]"
              style={{
                transform: `scaleX(${Math.max(0, Math.min(1, progress.percentComplete / 100))})`,
              }}
            />
          </div>
        </div>

        {activeNotice && (
          <div
            role="status"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2.5 text-xs text-[var(--text-primary)]"
          >
            <span>{activeNotice}</span>
            {removalNotice && canUndo && (
              <button
                type="button"
                onClick={handleUndo}
                className="min-h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[var(--bg-raised-hover)]"
              >
                Undo removal
              </button>
            )}
          </div>
        )}
      </div>

      {/* Quiet Prompt & Desktop Keyboard Legend */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 px-1">
        <p className="text-sm text-[var(--text-secondary)]">
          Which track belongs higher in your ranking?
        </p>
        <div
          aria-label="Keyboard shortcuts"
          className="hidden md:flex items-center gap-3 text-xs text-[var(--text-muted)]"
        >
          <span className="inline-flex items-center gap-1.5">
            <kbd className="keycap">1 / ←</kbd>
            <span>Pick Challenger</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="keycap">2 / →</kbd>
            <span>Pick Incumbent</span>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className="keycap">Z</kbd>
            <span>Undo</span>
          </span>
        </div>
      </div>

      {/* Comparison Cards */}
      <div className="grid grid-cols-1 items-stretch gap-6 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <TrackCard
          key={challengerTrack.id}
          track={challengerTrack}
          roleLabel="Challenger"
          variant="challenger"
          shortcutHint="1"
          onPickHigher={() => handleCompare('challenger')}
          onRemoveDuplicate={
            onRemoveTrack
              ? () => handleRemoveTrack('challenger', challengerTrack.title)
              : undefined
          }
          possibleDuplicateOf={challengerDuplicate?.title ?? null}
          isPlaying={activeAudioTrackId === challengerTrack.id}
          onTogglePlay={handleTogglePlay}
          onPlaybackEnded={handlePlaybackEnded}
          isLoadingMeta={Object.hasOwn(loadingTrackIds, challengerTrack.id)}
        />

        <div className="flex items-center justify-center">
          <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-recessed)] px-2 py-1 font-mono text-xs text-[var(--text-muted)]">
            vs
          </span>
        </div>

        <TrackCard
          key={incumbentTrack.id}
          track={incumbentTrack}
          roleLabel={`Incumbent • #${matchup.incumbentRank} of ${matchup.incumbentTotalRanked}`}
          variant="incumbent"
          shortcutHint="2"
          onPickHigher={() => handleCompare('incumbent')}
          onRemoveDuplicate={
            onRemoveTrack
              ? () => handleRemoveTrack('incumbent', incumbentTrack.title)
              : undefined
          }
          isPlaying={activeAudioTrackId === incumbentTrack.id}
          onTogglePlay={handleTogglePlay}
          onPlaybackEnded={handlePlaybackEnded}
          isLoadingMeta={Object.hasOwn(loadingTrackIds, incumbentTrack.id)}
        />
      </div>
    </section>
  );
}
