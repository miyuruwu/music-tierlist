'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchTrackMetaCached,
  getCachedTrackMeta,
  getSpotifyLookupTarget,
  type SpotifyLookupTarget,
  type TrackMetaPatch,
} from '@/lib/client/trackMetaClient';
import {
  buildChallengeUrl,
  encodeSharePayload,
  exportAsCsv,
  exportAsJson,
  exportAsMarkdown,
} from '@/lib/share/export';
import { sanitizeHttpUrl, type Playlist, type Track } from '@/lib/types';
import {
  IconCopy,
  IconDisc,
  IconDownload,
  IconExternalLink,
  IconLink,
  IconUndo,
  IconX,
} from '@/components/Icons';
import { TruncatedHover } from '@/components/TruncatedHover';

export interface RankedListViewProps {
  playlist: Playlist;
  rankedTracks: Track[];
  comparisonsCompleted?: number;
  isReadOnly?: boolean;
  isPartial?: boolean;
  totalPlaylistTracks?: number;
  onResumeRanking?: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
  onRemoveTrack?: (trackId: string) => void;
  onRankAnother: () => void;
  hasSavedSession?: boolean;
  onBackToSession?: () => void;
  onTrackEnriched?: (trackId: string, patch: TrackMetaPatch) => void;
  initialNotice?: string | null;
}

const VIRTUALIZATION_THRESHOLD = 100;
const VIRTUAL_ROW_HEIGHT = 68;
const VIRTUAL_OVERSCAN = 8;
const FALLBACK_EAGER_LIMIT = 30;
const MAX_CONCURRENT_META_FETCHES = 4;

