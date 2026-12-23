'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { parseManualPlaylists } from '@/lib/import/manual';
import {
  isSpotifyPlaylistExportFilename,
  parseSpotifyAccountZip,
} from '@/lib/import/spotifyZip';
import {
  countDuplicateTracks,
  deduplicatePlaylist,
} from '@/lib/playlist/dedupe';
import type {
  Playlist,
  PlaylistApiResponse,
  PlaylistError,
} from '@/lib/types';
import { IconFolder, IconUpload } from '@/components/Icons';

export interface PlaylistLoadMeta {
  duplicatesRemoved?: number;
}

export interface PlaylistInputProps {
  onPlaylistLoaded: (playlist: Playlist, meta?: PlaylistLoadMeta) => void;
  initialUrl?: string;
  autoLoadInitialUrl?: boolean;
  initialNotice?: string | null;
}

type InputMode = 'url' | 'manual';

const PREVIEW_CATALOG = [
  { rank: '01', title: 'Plastic Love', artist: 'Mariya Takeuchi', duration: '4:52' },
  { rank: '02', title: 'Midnight City', artist: 'M83', duration: '4:03' },
  { rank: '03', title: 'Feather', artist: 'Nujabes', duration: '2:55' },
  { rank: '04', title: 'Paranoid Android', artist: 'Radiohead', duration: '6:23' },
] as const;

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () =>
      reject(reader.error ?? new Error('Failed to read file as text'));
    reader.readAsText(file);
  });
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () =>
      reject(reader.error ?? new Error('Failed to read file as buffer'));
    reader.readAsArrayBuffer(file);
  });
}

