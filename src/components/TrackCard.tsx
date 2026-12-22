'use client';

import { useEffect, useRef, useState } from 'react';
import { sanitizeEmbedUrl, sanitizeHttpUrl, type Track } from '@/lib/types';

export interface TrackCardProps {
  track: Track;
  roleLabel: string;
  variant?: 'challenger' | 'incumbent';
  shortcutHint?: string;
  onPickHigher: () => void;
  disabled?: boolean;
  isPlaying: boolean;
  onTogglePlay: (trackId: string) => void;
  onPlaybackEnded?: (trackId: string) => void;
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
      className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-800 via-[#1a1c2b] to-slate-900 text-slate-400"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        aria-hidden="true"
        className="h-12 w-12 opacity-75"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M9 18V6l10-2v12"
        />
        <circle cx="6" cy="18" r="3" />
        <circle cx="16" cy="16" r="3" />
      </svg>
    </div>
  );
}

export function TrackCard({
  track,
  roleLabel,
  variant = 'challenger',
  shortcutHint,
  onPickHigher,
  disabled = false,
  isPlaying,
  onTogglePlay,
  onPlaybackEnded,
}: TrackCardProps) {
  const [imgError, setImgError] = useState(false);
  const [audioError, setAudioError] = useState(false);
  const [embedOpen, setEmbedOpen] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wasPlayingRef = useRef(false);

  const safeArtworkUrl = sanitizeHttpUrl(track.artworkUrl);
  const safePreviewUrl = sanitizeHttpUrl(track.previewUrl);
  const safeEmbedUrl = sanitizeEmbedUrl(track.embedUrl);
  const safeExternalUrl = sanitizeHttpUrl(track.externalUrl);
  const formattedDuration = formatDurationMs(track.durationMs);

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
            setAudioError(true);
            onPlaybackEnded?.(track.id);
          });
        }
      } catch {
        // Synchronous play() failure handled cleanly via fallback UI.
        wasPlayingRef.current = false;
        Promise.resolve().then(() => {
          setAudioError(true);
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

  const accentClasses =
    variant === 'challenger'
      ? {
          badge: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300',
          button:
            'bg-emerald-500 text-slate-950 hover:bg-emerald-400 focus-visible:ring-emerald-400',
          border: 'hover:border-emerald-400/40',
        }
      : {
          badge: 'border-indigo-400/35 bg-indigo-500/15 text-indigo-300',
          button:
            'bg-indigo-500 text-white hover:bg-indigo-400 focus-visible:ring-indigo-400',
          border: 'hover:border-indigo-400/40',
        };

  const showPreviewControls = Boolean(safePreviewUrl) && !audioError;

  return (
    <article
      data-testid={`track-card-${variant}`}
      className={`flex h-full flex-col justify-between rounded-2xl border border-white/10 bg-[#12131d]/95 p-5 shadow-xl shadow-black/40 transition ${accentClasses.border}`}
    >
      <div>
        {/* Header badges */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${accentClasses.badge}`}
          >
            {roleLabel}
          </span>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 capitalize">
              {track.source}
            </span>
            {formattedDuration && (
              <span className="font-mono text-slate-300">
                {formattedDuration}
              </span>
            )}
          </div>
        </div>

        {/* Artwork + Metadata */}
        <div className="flex flex-col items-center gap-4 text-center sm:flex-row sm:items-start sm:text-left">
          <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0b0c14] shadow-md sm:h-32 sm:w-32">
            {safeArtworkUrl && !imgError ? (
              <img
                src={safeArtworkUrl}
                alt={`${track.title} artwork`}
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <TrackArtworkPlaceholder title={track.title} />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="line-clamp-2 text-xl font-bold leading-snug text-white">
              {track.title}
            </h2>
            <p className="mt-1 line-clamp-2 text-sm font-medium text-slate-300">
              {track.artist}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Playlist position #{track.originalIndex + 1}
            </p>
          </div>
        </div>

        {/* Playback & Links */}
        <div className="mt-5 space-y-3 rounded-xl border border-white/8 bg-[#0b0c14]/80 p-3.5">
          {safePreviewUrl && (
            <audio
              ref={audioRef}
              src={safePreviewUrl}
              preload="none"
              onError={() => {
                setAudioError(true);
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
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
              >
                <span aria-hidden="true">{isPlaying ? '⏸' : '▶'}</span>
                {isPlaying ? 'Pause Preview' : 'Play Preview'}
              </button>
            ) : (
              <span className="text-xs font-medium text-slate-400">
                Audio preview unavailable
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {safeEmbedUrl && (
                <button
                  type="button"
                  onClick={() => setEmbedOpen((prev) => !prev)}
                  aria-expanded={embedOpen}
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/15"
                >
                  {embedOpen ? 'Hide Embed Player' : 'Embed Player'}
                </button>
              )}

              {safeExternalUrl && (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/15"
                >
                  Open Link ↗
                </a>
              )}
            </div>
          </div>

          {embedOpen && safeEmbedUrl && (
            <div className="overflow-hidden rounded-lg border border-white/10 bg-black">
              <iframe
                src={safeEmbedUrl}
                title={`Play ${track.title}`}
                className="h-40 w-full border-0"
                allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                loading="lazy"
              />
            </div>
          )}
        </div>
      </div>

      {/* Pick Higher Action */}
      <div className="mt-5">
        <button
          type="button"
          onClick={onPickHigher}
          disabled={disabled}
          aria-label={`Pick ${track.title} higher`}
          className={`flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-bold shadow-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#12131d] disabled:cursor-not-allowed disabled:opacity-50 ${accentClasses.button}`}
        >
          <span>Pick Higher</span>
          {shortcutHint && (
            <kbd className="rounded bg-black/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
              {shortcutHint}
            </kbd>
          )}
        </button>
      </div>
    </article>
  );
}
