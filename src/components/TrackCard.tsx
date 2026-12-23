'use client';

import { useEffect, useRef, useState } from 'react';
import { sanitizeEmbedUrl, sanitizeHttpUrl, type Track } from '@/lib/types';
import {
  IconDisc,
  IconExternalLink,
  IconPause,
  IconPlay,
  IconRadio,
  IconX,
} from '@/components/Icons';
import { TruncatedHover } from '@/components/TruncatedHover';

export interface TrackCardProps {
  track: Track;
  roleLabel: string;
  variant?: 'challenger' | 'incumbent';
  shortcutHint?: string;
  onPickHigher: () => void;
  onRemoveDuplicate?: () => void;
  possibleDuplicateOf?: string | null;
  disabled?: boolean;
  isPlaying: boolean;
  onTogglePlay: (trackId: string) => void;
  onPlaybackEnded?: (trackId: string) => void;
  isLoadingMeta?: boolean;
}

export function formatDurationMs(durationMs: number | null): string | null {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function TrackArtworkPlaceholder({ title }: { title: string }) {
  return (
    <div
      role="img"
      aria-label={`${title} artwork placeholder`}
      data-testid="track-artwork-fallback"
      className="flex h-full w-full flex-col items-center justify-center bg-[var(--bg-recessed)] text-[var(--text-muted)]"
    >
      <IconDisc className="h-14 w-14 opacity-45" />
    </div>
  );
}

export function TrackCard({
  track,
  roleLabel,
  variant = 'challenger',
  shortcutHint,
  onPickHigher,
  onRemoveDuplicate,
  possibleDuplicateOf = null,
  disabled = false,
  isPlaying,
  onTogglePlay,
  onPlaybackEnded,
  isLoadingMeta = false,
}: TrackCardProps) {
  const [failedArtworkUrl, setFailedArtworkUrl] = useState<string | null>(null);
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string | null>(null);
  const [embedOpen, setEmbedOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wasPlayingRef = useRef(false);

  const safeArtworkUrl = sanitizeHttpUrl(track.artworkUrl);
  const safePreviewUrl = sanitizeHttpUrl(track.previewUrl);
  const safeEmbedUrl = sanitizeEmbedUrl(track.embedUrl);
  const safeExternalUrl = sanitizeHttpUrl(track.externalUrl);
  const formattedDuration = formatDurationMs(track.durationMs);
  const isYouTubeEmbed = Boolean(
    safeEmbedUrl && safeEmbedUrl.startsWith('https://www.youtube.com/embed/'),
  );

  const imgError = Boolean(safeArtworkUrl && failedArtworkUrl === safeArtworkUrl);
  const audioError = Boolean(safePreviewUrl && failedPreviewUrl === safePreviewUrl);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !safePreviewUrl || audioError) {
      return;
    }

    if (isPlaying) {
      wasPlayingRef.current = true;
      try {
        const playResult = audio.play();
        if (playResult && typeof playResult.catch === 'function') {
          playResult.catch(() => {
            wasPlayingRef.current = false;
            setFailedPreviewUrl(safePreviewUrl);
            onPlaybackEnded?.(track.id);
          });
        }
      } catch {
        // Synchronous play() failure handled cleanly via fallback UI.
        wasPlayingRef.current = false;
        Promise.resolve().then(() => {
          setFailedPreviewUrl(safePreviewUrl);
          onPlaybackEnded?.(track.id);
        });
      }
    } else if (wasPlayingRef.current) {
      wasPlayingRef.current = false;
      if (typeof audio.pause === 'function') {
        try {
          audio.pause();
        } catch {
          // Ignore pause errors on uninitialized media elements.
        }
      }
    }
  }, [isPlaying, safePreviewUrl, audioError, onPlaybackEnded, track.id]);

  const showPreviewControls = Boolean(safePreviewUrl) && !audioError;
  const catalogPos = String(track.originalIndex + 1).padStart(2, '0');

  return (
    <article
      data-testid={`track-card-${variant}`}
      className="flex h-full min-w-0 flex-col justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 transition-[border-color] duration-150 hover:border-[var(--border-strong)]"
    >
      <div>
        {/* Deck Header Metadata */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                variant === 'challenger'
                  ? 'bg-[var(--accent)]'
                  : 'bg-[var(--text-muted)]'
              }`}
            />
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              {roleLabel}
            </span>
            {possibleDuplicateOf && (
              <span
                title={`Possible duplicate of "${possibleDuplicateOf}"`}
                className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]"
              >
                Possible duplicate
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 font-mono text-xs tabular-nums text-[var(--text-muted)]">
            <span className="capitalize">{track.source}</span>
            {formattedDuration && (
              <span className="text-[var(--text-secondary)]">
                {formattedDuration}
              </span>
            )}
          </div>
        </div>

        {/* Hero Moment: Square Record Sleeve */}
        <div className="mx-auto aspect-square w-full max-w-[240px] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)]">
          {safeArtworkUrl && !imgError ? (
            <img
              src={safeArtworkUrl}
              alt={`${track.title} artwork`}
              width={240}
              height={240}
              decoding="async"
              onError={() => setFailedArtworkUrl(safeArtworkUrl)}
              className="h-full w-full object-cover"
            />
          ) : (
            <TrackArtworkPlaceholder title={track.title} />
          )}
        </div>

        {/* Track Title & Catalog Position */}
        <div className="mt-5">
          <div className="flex items-baseline justify-between gap-3">
            <TruncatedHover
              as="h2"
              text={track.title}
              wrapperClassName="flex-1"
              className="text-lg font-medium leading-6 text-[var(--text-primary)]"
            />
            <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--text-muted)]">
              #{catalogPos}
            </span>
          </div>
          <TruncatedHover
            as="p"
            text={track.artist}
            wrapperClassName="mt-1"
            className="text-sm text-[var(--text-secondary)]"
          />
        </div>

        {/* Audio Transport & Embed Controls */}
        <div className="mt-5 space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] p-3">
          {safePreviewUrl && (
            <audio
              ref={audioRef}
              src={safePreviewUrl}
              preload="none"
              onError={() => {
                setFailedPreviewUrl(safePreviewUrl);
                onPlaybackEnded?.(track.id);
              }}
              onEnded={() => onPlaybackEnded?.(track.id)}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            {showPreviewControls ? (
              <button
                type="button"
                onClick={() => onTogglePlay(track.id)}
                aria-label={
                  isPlaying ? `Pause ${track.title}` : `Play ${track.title}`
                }
                aria-pressed={isPlaying}
                className={`inline-flex min-h-10 sm:min-h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-[background-color,border-color,color] duration-150 ${
                  isPlaying
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-primary)] hover:bg-[var(--bg-raised-hover)]'
                }`}
              >
                {isPlaying ? (
                  <IconPause className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                ) : (
                  <IconPlay className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                )}
                <span>{isPlaying ? 'Pause Preview' : 'Play Preview'}</span>
              </button>
            ) : isLoadingMeta ? (
              <span className="inline-flex min-h-10 sm:min-h-8 items-center gap-2 text-xs text-[var(--text-muted)]">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--text-muted)] border-t-transparent"
                />
                Loading preview...
              </span>
            ) : (
              <span className="inline-flex min-h-10 sm:min-h-8 items-center text-xs text-[var(--text-muted)]">
                Audio preview unavailable
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {safeEmbedUrl && (
                <button
                  type="button"
                  onClick={() => setEmbedOpen((prev) => !prev)}
                  aria-expanded={embedOpen}
                  className="inline-flex min-h-10 sm:min-h-8 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                >
                  <IconRadio />
                  <span>{embedOpen ? 'Hide Embed Player' : 'Embed Player'}</span>
                </button>
              )}

              {safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 sm:min-h-8 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                >
                  <IconExternalLink />
                  <span>Open Link</span>
                </a>
              )}
            </div>
          </div>

          {embedOpen && safeEmbedUrl && (
            <div
              className={`overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-recessed)] ${
                isYouTubeEmbed ? 'aspect-video w-full' : 'h-[152px] w-full'
              }`}
            >
              <iframe
                src={safeEmbedUrl}
                title={`Play ${track.title}`}
                className="h-full w-full border-0"
                allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                referrerPolicy="strict-origin-when-cross-origin"
                loading="lazy"
              />
            </div>
          )}
        </div>
      </div>

      {/* Primary & Duplicate Removal Actions */}
      <div className="mt-5 space-y-2">
        <button
          type="button"
          onClick={onPickHigher}
          disabled={disabled}
          aria-label={`Pick ${track.title} higher`}
          className="flex h-12 w-full items-center justify-center gap-3 rounded-lg bg-[var(--text-primary)] px-5 text-sm font-medium text-[var(--bg-recessed)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span>Pick Higher</span>
          {shortcutHint && <kbd className="keycap-on-light">{shortcutHint}</kbd>}
        </button>

        {onRemoveDuplicate && (
          <button
            type="button"
            onClick={onRemoveDuplicate}
            disabled={disabled}
            aria-label={`Remove ${track.title} as duplicate`}
            className="inline-flex min-h-10 sm:min-h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-transparent px-3 text-xs font-medium text-[var(--text-muted)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--semantic-negative-border)] hover:bg-[var(--semantic-negative-bg)] hover:text-[#f2c6c3] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <IconX className="h-3.5 w-3.5 shrink-0" />
            <span>Remove duplicate</span>
          </button>
        )}
      </div>
    </article>
  );
}
