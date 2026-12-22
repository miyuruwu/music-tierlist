'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseManualPlaylist } from '@/lib/import/manual';
import type {
  Playlist,
  PlaylistApiResponse,
  PlaylistError,
} from '@/lib/types';

export interface PlaylistInputProps {
  onPlaylistLoaded: (playlist: Playlist) => void;
  initialUrl?: string;
  autoLoadInitialUrl?: boolean;
  initialNotice?: string | null;
}

type InputMode = 'url' | 'manual';

export function PlaylistInput({
  onPlaylistLoaded,
  initialUrl = '',
  autoLoadInitialUrl = false,
  initialNotice = null,
}: PlaylistInputProps) {
  const [mode, setMode] = useState<InputMode>('url');
  const [url, setUrl] = useState(initialUrl);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<PlaylistError | null>(null);

  const [manualTitle, setManualTitle] = useState('');
  const [manualText, setManualText] = useState('');
  const [manualFileName, setManualFileName] = useState<string | null>(null);

  const autoLoadedUrlRef = useRef<string | null>(null);

  const loadPlaylistFromUrl = useCallback(
    async (targetUrl: string, signal?: AbortSignal) => {
      const trimmed = targetUrl.trim();
      if (!trimmed) {
        setError({
          code: 'INVALID_URL',
          message: 'Please enter a Spotify or YouTube / YouTube Music playlist URL.',
        });
        return;
      }

      setIsLoading(true);
      setError(null);

      try {
        const response = await fetch('/api/playlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: trimmed }),
          signal,
        });

        let data: PlaylistApiResponse | null = null;
        try {
          data = (await response.json()) as PlaylistApiResponse;
        } catch {
          data = null;
        }

        if (signal?.aborted) return;

        if (!data) {
          setError({
            code: 'NETWORK_ERROR',
            message: `Unexpected server response (HTTP ${response.status}).`,
          });
          return;
        }

        if (!data.ok) {
          setError(data.error);
          return;
        }

        onPlaylistLoaded(data.playlist);
      } catch (err) {
        if (signal?.aborted) return;
        const details = err instanceof Error ? err.message : undefined;
        setError({
          code: 'NETWORK_ERROR',
          message: 'Failed to reach the playlist service. Check your connection and try again.',
          details,
        });
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [onPlaylistLoaded],
  );

  useEffect(() => {
    if (!autoLoadInitialUrl || !initialUrl.trim()) return;
    if (autoLoadedUrlRef.current === initialUrl) return;
    autoLoadedUrlRef.current = initialUrl;

    const controller = new AbortController();
    setUrl(initialUrl);
    void loadPlaylistFromUrl(initialUrl, controller.signal);

    return () => {
      controller.abort();
      autoLoadedUrlRef.current = null;
    };
  }, [autoLoadInitialUrl, initialUrl, loadPlaylistFromUrl]);

  const handleUrlSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void loadPlaylistFromUrl(url);
  };

  const handleManualSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const result = parseManualPlaylist(manualText, {
      title: manualTitle.trim() || undefined,
    });

    if (!result.ok) {
      setError(result.error);
      return;
    }

    onPlaylistLoaded(result.playlist);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setError(null);
    setManualFileName(file.name);

    try {
      const content = await file.text();
      setManualText(content);
      if (!manualTitle.trim()) {
        const cleanName = file.name.replace(/\.(txt|csv|json)$/i, '');
        if (cleanName) {
          setManualTitle(cleanName);
        }
      }
    } catch {
      setError({
        code: 'PARSE_ERROR',
        message: 'Could not read the selected file.',
      });
    }
  };

  const showManualFallbackHint =
    error &&
    (error.code === 'PRIVATE_OR_UNAVAILABLE' ||
      error.code === 'TRUNCATED_PLAYLIST');

  return (
    <section className="mx-auto w-full max-w-3xl">
      <div className="mb-8 text-center">
        <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-300">
          Higher-Lower Music Ranker
        </span>
        <h1 className="mt-4 text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
          Rank Every Track in Your Playlist
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-300 sm:text-base">
          Paste a Spotify or YouTube / YouTube Music playlist URL to compare
          tracks head-to-head and build your exact full top list.
        </p>
      </div>

      {initialNotice && (
        <div
          role="status"
          className="mb-5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
        >
          {initialNotice}
        </div>
      )}

      <div className="rounded-2xl border border-white/10 bg-[#12131d]/90 p-5 shadow-2xl shadow-black/40 backdrop-blur sm:p-7">
        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Playlist import method"
          className="mb-6 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#0b0c14] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'url'}
            onClick={() => {
              setMode('url');
              setError(null);
            }}
            className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
              mode === 'url'
                ? 'bg-emerald-500 text-slate-950 shadow-sm'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            Playlist URL
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'manual'}
            onClick={() => {
              setMode('manual');
              setError(null);
            }}
            className={`rounded-lg px-4 py-2.5 text-sm font-semibold transition ${
              mode === 'manual'
                ? 'bg-indigo-500 text-white shadow-sm'
                : 'text-slate-300 hover:bg-white/5 hover:text-white'
            }`}
          >
            Manual / File Import
          </button>
        </div>

        {mode === 'url' ? (
          <form onSubmit={handleUrlSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="playlist-url-input"
                className="mb-2 block text-sm font-medium text-slate-200"
              >
                Spotify or YouTube / YouTube Music Playlist URL
              </label>
              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  id="playlist-url-input"
                  type="text"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={isLoading}
                  placeholder="https://open.spotify.com/playlist/... or https://music.youtube.com/playlist?list=..."
                  aria-label="Playlist URL"
                  className="w-full flex-1 rounded-xl border border-white/15 bg-[#090a11] px-4 py-3 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-400 focus:ring-2 focus:ring-emerald-400/20 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={isLoading}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-6 py-3 text-sm font-bold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isLoading ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent"
                      />
                      Loading Playlist...
                    </>
                  ) : (
                    'Load Playlist'
                  )}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0b0c14]/70 px-4 py-3 text-xs text-slate-400">
              <p className="font-semibold text-slate-300">Supported URL formats:</p>
              <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-400">
                <li>• https://open.spotify.com/playlist/&lt;id&gt; (or spotify:playlist:&lt;id&gt;)</li>
                <li>• https://music.youtube.com/playlist?list=&lt;id&gt;</li>
                <li>• https://www.youtube.com/playlist?list=&lt;id&gt;</li>
              </ul>
            </div>
          </form>
        ) : (
          <form onSubmit={handleManualSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="manual-title-input"
                className="mb-1.5 block text-sm font-medium text-slate-200"
              >
                Playlist Name (optional)
              </label>
              <input
                id="manual-title-input"
                type="text"
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="My Favorite Tracks"
                className="w-full rounded-xl border border-white/15 bg-[#090a11] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20"
              />
            </div>

            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="manual-tracks-textarea"
                  className="text-sm font-medium text-slate-200"
                >
                  Paste Track List, CSV, or JSON
                </label>
                <label className="cursor-pointer rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/10">
                  Upload .txt / .csv / .json
                  <input
                    type="file"
                    accept=".txt,.csv,.json,text/plain,text/csv,application/json"
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>
              {manualFileName && (
                <p className="mb-1.5 text-xs text-indigo-300">
                  Loaded file: {manualFileName}
                </p>
              )}
              <textarea
                id="manual-tracks-textarea"
                rows={7}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder={
                  'Daft Punk - Harder, Better, Faster, Stronger\nRadiohead - Paranoid Android\nNujabes - Feather\n\nOr paste CSV (title,artist) or exported JSON...'
                }
                className="w-full rounded-xl border border-white/15 bg-[#090a11] p-3.5 font-mono text-xs text-white placeholder-slate-500 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-400/20"
              />
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0b0c14]/70 px-4 py-3 text-xs text-slate-400">
              <p className="font-semibold text-slate-300">Quick format hints:</p>
              <p className="mt-1">
                One track per line (<code className="text-slate-200">Artist - Title</code> or{' '}
                <code className="text-slate-200">Title</code>), RFC-4180 CSV with a{' '}
                <code className="text-slate-200">title</code> column, or exported playlist JSON.
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center justify-center rounded-xl bg-indigo-500 px-6 py-3 text-sm font-bold text-white transition hover:bg-indigo-400"
              >
                Import Tracks & Start Ranking
              </button>
            </div>
          </form>
        )}

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-100"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-rose-500/25 px-2 py-0.5 font-mono text-xs font-semibold text-rose-200">
                {error.code}
              </span>
              <span className="font-semibold">{error.message}</span>
            </div>
            {error.details && (
              <p className="mt-1.5 text-xs text-rose-200/80">{error.details}</p>
            )}
            {showManualFallbackHint && mode === 'url' && (
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => {
                    setMode('manual');
                    setError(null);
                  }}
                  className="rounded-lg border border-rose-300/40 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500/30"
                >
                  Switch to Manual / File Import
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
