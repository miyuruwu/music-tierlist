'use client';

import { useState } from 'react';
import {
  buildChallengeUrl,
  encodeSharePayload,
  exportAsCsv,
  exportAsJson,
  exportAsMarkdown,
} from '@/lib/share/export';
import { sanitizeHttpUrl, type Playlist, type Track } from '@/lib/types';

export interface RankedListViewProps {
  playlist: Playlist;
  rankedTracks: Track[];
  comparisonsCompleted?: number;
  isReadOnly?: boolean;
  canUndo?: boolean;
  onUndo?: () => void;
  onRankAnother: () => void;
  hasSavedSession?: boolean;
  onBackToSession?: () => void;
}

function RankedArtwork({
  artworkUrl,
  title,
  sizeClass = 'h-12 w-12',
}: {
  artworkUrl: string | null;
  title: string;
  sizeClass?: string;
}) {
  const [imgError, setImgError] = useState(false);
  const safeArtwork = sanitizeHttpUrl(artworkUrl);

  if (safeArtwork && !imgError) {
    return (
      <img
        src={safeArtwork}
        alt={`${title} artwork`}
        onError={() => setImgError(true)}
        className={`${sizeClass} shrink-0 rounded-lg border border-white/10 object-cover`}
      />
    );
  }

  return (
    <div
      role="img"
      aria-label={`${title} artwork placeholder`}
      className={`${sizeClass} flex shrink-0 items-center justify-center rounded-lg border border-white/10 bg-gradient-to-br from-slate-800 to-slate-900 text-slate-400`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        aria-hidden="true"
        className="h-5 w-5"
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

function triggerFileDownload(filename: string, content: string, mimeType: string) {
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
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'playlist-ranking';
}

export function RankedListView({
  playlist,
  rankedTracks,
  comparisonsCompleted,
  isReadOnly = false,
  canUndo = false,
  onUndo,
  onRankAnother,
  hasSavedSession = false,
  onBackToSession,
}: RankedListViewProps) {
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'warning';
    message: string;
  } | null>(null);

  const safeSourceUrl = sanitizeHttpUrl(playlist.sourceUrl);
  const canShareChallenge =
    playlist.source !== 'manual' && Boolean(safeSourceUrl);
  const fileBase = slugifyFilename(playlist.title);

  const copyText = async (text: string, successMessage: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        setFeedback({ type: 'success', message: successMessage });
        return;
      }
      setFeedback({
        type: 'warning',
        message: 'Clipboard access is unavailable in this browser. Try downloading the file instead.',
      });
    } catch {
      setFeedback({
        type: 'warning',
        message: 'Could not copy to clipboard. Try downloading the file instead.',
      });
    }
  };

  const handleCopyShareLink = async () => {
    const encoded = encodeSharePayload(playlist, rankedTracks);
    if (encoded.urlTooLong) {
      setFeedback({
        type: 'warning',
        message:
          'This playlist is too large for a shareable URL (>8,000 characters). Please use Markdown or JSON export instead.',
      });
      return;
    }

    const baseUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : '';
    const shareUrl = `${baseUrl}#share=${encoded.payload}`;
    await copyText(shareUrl, 'Copied shareable results link!');
  };

  const handleCopyChallengeLink = async () => {
    if (!safeSourceUrl) return;
    const baseUrl =
      typeof window !== 'undefined' ? window.location.href : 'https://localhost/';
    const challengeUrl = buildChallengeUrl(baseUrl, safeSourceUrl);
    await copyText(challengeUrl, 'Copied challenge playlist link!');
  };

  const topThree = rankedTracks.slice(0, 3);

  const podiumStyles = [
    {
      label: '#1 Gold',
      ring: 'border-amber-400/50 bg-gradient-to-br from-amber-500/20 via-[#161826] to-[#12131d]',
      badge: 'bg-amber-400 text-slate-950',
    },
    {
      label: '#2 Silver',
      ring: 'border-slate-300/40 bg-gradient-to-br from-slate-300/15 via-[#161826] to-[#12131d]',
      badge: 'bg-slate-200 text-slate-950',
    },
    {
      label: '#3 Bronze',
      ring: 'border-orange-400/40 bg-gradient-to-br from-orange-500/15 via-[#161826] to-[#12131d]',
      badge: 'bg-orange-400 text-slate-950',
    },
  ];

  return (
    <section aria-label="Final Ranked List" className="mx-auto w-full max-w-4xl space-y-6">
      {/* Header Card */}
      <div className="rounded-2xl border border-white/10 bg-[#12131d]/95 p-6 shadow-xl shadow-black/40">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-3 py-0.5 text-xs font-semibold uppercase tracking-wide text-emerald-300">
                {isReadOnly ? 'Shared Ranking (Read-Only)' : 'Final Ranked List'}
              </span>
              <span className="rounded-md border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs capitalize text-slate-300">
                {playlist.source}
              </span>
            </div>
            <h1 className="mt-3 text-2xl font-extrabold text-white sm:text-3xl">
              {playlist.title}
            </h1>
            <p className="mt-1 text-sm text-slate-300">
              {rankedTracks.length} {rankedTracks.length === 1 ? 'track' : 'tracks'} ranked
              {typeof comparisonsCompleted === 'number' && !isReadOnly
                ? ` • ${comparisonsCompleted} comparisons completed`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isReadOnly && canUndo && onUndo && (
              <button
                type="button"
                onClick={onUndo}
                className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-100 transition hover:bg-white/15"
              >
                Undo Last Choice
              </button>
            )}

            {isReadOnly && hasSavedSession && onBackToSession && (
              <button
                type="button"
                onClick={onBackToSession}
                className="rounded-xl border border-indigo-400/40 bg-indigo-500/20 px-4 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/30"
              >
                Back to My Session
              </button>
            )}

            <button
              type="button"
              onClick={onRankAnother}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              {isReadOnly ? 'Start New Ranking' : 'Rank Another Playlist'}
            </button>
          </div>
        </div>

        {/* Share & Export Controls */}
        <div className="mt-6 border-t border-white/10 pt-5">
          <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Share & Export
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCopyShareLink()}
              className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              Copy Shareable Link
            </button>

            {canShareChallenge && (
              <button
                type="button"
                onClick={() => void handleCopyChallengeLink()}
                className="rounded-lg border border-indigo-400/35 bg-indigo-500/15 px-3.5 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
              >
                Copy Challenge Link
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                void copyText(
                  exportAsMarkdown(playlist, rankedTracks),
                  'Copied Markdown list!',
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              Copy Markdown
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${fileBase}.md`,
                  exportAsMarkdown(playlist, rankedTracks),
                  'text/markdown;charset=utf-8',
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              Download .md
            </button>

            <button
              type="button"
              onClick={() =>
                void copyText(exportAsCsv(rankedTracks), 'Copied CSV!')
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              Copy CSV
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${fileBase}.csv`,
                  exportAsCsv(rankedTracks),
                  'text/csv;charset=utf-8',
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              Download .csv
            </button>

            <button
              type="button"
              onClick={() =>
                void copyText(
                  exportAsJson(playlist, rankedTracks),
                  'Copied JSON!',
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              Copy JSON
            </button>
            <button
              type="button"
              onClick={() =>
                triggerFileDownload(
                  `${fileBase}.json`,
                  exportAsJson(playlist, rankedTracks),
                  'application/json;charset=utf-8',
                )
              }
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/15"
            >
              Download .json
            </button>
          </div>

          {feedback && (
            <div
              role="status"
              className={`mt-3 rounded-lg border px-3.5 py-2 text-xs font-medium ${
                feedback.type === 'success'
                  ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-amber-400/35 bg-amber-500/10 text-amber-200'
              }`}
            >
              {feedback.message}
            </div>
          )}
        </div>
      </div>

      {/* Top 3 Podium */}
      {topThree.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {topThree.map((track, idx) => {
            const style = podiumStyles[idx];
            const safeExternal = sanitizeHttpUrl(track.externalUrl);
            return (
              <div
                key={`podium-${track.id}`}
                data-testid={`podium-rank-${idx + 1}`}
                className={`rounded-2xl border p-4 shadow-lg ${style.ring}`}
              >
                <span
                  className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-extrabold ${style.badge}`}
                >
                  {style.label}
                </span>
                <div className="mt-3 flex items-center gap-3">
                  <RankedArtwork
                    artworkUrl={track.artworkUrl}
                    title={track.title}
                    sizeClass="h-14 w-14"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-white">
                      {track.title}
                    </p>
                    <p className="truncate text-xs text-slate-300">
                      {track.artist}
                    </p>
                    {safeExternal && (
                      <a
                        href={safeExternal}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1 inline-block text-[11px] font-medium text-emerald-300 hover:underline"
                      >
                        Open Track ↗
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Full Ranked 1..N List */}
      <div className="rounded-2xl border border-white/10 bg-[#12131d]/95 p-4 shadow-xl shadow-black/40 sm:p-6">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-slate-400">
          Complete Ranking (1–{rankedTracks.length})
        </h2>
        <ol className="divide-y divide-white/8" aria-label="Ranked tracks">
          {rankedTracks.map((track, index) => {
            const rank = index + 1;
            const safeExternal = sanitizeHttpUrl(track.externalUrl);
            return (
              <li
                key={track.id}
                data-testid={`ranked-item-${rank}`}
                className="flex items-center gap-3.5 py-3 first:pt-1 last:pb-1"
              >
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                    rank === 1
                      ? 'bg-amber-400 text-slate-950'
                      : rank === 2
                        ? 'bg-slate-200 text-slate-950'
                        : rank === 3
                          ? 'bg-orange-400 text-slate-950'
                          : 'border border-white/10 bg-white/5 text-slate-300'
                  }`}
                >
                  #{rank}
                </span>

                <RankedArtwork
                  artworkUrl={track.artworkUrl}
                  title={track.title}
                  sizeClass="h-11 w-11"
                />

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">
                    {track.title}
                  </p>
                  <p className="truncate text-xs text-slate-300">
                    {track.artist}
                  </p>
                </div>

                {safeExternal && (
                  <a
                    href={safeExternal}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium text-slate-200 transition hover:bg-white/15"
                  >
                    Open ↗
                  </a>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