function RankedArtwork({
  artworkUrl,
  title,
  sizeClass = 'h-10 w-10',
  iconClass = 'h-4 w-4',
  sizePx = 40,
}: {
  artworkUrl: string | null;
  title: string;
  sizeClass?: string;
  iconClass?: string;
  sizePx?: number;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const safeArtwork = sanitizeHttpUrl(artworkUrl);

  if (safeArtwork && failedUrl !== safeArtwork) {
    return (
      <img
        src={safeArtwork}
        alt={`${title} artwork`}
        width={sizePx}
        height={sizePx}
        loading="lazy"
        decoding="async"
        onError={() => setFailedUrl(safeArtwork)}
        className={`${sizeClass} shrink-0 rounded-lg border border-[var(--border-hairline)] object-cover`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={`${title} artwork placeholder`}
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-recessed)] text-[var(--text-muted)]`}
    >
      <IconDisc className={`${iconClass} opacity-50`} />
    </div>
  );
}

function triggerFileDownload(
  filename: string,
  content: string,
  mimeType: string,
) {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}

function slugifyFilename(title: string): string {
  const cleaned = title
    .replace(/[đĐ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'playlist-ranking';
}

function formatRankNumber(rank: number): string {
  return String(rank).padStart(2, '0');
}

interface PendingEnrichmentItem {
  trackId: string;
  target: SpotifyLookupTarget;
}

export function RankedListView({
  playlist,
  rankedTracks,
  comparisonsCompleted,
  isReadOnly = false,
  isPartial = false,
  totalPlaylistTracks,
  onResumeRanking,
  canUndo = false,
  onUndo,
  onRemoveTrack,
  onRankAnother,
  hasSavedSession = false,
  onBackToSession,
  onTrackEnriched,
  initialNotice = null,
}: RankedListViewProps) {
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'warning';
    message: string;
  } | null>(null);
  const [removedInView, setRemovedInView] = useState(false);
  const [confirmingRankAnother, setConfirmingRankAnother] = useState(false);
  const [enrichedArtworkById, setEnrichedArtworkById] = useState<
    Record<string, string>
  >({});

  // Virtualization scroll state (active when rankedTracks.length > 100)
  const isVirtualized = rankedTracks.length > VIRTUALIZATION_THRESHOLD;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  // Concurrency-bounded queue for on-demand IntersectionObserver artwork loading
  const mountedRef = useRef(true);
  const queuedIdsRef = useRef<Set<string>>(new Set());
  const queueRef = useRef<PendingEnrichmentItem[]>([]);
  const activeWorkersRef = useRef(0);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const observedElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const tracksByIdRef = useRef<Map<string, Track>>(new Map());

  const onTrackEnrichedRef = useRef(onTrackEnriched);
  const trackIdsKey = rankedTracks.map((t) => t.id).join('|');
  const tracksRef = useRef(rankedTracks);

  useEffect(() => {
    onTrackEnrichedRef.current = onTrackEnriched;
    tracksRef.current = rankedTracks;
    const trackMap = new Map<string, Track>();
    for (const t of rankedTracks) {
      trackMap.set(t.id, t);
    }
    tracksByIdRef.current = trackMap;
  }, [onTrackEnriched, rankedTracks]);

  const pumpQueue = useCallback(() => {
    function drain() {
      while (
        mountedRef.current &&
        activeWorkersRef.current < MAX_CONCURRENT_META_FETCHES &&
        queueRef.current.length > 0
      ) {
        const next = queueRef.current.shift();
        if (!next) break;
        activeWorkersRef.current += 1;

        void fetchTrackMetaCached(next.target).then((meta) => {
          activeWorkersRef.current = Math.max(0, activeWorkersRef.current - 1);
          if (meta && mountedRef.current) {
            if (meta.artworkUrl) {
              setEnrichedArtworkById((prev) =>
                Object.hasOwn(prev, next.trackId)
                  ? prev
                  : { ...prev, [next.trackId]: meta.artworkUrl! },
              );
            }
            if (
              meta.artworkUrl ||
              meta.previewUrl ||
              meta.durationMs !== null
            ) {
              onTrackEnrichedRef.current?.(next.trackId, meta);
            }
          }
          drain();
        });
      }
    }
    drain();
  }, []);

  const enqueueTrack = useCallback(
    (track: Track | undefined) => {
      if (!track || queuedIdsRef.current.has(track.id)) return;
      const target = getSpotifyLookupTarget(track, false);
      if (!target) return;

      queuedIdsRef.current.add(track.id);

      const cached = getCachedTrackMeta(target.cacheKey);
      if (cached) {
        if (cached.artworkUrl) {
          setEnrichedArtworkById((prev) =>
            Object.hasOwn(prev, track.id)
              ? prev
              : { ...prev, [track.id]: cached.artworkUrl! },
          );
        }
        if (cached.artworkUrl || cached.previewUrl || cached.durationMs !== null) {
          onTrackEnrichedRef.current?.(track.id, cached);
        }
        return;
      }

      queueRef.current.push({ trackId: track.id, target });
      pumpQueue();
    },
    [pumpQueue],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queueRef.current = [];
    };
  }, []);

  // Reset queue & setup IntersectionObserver whenever the ranked track IDs change
  useEffect(() => {
    queuedIdsRef.current.clear();
    queueRef.current = [];

    const currentTracks = tracksRef.current;

    // Always eagerly load top 3 podium covers right away
    for (let i = 0; i < Math.min(3, currentTracks.length); i++) {
      enqueueTrack(currentTracks[i]);
    }

    if (typeof IntersectionObserver === 'undefined') {
      // Fallback for environments without IntersectionObserver (e.g. jsdom)
      for (
        let i = 3;
        i < Math.min(FALLBACK_EAGER_LIMIT, currentTracks.length);
        i++
      ) {
        enqueueTrack(currentTracks[i]);
      }
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const trackId = (entry.target as HTMLElement).dataset.trackId;
          if (trackId) {
            enqueueTrack(tracksByIdRef.current.get(trackId));
          }
          observer.unobserve(entry.target);
        }
      },
      {
        root: isVirtualized ? scrollContainerRef.current : null,
        rootMargin: '200px 0px',
      },
    );

    observerRef.current = observer;
    for (const el of observedElsRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
      if (observerRef.current === observer) {
        observerRef.current = null;
      }
    };
  }, [trackIdsKey, isVirtualized, enqueueTrack]);

  // Keep virtualized viewport height synced on resize
  useEffect(() => {
    if (!isVirtualized) return;
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateHeight = () => {
      if (container.clientHeight > 0) {
        setViewportHeight(container.clientHeight);
      }
    };
    updateHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateHeight);
      ro.observe(container);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, [isVirtualized]);

  // Auto-clear positive status feedback after 4 seconds
  useEffect(() => {
    if (feedback?.type !== 'success') return;
    const timer = setTimeout(() => {
      setFeedback(null);
    }, 4000);
    return () => clearTimeout(timer);
  }, [feedback]);

  // Escape key closes inline Rank Another confirmation
  useEffect(() => {
    if (!confirmingRankAnother) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmingRankAnother(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmingRankAnother]);

  const registerRowRef = useCallback(
    (trackId: string, node: HTMLLIElement | null) => {
      const prev = observedElsRef.current.get(trackId);
      if (prev && prev !== node) {
        observerRef.current?.unobserve(prev);
        observedElsRef.current.delete(trackId);
      }
      if (node) {
        observedElsRef.current.set(trackId, node);
        if (!queuedIdsRef.current.has(trackId)) {
          observerRef.current?.observe(node);
        }
      }
    },
    [],
  );

  const resolvedTracks = rankedTracks.map((track) => {
    const artworkUrl =
      track.artworkUrl ??
      (Object.hasOwn(enrichedArtworkById, track.id)
        ? enrichedArtworkById[track.id]
        : null);
    return artworkUrl === track.artworkUrl ? track : { ...track, artworkUrl };
  });

  const safeSourceUrl = sanitizeHttpUrl(playlist.sourceUrl);
  const canShareChallenge =
    playlist.source !== 'manual' && Boolean(safeSourceUrl);
  const fileBase = slugifyFilename(playlist.title);

  const copyText = async (text: string, successMessage: string) => {
    try {
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        await navigator.clipboard.writeText(text);
        setFeedback({ type: 'success', message: successMessage });
        return;
      }
    } catch {
      // Fall through to legacy textarea copy fallback below
    }

    try {
      if (
        typeof document !== 'undefined' &&
        typeof document.execCommand === 'function'
      ) {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus({ preventScroll: true });
        textarea.select();
        textarea.setSelectionRange(0, text.length);
        const copied = document.execCommand('copy');
        textarea.remove();
        if (copied) {
          setFeedback({ type: 'success', message: successMessage });
          return;
        }
      }
    } catch {
      // Handled by warning below
    }

    setFeedback({
      type: 'warning',
      message: 'Could not copy to clipboard. Download the file instead.',
    });
  };

  const handleDownload = (
    filename: string,
    content: string,
    mimeType: string,
  ) => {
    triggerFileDownload(filename, content, mimeType);
    setFeedback({ type: 'success', message: `Downloaded ${filename}` });
  };

  const handleCopyShareLink = async () => {
    const encoded = encodeSharePayload(playlist, resolvedTracks);
    if (encoded.urlTooLong) {
      setFeedback({
        type: 'warning',
        message:
          'This playlist is too large for a shareable URL (>8,000 characters). Use Markdown or JSON export instead.',
      });
      return;
    }

    const baseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : '';
    const shareUrl = `${baseUrl}#share=${encoded.payload}`;
    await copyText(shareUrl, 'Copied shareable results link');
  };

  const handleCopyChallengeLink = async () => {
    if (!safeSourceUrl) return;
    const baseUrl =
      typeof window !== 'undefined'
        ? window.location.href
        : 'https://localhost/';
    const challengeUrl = buildChallengeUrl(baseUrl, safeSourceUrl);
    await copyText(challengeUrl, 'Copied challenge playlist link');
  };

  const firstTrack = resolvedTracks[0] ?? null;
  const runnerUps = resolvedTracks.slice(1, 3);

  // Virtual window bounds
  const startIndex = isVirtualized
    ? Math.max(
        0,
        Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - VIRTUAL_OVERSCAN,
      )
    : 0;
  const visibleCount = isVirtualized
    ? Math.ceil(viewportHeight / VIRTUAL_ROW_HEIGHT) + VIRTUAL_OVERSCAN * 2
    : resolvedTracks.length;
  const endIndex = isVirtualized
    ? Math.min(resolvedTracks.length, startIndex + visibleCount)
    : resolvedTracks.length;
  const visibleSlice = resolvedTracks.slice(startIndex, endIndex);
  const paddingTop = isVirtualized ? startIndex * VIRTUAL_ROW_HEIGHT : 0;
  const paddingBottom = isVirtualized
    ? Math.max(0, (resolvedTracks.length - endIndex) * VIRTUAL_ROW_HEIGHT)
    : 0;

  // 44px touch targets on mobile (min-h-11), compact 36px on desktop (sm:min-h-9)
  const subtleBtn =
    'inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]';

  return (
    <section
      aria-label="Final Ranked List"
      className="mx-auto w-full max-w-5xl space-y-6"
    >
      {/* Header & Actions */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-full flex-1">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-2 font-medium text-[var(--text-secondary)]">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-[var(--accent)]"
                />
                {isReadOnly
                  ? 'Shared Ranking (Read-Only)'
                  : isPartial
                    ? 'Partial Ranking (Ended Early)'
                    : 'Final Ranked List'}
              </span>
              <span className="font-mono capitalize text-[var(--text-muted)]">
                {playlist.source}
              </span>
            </div>
            <h1 className="font-display mt-3 text-3xl font-normal leading-[1.08] tracking-[-0.02em] text-[var(--text-primary)] sm:text-4xl">
              {playlist.title}
            </h1>
            <p className="mt-2 font-mono text-xs tabular-nums text-[var(--text-muted)]">
              {isPartial &&
              typeof totalPlaylistTracks === 'number' &&
              totalPlaylistTracks > rankedTracks.length
                ? `${rankedTracks.length} of ${totalPlaylistTracks} tracks ranked`
                : `${rankedTracks.length} ${rankedTracks.length === 1 ? 'track' : 'tracks'} ranked`}
              {typeof comparisonsCompleted === 'number' && !isReadOnly
                ? ` / ${comparisonsCompleted} comparisons completed`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isReadOnly && isPartial && onResumeRanking && (
              <button
                type="button"
                onClick={onResumeRanking}
                className="inline-flex min-h-11 sm:min-h-9 items-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[rgba(217,138,60,0.2)]"
              >
                Resume Ranking
              </button>
            )}

            {!isReadOnly && (!isPartial || removedInView) && canUndo && onUndo && (
              <button
                type="button"
                onClick={() => {
                  setRemovedInView(false);
                  setFeedback(null);
                  onUndo();
                }}
                className="inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[var(--bg-raised-hover)]"
              >
                <IconUndo />
                <span>Undo Last Choice</span>
              </button>
            )}

            {isReadOnly && hasSavedSession && onBackToSession && (
              <button
                type="button"
                onClick={onBackToSession}
                className="inline-flex min-h-11 sm:min-h-9 items-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[var(--bg-raised-hover)]"
              >
                Back to My Session
              </button>
            )}

            {isReadOnly ? (
              <button
                type="button"
                onClick={onRankAnother}
                className="inline-flex min-h-11 sm:min-h-9 items-center rounded-lg bg-[var(--text-primary)] px-4 text-xs font-medium text-[var(--bg-recessed)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
              >
                Start New Ranking
              </button>
            ) : (
              <button
                type="button"
                aria-expanded={confirmingRankAnother}
                onClick={() => setConfirmingRankAnother((prev) => !prev)}
                className="inline-flex min-h-11 sm:min-h-9 items-center rounded-lg bg-[var(--text-primary)] px-4 text-xs font-medium text-[var(--bg-recessed)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
              >
                Rank Another Playlist
              </button>
            )}
          </div>
        </div>

        {confirmingRankAnother && !isReadOnly && (
          <div
            role="region"
            aria-label="Confirm rank another playlist"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--text-primary)]"
          >
            <p>
              Start a new playlist? Your saved ranking will be cleared unless
              you exported or copied a share link.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingRankAnother(false)}
                className="min-h-10 sm:min-h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmingRankAnother(false);
                  onRankAnother();
                }}
                className="min-h-10 sm:min-h-8 rounded-lg bg-[var(--text-primary)] px-3 py-1.5 text-xs font-medium text-[var(--bg-recessed)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
              >
                Start New
              </button>
            </div>
          </div>
        )}

        {/* Share & Export Controls (Grouped) */}
        <div className="mt-6 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] p-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">
                Share
              </span>
              <button
                type="button"
                onClick={() => void handleCopyShareLink()}
                className="inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] px-3.5 sm:px-3 py-2 sm:py-1.5 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[var(--bg-raised-hover)]"
              >
                <IconLink />
                <span>Copy Shareable Link</span>
              </button>

              {canShareChallenge && (
                <button
                  type="button"
                  onClick={() => void handleCopyChallengeLink()}
                  className={subtleBtn}
                >
                  <IconLink />
                  <span>Copy Challenge Link</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="w-14 shrink-0 text-xs font-medium text-[var(--text-muted)]">
                Export
              </span>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    exportAsMarkdown(playlist, resolvedTracks),
                    'Copied Markdown list',
                  )
                }
                className={subtleBtn}
              >
                <IconCopy />
                <span>Copy Markdown</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDownload(
                    `${fileBase}.md`,
                    exportAsMarkdown(playlist, resolvedTracks),
                    'text/markdown;charset=utf-8',
                  )
                }
                className={subtleBtn}
              >
                <IconDownload />
                <span>Download .md</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyText(exportAsCsv(resolvedTracks), 'Copied CSV')
                }
                className={subtleBtn}
              >
                <IconCopy />
                <span>Copy CSV</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDownload(
                    `${fileBase}.csv`,
                    exportAsCsv(resolvedTracks),
                    'text/csv;charset=utf-8',
                  )
                }
                className={subtleBtn}
              >
                <IconDownload />
                <span>Download .csv</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    exportAsJson(playlist, resolvedTracks),
                    'Copied JSON',
                  )
                }
                className={subtleBtn}
              >
                <IconCopy />
                <span>Copy JSON</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleDownload(
                    `${fileBase}.json`,
                    exportAsJson(playlist, resolvedTracks),
                    'application/json;charset=utf-8',
                  )
                }
                className={subtleBtn}
              >
                <IconDownload />
                <span>Download .json</span>
              </button>
            </div>
          </div>

          {(feedback || initialNotice) && (
            <div
              role="status"
              className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                feedback?.type === 'success'
                  ? 'border-[var(--semantic-positive-border)] bg-[var(--semantic-positive-bg)] text-[var(--text-primary)]'
                  : 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
              }`}
            >
              {feedback ? feedback.message : initialNotice}
            </div>
          )}
        </div>
      </div>

      {/* Asymmetric Top-3 Podium */}
      {firstTrack && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          {/* Featured #1 Track */}
          <div
            data-testid="podium-rank-1"
            className={`flex flex-col justify-between rounded-2xl border border-[var(--accent-border)] bg-[var(--bg-card)] p-6 ${
              runnerUps.length > 0 ? 'md:col-span-7' : 'md:col-span-12'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs font-medium tabular-nums text-[var(--accent)]">
                01 · Top pick
              </span>
              {sanitizeHttpUrl(firstTrack.externalUrl) && (
                <a
                  href={sanitizeHttpUrl(firstTrack.externalUrl)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${firstTrack.title}`}
                  className="inline-flex min-h-11 sm:min-h-9 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                >
                  <span>Open</span>
                  <IconExternalLink />
                </a>
              )}
            </div>

            <div className="mt-5 flex items-center gap-5">
              <RankedArtwork
                artworkUrl={firstTrack.artworkUrl}
                title={firstTrack.title}
                sizeClass="h-24 w-24 sm:h-28 sm:w-28"
                iconClass="h-8 w-8"
                sizePx={112}
              />
              <div className="min-w-0 flex-1">
                <TruncatedHover
                  as="p"
                  text={firstTrack.title}
                  className="text-xl font-medium leading-7 text-[var(--text-primary)]"
                />
                <TruncatedHover
                  as="p"
                  text={firstTrack.artist}
                  wrapperClassName="mt-1"
                  className="text-sm text-[var(--text-secondary)]"
                />
                <p className="mt-2 font-mono text-xs tabular-nums text-[var(--text-muted)]">
                  Started at #{formatRankNumber(firstTrack.originalIndex + 1)}
                </p>
              </div>
            </div>
          </div>

          {/* Stacked #2 and #3 Runner-Ups */}
          {runnerUps.length > 0 && (
            <div className="flex flex-col gap-4 md:col-span-5">
              {runnerUps.map((track, idx) => {
                const rank = idx + 2;
                const safeExternal = sanitizeHttpUrl(track.externalUrl);
                return (
                  <div
                    key={`podium-${track.id}`}
                    data-testid={`podium-rank-${rank}`}
                    className="flex flex-1 flex-col justify-center rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5"
                  >
                    <div className="flex items-center gap-4">
                      <span className="w-6 shrink-0 font-mono text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                        {formatRankNumber(rank)}
                      </span>
                      <RankedArtwork
                        artworkUrl={track.artworkUrl}
                        title={track.title}
                        sizeClass="h-14 w-14"
                        iconClass="h-5 w-5"
                        sizePx={56}
                      />
                      <div className="min-w-0 flex-1">
                        <TruncatedHover
                          as="p"
                          text={track.title}
                          className="text-sm font-medium text-[var(--text-primary)]"
                        />
                        <TruncatedHover
                          as="p"
                          text={track.artist}
                          wrapperClassName="mt-1"
                          className="text-xs text-[var(--text-secondary)]"
                        />
                      </div>
                      {safeExternal && (
                        <a
                          href={safeExternal}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${track.title}`}
                          className="inline-flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                        >
                          <IconExternalLink />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Complete Catalog Ranking (1..N; virtualized when > 100 tracks) */}
      <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6">
        <div className="mb-4 flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
          <h2 className="text-sm font-medium text-[var(--text-primary)]">
            Complete Ranking (1–{rankedTracks.length})
          </h2>
          <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
            Ordered high to low
          </span>
        </div>

        <div
          ref={scrollContainerRef}
          data-testid={isVirtualized ? 'virtualized-ranked-list' : undefined}
          onScroll={
            isVirtualized
              ? (e) => setScrollTop(e.currentTarget.scrollTop)
              : undefined
          }
          className={
            isVirtualized ? 'max-h-[70vh] overflow-y-auto pr-1' : undefined
          }
        >
          <ol
            className="divide-y divide-[var(--border-hairline)]"
            aria-label="Ranked tracks"
            style={
              isVirtualized
                ? { paddingTop: `${paddingTop}px`, paddingBottom: `${paddingBottom}px` }
                : undefined
            }
          >
            {visibleSlice.map((track, sliceIndex) => {
              const rank = startIndex + sliceIndex + 1;
              const safeExternal = sanitizeHttpUrl(track.externalUrl);
              return (
                <li
                  key={track.id}
                  ref={(node) => registerRowRef(track.id, node)}
                  data-track-id={track.id}
                  data-testid={`ranked-item-${rank}`}
                  style={
                    isVirtualized
                      ? { height: `${VIRTUAL_ROW_HEIGHT}px` }
                      : undefined
                  }
                  className="flex items-center gap-4 py-3 first:pt-1 last:pb-1"
                >
                  <span
                    className={`w-8 shrink-0 text-right font-mono text-xs tabular-nums ${
                      rank === 1
                        ? 'font-medium text-[var(--accent)]'
                        : rank <= 3
                          ? 'font-medium text-[var(--text-primary)]'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {formatRankNumber(rank)}
                  </span>

                  <RankedArtwork
                    artworkUrl={track.artworkUrl}
                    title={track.title}
                    sizeClass="h-10 w-10"
                    sizePx={40}
                  />

                  <div className="min-w-0 flex-1">
                    <TruncatedHover
                      as="p"
                      text={track.title}
                      className="text-sm font-medium text-[var(--text-primary)]"
                    />
                    <TruncatedHover
                      as="p"
                      text={track.artist}
                      className="text-xs text-[var(--text-secondary)]"
                    />
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {safeExternal && (
                      <a
                        href={safeExternal}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open ${track.title}`}
                        className="inline-flex min-h-11 sm:min-h-8 shrink-0 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                      >
                        <span>Open</span>
                        <IconExternalLink />
                      </a>
                    )}
                    {!isReadOnly &&
                      rankedTracks.length > 1 &&
                      onRemoveTrack && (
                        <button
                          type="button"
                          onClick={() => {
                            setRemovedInView(true);
                            setFeedback({
                              type: 'success',
                              message: `Removed "${track.title}" as duplicate.`,
                            });
                            onRemoveTrack(track.id);
                          }}
                          title="Remove duplicate"
                          aria-label={`Remove ${track.title} as duplicate`}
                          className="inline-flex min-h-11 sm:min-h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-transparent px-2.5 py-1.5 text-xs font-medium text-[var(--text-muted)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--semantic-negative-border)] hover:bg-[var(--semantic-negative-bg)] hover:text-[#f2c6c3]"
                        >
                          <IconX className="h-3.5 w-3.5 shrink-0" />
                          <span className="hidden sm:inline">Remove</span>
                        </button>
                      )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </section>
  );
}
