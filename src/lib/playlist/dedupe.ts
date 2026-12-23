import type { Playlist, Track } from '@/lib/types';

const EDITION_PAREN_RE =
  /\s*[\(\[]\s*(?:remaster(?:ed)?(?:\s+\d{4})?|single(?:\s+version)?|album(?:\s+version)?|radio\s+edit|deluxe(?:\s+edition)?|extended(?:\s+mix|\s+version)?|tv\s+size|short\s+ver\.?|full\s+ver\.?|explicit|clean|bonus\s+track|mono|stereo|feat\.?[^)\]]*|ft\.?[^)\]]*|\d{4}\s+remaster(?:ed)?)\s*[\)\]]/gi;

const EDITION_DASH_RE =
  /\s+[-–—]\s+(?:remaster(?:ed)?(?:\s+\d{4})?|\d{4}\s+remaster(?:ed)?|single(?:\s+version)?|album(?:\s+version)?|radio\s+edit|deluxe(?:\s+edition)?|tv\s+size|explicit|clean|bonus\s+track|mono|stereo)\s*$/i;

function normalizeExactText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeFuzzyTitle(value: string): string {
  let cleaned = value.normalize('NFKC');
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(EDITION_PAREN_RE, '').replace(EDITION_DASH_RE, '');
  }
  return cleaned
    .trim()
    .toLowerCase()
    .replace(/[\u2018\u2019'`]/g, "'")
    .replace(/\s+/g, ' ');
}

function getTrackIdKey(track: Track): string | null {
  const ext = track.externalId?.trim().toLowerCase();
  if (!ext) return null;
  return `${track.source}:${ext}`;
}

function getExactMetaKey(track: Track): string | null {
  const title = normalizeExactText(track.title);
  if (!title) return null;
  const artist = normalizeExactText(track.artist);
  return `${title}::${artist}`;
}

function getFuzzyMetaKey(track: Track): string | null {
  const title = normalizeFuzzyTitle(track.title);
  if (!title) return null;
  const artist = normalizeExactText(track.artist);
  return `${title}::${artist}`;
}

function mergeMissingMetadata(primary: Track, duplicate: Track): Track {
  const artworkUrl = primary.artworkUrl ?? duplicate.artworkUrl;
  const previewUrl = primary.previewUrl ?? duplicate.previewUrl;
  const embedUrl = primary.embedUrl ?? duplicate.embedUrl;
  const externalUrl = primary.externalUrl ?? duplicate.externalUrl;
  const durationMs = primary.durationMs ?? duplicate.durationMs;

  if (
    artworkUrl === primary.artworkUrl &&
    previewUrl === primary.previewUrl &&
    embedUrl === primary.embedUrl &&
    externalUrl === primary.externalUrl &&
    durationMs === primary.durationMs
  ) {
    return primary;
  }

  return {
    ...primary,
    artworkUrl,
    previewUrl,
    embedUrl,
    externalUrl,
    durationMs,
  };
}

export interface DeduplicateResult {
  tracks: Track[];
  removedCount: number;
}

/**
 * Removes exact duplicate tracks (matching externalId on the same source,
 * or matching case/whitespace-normalized title + artist), keeping the first
 * occurrence while opportunistically preserving any missing metadata.
 */
export function deduplicateTracks(tracks: Track[]): DeduplicateResult {
  const result: Track[] = [];
  const indexByIdKey = new Map<string, number>();
  const indexByMetaKey = new Map<string, number>();
  let removedCount = 0;

  for (const track of tracks) {
    const idKey = getTrackIdKey(track);
    const metaKey = getExactMetaKey(track);

    const existingIdx =
      (idKey !== null ? indexByIdKey.get(idKey) : undefined) ??
      (metaKey !== null ? indexByMetaKey.get(metaKey) : undefined);

    if (existingIdx !== undefined) {
      result[existingIdx] = mergeMissingMetadata(result[existingIdx], track);
      removedCount += 1;
      continue;
    }

    const nextIdx = result.length;
    result.push(track);
    if (idKey !== null) {
      indexByIdKey.set(idKey, nextIdx);
    }
    if (metaKey !== null) {
      indexByMetaKey.set(metaKey, nextIdx);
    }
  }

  return { tracks: result, removedCount };
}

export function deduplicatePlaylist(playlist: Playlist): {
  playlist: Playlist;
  removedCount: number;
} {
  const { tracks, removedCount } = deduplicateTracks(playlist.tracks);
  if (removedCount === 0) {
    return { playlist, removedCount: 0 };
  }

  return {
    playlist: {
      ...playlist,
      tracks,
    },
    removedCount,
  };
}

export function countDuplicateTracks(tracks: Track[]): number {
  return deduplicateTracks(tracks).removedCount;
}

/**
 * Finds a track in `candidates` that appears to be an exact or edition-variant
 * duplicate of `target` (e.g. same externalId, same title+artist, or same base
 * title + artist after stripping "(Remastered)", "(TV Size)", "- Radio Edit", etc.).
 */
export function findPossibleDuplicate(
  target: Track,
  candidates: Track[],
): Track | null {
  const targetIdKey = getTrackIdKey(target);
  const targetExact = getExactMetaKey(target);
  const targetFuzzy = getFuzzyMetaKey(target);

  for (const candidate of candidates) {
    if (candidate.id === target.id) continue;

    if (targetIdKey !== null && getTrackIdKey(candidate) === targetIdKey) {
      return candidate;
    }
    if (targetExact !== null && getExactMetaKey(candidate) === targetExact) {
      return candidate;
    }
    if (targetFuzzy !== null && getFuzzyMetaKey(candidate) === targetFuzzy) {
      return candidate;
    }
  }

  return null;
}