function formatCatalogIndex(index: number): string {
  return String(index + 1).padStart(2, '0');
}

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
  const [importedPlaylists, setImportedPlaylists] = useState<Playlist[] | null>(
    null,
  );
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [autoDedupe, setAutoDedupe] = useState(true);

  const autoDedupeRef = useRef(autoDedupe);
  useEffect(() => {
    autoDedupeRef.current = autoDedupe;
  }, [autoDedupe]);

  const deliverPlaylist = useCallback(
    (playlist: Playlist) => {
      if (autoDedupeRef.current) {
        const { playlist: deduped, removedCount } =
          deduplicatePlaylist(playlist);
        onPlaylistLoaded(deduped, { duplicatesRemoved: removedCount });
        return;
      }
      onPlaylistLoaded(playlist, { duplicatesRemoved: 0 });
    },
    [onPlaylistLoaded],
  );

  const autoLoadedUrlRef = useRef<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const importSeqRef = useRef(0);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, [mode]);

  useEffect(() => {
    return () => {
      submitAbortRef.current?.abort();
    };
  }, []);

  const loadPlaylistFromUrl = useCallback(
    async (targetUrl: string, signal?: AbortSignal) => {
      const trimmed = targetUrl.trim();
      if (!trimmed) {
        setIsLoading(false);
        setError({
          code: 'INVALID_URL',
          message:
            'Please enter a Spotify or YouTube / YouTube Music playlist URL.',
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

        deliverPlaylist(data.playlist);
      } catch (err) {
        if (signal?.aborted) return;
        const details = err instanceof Error ? err.message : undefined;
        setError({
          code: 'NETWORK_ERROR',
          message:
            'Failed to reach the playlist service. Check your connection and try again.',
          details,
        });
      } finally {
        if (!signal?.aborted) {
          setIsLoading(false);
        }
      }
    },
    [deliverPlaylist],
  );

  useEffect(() => {
    if (!autoLoadInitialUrl || !initialUrl.trim()) return;
    if (autoLoadedUrlRef.current === initialUrl) return;
    autoLoadedUrlRef.current = initialUrl;

    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;
    setUrl(initialUrl);
    void loadPlaylistFromUrl(initialUrl, controller.signal).finally(() => {
      if (submitAbortRef.current === controller) {
        submitAbortRef.current = null;
      }
    });

    return () => {
      controller.abort();
      if (submitAbortRef.current === controller) {
        submitAbortRef.current = null;
      }
      autoLoadedUrlRef.current = null;
    };
  }, [autoLoadInitialUrl, initialUrl, loadPlaylistFromUrl]);

  const handleUrlSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    submitAbortRef.current?.abort();
    const controller = new AbortController();
    submitAbortRef.current = controller;
    void loadPlaylistFromUrl(url, controller.signal).finally(() => {
      if (submitAbortRef.current === controller) {
        submitAbortRef.current = null;
      }
    });
  };

  const handleCancelUrlLoad = () => {
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    setIsLoading(false);
  };

  const handleManualSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const result = parseManualPlaylists(manualText, {
      title: manualTitle.trim() || undefined,
    });

    if (!result.ok) {
      setError(result.error);
      return;
    }

    if (result.playlists.length > 1) {
      setImportedPlaylists(result.playlists);
      return;
    }

    deliverPlaylist(result.playlists[0]);
  };

  const handleImportedFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const seq = ++importSeqRef.current;
    const files = Array.from(fileList);
    setError(null);
    setImportedPlaylists(null);
    setIsParsingFile(true);

    try {
      // Single ZIP file (e.g. Spotify_Account_Data.zip)
      if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
        const zipFile = files[0];
        setManualFileName(zipFile.name);
        const buffer = await readFileAsArrayBuffer(zipFile);
        const result = await parseSpotifyAccountZip(buffer);
        if (importSeqRef.current !== seq) return;
        if (!result.ok) {
          setError(result.error);
          return;
        }
        setManualText('');
        setImportedPlaylists(result.playlists);
        return;
      }

      // Multiple files / uploaded folder (e.g. unzipped Spotify Account Data folder)
      if (files.length > 1) {
        const spotifyExportFiles = files
          .filter((f) =>
            isSpotifyPlaylistExportFilename(f.webkitRelativePath || f.name),
          )
          .sort((a, b) => {
            const aIsLib = /^yourlibrary\.json$/i.test(a.name);
            const bIsLib = /^yourlibrary\.json$/i.test(b.name);
            if (aIsLib !== bIsLib) return aIsLib ? 1 : -1;
            return a.name.localeCompare(b.name, undefined, { numeric: true });
          });

        const candidateFiles =
          spotifyExportFiles.length > 0
            ? spotifyExportFiles
            : files.filter((f) => /\.(json|csv|txt)$/i.test(f.name));

        if (candidateFiles.length === 0) {
          if (importSeqRef.current !== seq) return;
          setError({
            code: 'EMPTY_PLAYLIST',
            message:
              'No playlist files (Playlist1.json, YourLibrary.json, .json, .csv, or .txt) were found in the selected folder.',
          });
          return;
        }

        const folderLabel =
          files[0].webkitRelativePath?.split('/')[0] ||
          `${candidateFiles.length} selected files`;
        setManualFileName(folderLabel);

        const collected: Playlist[] = [];
        let lastError: PlaylistError | null = null;

        for (const f of candidateFiles) {
          const content = await readFileAsText(f);
          if (importSeqRef.current !== seq) return;
          const parsed = parseManualPlaylists(content);
          if (parsed.ok) {
            for (let i = 0; i < parsed.playlists.length; i++) {
              collected.push({
                ...parsed.playlists[i],
                id: `manual:folder:${f.name}:${i}`,
              });
            }
          } else {
            lastError = parsed.error;
          }
        }

        if (importSeqRef.current !== seq) return;
        if (collected.length === 0) {
          setError(
            lastError ?? {
              code: 'EMPTY_PLAYLIST',
              message:
                'No playlists with valid tracks were found in the selected files.',
            },
          );
          return;
        }

        setManualText('');
        setImportedPlaylists(collected);
        return;
      }

      // Single text / CSV / JSON file
      const file = files[0];
      setManualFileName(file.name);
      const content = await readFileAsText(file);
      if (importSeqRef.current !== seq) return;

      const isJsonFile =
        /\.json$/i.test(file.name) || content.trim().startsWith('{');
      const isLargeOrSpotifyExport =
        content.length > 50_000 || isSpotifyPlaylistExportFilename(file.name);

      if (isJsonFile) {
        const parsed = parseManualPlaylists(content, {
          format: 'json',
          title: manualTitle.trim() || undefined,
        });

        if (
          parsed.ok &&
          (parsed.playlists.length > 1 || isLargeOrSpotifyExport)
        ) {
          setManualText('');
          setImportedPlaylists(parsed.playlists);
          return;
        }

        if (!parsed.ok && isLargeOrSpotifyExport) {
          setError(parsed.error);
          return;
        }
      }

      setManualText(content);
      if (!manualTitle.trim()) {
        const cleanName = file.name.replace(/\.(txt|csv|json)$/i, '');
        if (cleanName) {
          setManualTitle(cleanName);
        }
      }
    } catch {
      if (importSeqRef.current !== seq) return;
      setError({
        code: 'PARSE_ERROR',
        message: 'Could not read the selected file(s).',
      });
    } finally {
      if (importSeqRef.current === seq) {
        setIsParsingFile(false);
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await handleImportedFiles(e.target.files);
    e.target.value = '';
  };

  const handleSelectImportedPlaylist = (playlist: Playlist) => {
    const customTitle = manualTitle.trim();
    const finalPlaylist =
      importedPlaylists && importedPlaylists.length === 1 && customTitle
        ? { ...playlist, title: customTitle }
        : playlist;
    deliverPlaylist(finalPlaylist);
  };

  const showManualFallbackHint =
    error &&
    (error.code === 'PRIVATE_OR_UNAVAILABLE' ||
      error.code === 'TRUNCATED_PLAYLIST' ||
      error.code === 'RATE_LIMITED' ||
      error.code === 'NETWORK_ERROR');

  const switchMode = (nextMode: InputMode) => {
    submitAbortRef.current?.abort();
    submitAbortRef.current = null;
    setIsLoading(false);
    setMode(nextMode);
    setError(null);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      switchMode(mode === 'url' ? 'manual' : 'url');
    }
  };

  return (
    <section className="mx-auto w-full">
      {initialNotice && (
        <div
          role="status"
          className="mb-6 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-sm text-[var(--text-primary)]"
        >
          {initialNotice}
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-12 lg:pt-4">
        {/* Left Column: Editorial Headline + Listening Deck Preview */}
        <div className="space-y-8">
          <div className="space-y-4">
            <h1 className="font-display text-4xl font-normal leading-[1.04] tracking-[-0.02em] text-[var(--text-primary)] sm:text-5xl lg:text-[56px]">
              Turn your playlist into one exact ranking
            </h1>
            <p className="max-w-lg text-base leading-7 text-[var(--text-secondary)]">
              Bring in a Spotify or YouTube Music playlist, listen to two tracks
              at a time, and settle the full order from first to last.
            </p>
          </div>

          {/* Coded Product Preview: Catalog & Deck */}
          <div
            aria-hidden="true"
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5"
          >
            <div className="mb-4 flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                <span className="text-xs font-medium text-[var(--text-primary)]">
                  Sample catalog order
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                <span className="keycap">1</span>
                <span className="keycap">2</span>
                <span>pick higher</span>
              </div>
            </div>

            <div className="divide-y divide-[var(--border-hairline)]">
              {PREVIEW_CATALOG.map((row, idx) => (
                <div
                  key={row.rank}
                  className="flex items-center justify-between gap-4 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`w-6 font-mono text-xs tabular-nums ${
                        idx === 0
                          ? 'font-medium text-[var(--accent)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {row.rank}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                        {row.title}
                      </p>
                      <p className="truncate text-xs text-[var(--text-secondary)]">
                        {row.artist}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--text-muted)]">
                    {row.duration}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Column: Import Console */}
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6">
          {/* Mode Tabs */}
          <div
            role="tablist"
            aria-label="Playlist import method"
            onKeyDown={handleTabKeyDown}
            className="mb-6 grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] p-1"
          >
            <button
              id="tab-url"
              type="button"
              role="tab"
              aria-selected={mode === 'url'}
              aria-controls="tabpanel-url"
              onClick={() => switchMode('url')}
              className={`min-h-10 rounded-lg px-2 py-2 text-sm font-medium transition-[background-color,color] duration-150 sm:px-4 ${
                mode === 'url'
                  ? 'bg-[var(--bg-raised)] text-[var(--text-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              Playlist URL
            </button>
            <button
              id="tab-manual"
              type="button"
              role="tab"
              aria-selected={mode === 'manual'}
              aria-controls="tabpanel-manual"
              onClick={() => switchMode('manual')}
              className={`min-h-10 rounded-lg px-2 py-2 text-sm font-medium transition-[background-color,color] duration-150 sm:px-4 ${
                mode === 'manual'
                  ? 'bg-[var(--bg-raised)] text-[var(--text-primary)] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              Manual / File Import
            </button>
          </div>

          {mode === 'url' ? (
            <form
              id="tabpanel-url"
              role="tabpanel"
              aria-label="URL import panel"
              onSubmit={handleUrlSubmit}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="playlist-url-input"
                  className="mb-2 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Spotify or YouTube Music playlist URL
                </label>
                <div className="flex flex-col gap-3">
                  <input
                    id="playlist-url-input"
                    type="text"
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      if (error) setError(null);
                    }}
                    disabled={isLoading}
                    placeholder="https://open.spotify.com/playlist/..."
                    aria-label="Playlist URL"
                    className="h-12 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-recessed)] px-4 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-[border-color] duration-150 focus:border-[var(--accent)] focus:outline-none disabled:opacity-60"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={isLoading}
                      className="inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--text-primary)] px-5 text-sm font-medium text-[var(--bg-recessed)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isLoading ? (
                        <>
                          <span
                            aria-hidden="true"
                            className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--bg-recessed)] border-t-transparent"
                          />
                          Loading Playlist...
                        </>
                      ) : (
                        'Load Playlist'
                      )}
                    </button>
                    {isLoading && (
                      <button
                        type="button"
                        onClick={handleCancelUrlLoad}
                        className="inline-flex h-12 items-center justify-center rounded-lg border border-[var(--border-control)] bg-[var(--bg-raised)] px-4 text-sm font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] p-4 text-xs text-[var(--text-muted)]">
                <p className="font-medium text-[var(--text-secondary)]">
                  Supported links
                </p>
                <ul className="mt-2 space-y-1 font-mono text-[11px] leading-5 text-[var(--text-muted)]">
                  <li>open.spotify.com/playlist/&lt;id&gt;</li>
                  <li>music.youtube.com/playlist?list=&lt;id&gt;</li>
                  <li>youtube.com/playlist?list=&lt;id&gt;</li>
                </ul>
              </div>
            </form>
          ) : (
            <form
              id="tabpanel-manual"
              role="tabpanel"
              aria-label="Manual import panel"
              onSubmit={handleManualSubmit}
              className="space-y-4"
            >
              <div>
                <label
                  htmlFor="manual-title-input"
                  className="mb-2 block text-sm font-medium text-[var(--text-primary)]"
                >
                  Playlist Name (optional)
                </label>
                <input
                  id="manual-title-input"
                  type="text"
                  value={manualTitle}
                  onChange={(e) => {
                    setManualTitle(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Late Night Rotation"
                  className="h-10 w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-recessed)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-[border-color] duration-150 focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="manual-tracks-textarea"
                    className="text-sm font-medium text-[var(--text-primary)]"
                  >
                    Paste Track List, CSV, or JSON
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      className={`inline-flex min-h-8 items-center gap-2 rounded-lg border border-[var(--border-control)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 focus-within:ring-2 focus-within:ring-[var(--accent)] focus-within:ring-offset-2 focus-within:ring-offset-[var(--bg-card)] ${
                        isParsingFile
                          ? 'cursor-not-allowed opacity-60'
                          : 'cursor-pointer hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <IconUpload />
                      Upload .txt / .csv / .json / .zip
                      <input
                        type="file"
                        multiple
                        disabled={isParsingFile}
                        accept=".txt,.csv,.json,.zip,text/plain,text/csv,application/json,application/zip,application/x-zip-compressed"
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                    </label>
                    <label
                      className={`inline-flex min-h-8 items-center gap-2 rounded-lg border border-[var(--border-control)] bg-[var(--bg-raised)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 focus-within:ring-2 focus-within:ring-[var(--accent)] focus-within:ring-offset-2 focus-within:ring-offset-[var(--bg-card)] ${
                        isParsingFile
                          ? 'cursor-not-allowed opacity-60'
                          : 'cursor-pointer hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <IconFolder />
                      Upload Spotify Data Folder
                      <input
                        ref={folderInputRef}
                        type="file"
                        multiple
                        disabled={isParsingFile}
                        onChange={handleFileChange}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>

                {manualFileName && (
                  <p className="mb-2 font-mono text-xs text-[var(--accent)]">
                    Loaded: {manualFileName}
                  </p>
                )}

                {isParsingFile ? (
                  <div className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] px-4 py-10 text-sm text-[var(--text-secondary)]">
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--accent)] border-t-transparent"
                    />
                    Reading Spotify data files...
                  </div>
                ) : importedPlaylists ? (
                  <div
                    role="region"
                    aria-label="Imported playlists"
                    className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-[var(--text-primary)]">
                        Found {importedPlaylists.length}{' '}
                        {importedPlaylists.length === 1
                          ? 'playlist'
                          : 'playlists'}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setImportedPlaylists(null);
                          setManualFileName(null);
                        }}
                        className="h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-secondary)] transition-[background-color,color] duration-150 hover:bg-[var(--bg-raised-hover)] hover:text-[var(--text-primary)]"
                      >
                        Clear
                      </button>
                    </div>
                    <ul className="max-h-72 divide-y divide-[var(--border-hairline)] overflow-y-auto pr-1">
                      {importedPlaylists.map((pl, idx) => {
                        const duplicateCount = countDuplicateTracks(pl.tracks);
                        return (
                          <li
                            key={pl.id}
                            className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                          >
                            <div className="flex min-w-0 flex-1 items-baseline gap-3">
                              <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                                {formatCatalogIndex(idx)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                                  {pl.title}
                                </p>
                                <p className="truncate text-xs tabular-nums text-[var(--text-muted)]">
                                  {pl.tracks.length}{' '}
                                  {pl.tracks.length === 1 ? 'track' : 'tracks'}
                                  {duplicateCount > 0
                                    ? ` · ${duplicateCount} ${duplicateCount === 1 ? 'duplicate' : 'duplicates'}`
                                    : ''}
                                  {pl.description ? ` · ${pl.description}` : ''}
                                </p>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSelectImportedPlaylist(pl)}
                              className="h-8 shrink-0 rounded-lg bg-[var(--text-primary)] px-3 text-xs font-medium text-[var(--bg-recessed)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98]"
                            >
                              Rank Playlist
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : (
                  <textarea
                    id="manual-tracks-textarea"
                    rows={7}
                    value={manualText}
                    onChange={(e) => {
                      setManualText(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={
                      'Daft Punk - Harder, Better, Faster, Stronger\nRadiohead - Paranoid Android\nNujabes - Feather'
                    }
                    className="w-full rounded-lg border border-[var(--border-control)] bg-[var(--bg-recessed)] p-4 font-mono text-xs leading-5 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-[border-color] duration-150 focus:border-[var(--accent)] focus:outline-none"
                  />
                )}
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] p-4 text-xs leading-5 text-[var(--text-muted)]">
                Accepts <code className="text-[var(--text-secondary)]">Artist - Title</code>{' '}
                lines, CSV, exported JSON, or Spotify Account Data (
                <code className="text-[var(--text-secondary)]">Spotify_Account_Data.zip</code>,{' '}
                <code className="text-[var(--text-secondary)]">Playlist1.json</code>,{' '}
                <code className="text-[var(--text-secondary)]">YourLibrary.json</code>)
              </div>

              {!importedPlaylists && (
                <button
                  type="submit"
                  className="inline-flex h-12 w-full items-center justify-center rounded-lg bg-[var(--text-primary)] px-5 text-sm font-medium text-[var(--bg-recessed)] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-[background-color,transform] duration-150 hover:bg-[#e4ddd0] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-card)]"
                >
                  Import Tracks & Start Ranking
                </button>
              )}
            </form>
          )}

          <label
            htmlFor="auto-dedupe-checkbox"
            className="mt-4 flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-recessed)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] transition-[border-color,color] duration-150 hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <input
              id="auto-dedupe-checkbox"
              type="checkbox"
              checked={autoDedupe}
              onChange={(e) => setAutoDedupe(e.target.checked)}
              className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--accent)]"
            />
            <span>
              Remove exact duplicate songs automatically on load
            </span>
          </label>

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-[var(--semantic-negative-border)] bg-[var(--semantic-negative-bg)] p-4 text-sm text-[#f2c6c3]"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded border border-[var(--semantic-negative-border)] bg-[var(--bg-recessed)] px-2 py-0.5 font-mono text-[11px] text-[var(--semantic-negative)]">
                  {error.code}
                </span>
                <span className="font-medium text-[var(--text-primary)]">
                  {error.message}
                </span>
              </div>
              {error.details && (
                <p className="mt-2 text-xs text-[var(--text-secondary)]">
                  {error.details}
                </p>
              )}
              {showManualFallbackHint && mode === 'url' && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('manual');
                      setError(null);
                    }}
                    className="h-8 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] px-3 text-xs font-medium text-[var(--text-primary)] transition-[background-color] duration-150 hover:bg-[var(--bg-raised-hover)]"
                  >
                    Switch to Manual / File Import
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
