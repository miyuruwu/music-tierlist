import {
  parseManualPlaylists,
  type PlaylistCollectionResponse,
} from '@/lib/import/manual';
import type { Playlist } from '@/lib/types';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const MAX_ENTRY_UNCOMPRESSED_BYTES = 32 * 1024 * 1024; // 32 MB per-entry cap
const MAX_TOTAL_UNCOMPRESSED_BYTES = 64 * 1024 * 1024; // 64 MB cumulative archive cap

interface ZipCentralEntry {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function getBaseFileName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts[parts.length - 1] ?? '';
}

function isSpotifyPlaylistExportFilename(path: string): boolean {
  const normalized = path.replace(/\\/g, '/');
  if (
    normalized.startsWith('__MACOSX/') ||
    normalized.includes('/__MACOSX/')
  ) {
    return false;
  }
  const base = getBaseFileName(normalized);
  if (!base || base.startsWith('._')) return false;
  return /^playlist\d*\.json$/i.test(base) || /^yourlibrary\.json$/i.test(base);
}

function findEocdOffset(view: DataView): number {
  const minOffset = Math.max(0, view.byteLength - 22 - 65535);
  for (let offset = view.byteLength - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  return -1;
}

function readCentralDirectory(bytes: Uint8Array): ZipCentralEntry[] | null {
  if (bytes.byteLength < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(view);
  if (eocdOffset === -1) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (
    centralDirOffset + centralDirSize > bytes.byteLength ||
    centralDirOffset > bytes.byteLength
  ) {
    return null;
  }

  const decoder = new TextDecoder('utf-8');
  const entries: ZipCentralEntry[] = [];
  let cursor = centralDirOffset;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > bytes.byteLength) return null;
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_SIGNATURE) return null;

    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const fileNameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > bytes.byteLength) return null;

    const fileName = decoder.decode(bytes.subarray(nameStart, nameEnd));
    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'ZIP decompression is not supported in this browser. Unzip the folder and upload Playlist1.json instead.',
    );
  }

  let stream: DecompressionStream;
  try {
    stream = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error(
      'ZIP decompression is not supported in this browser. Unzip the folder and upload Playlist1.json instead.',
    );
  }

  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(
      new Uint8Array(
        compressed.buffer as ArrayBuffer,
        compressed.byteOffset,
        compressed.byteLength,
      ),
    )
    .then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > MAX_ENTRY_UNCOMPRESSED_BYTES) {
        writePromise.catch(() => {});
        await reader.cancel();
        throw new Error('ZIP entry exceeds maximum supported size (32 MB).');
      }
      chunks.push(value);
    }
  }

  await writePromise;

  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function extractEntryText(
  bytes: Uint8Array,
  entry: ZipCentralEntry,
): Promise<string> {
  if (entry.uncompressedSize > MAX_ENTRY_UNCOMPRESSED_BYTES) {
    throw new Error('ZIP entry exceeds maximum supported size (32 MB).');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localHeaderOffset;
  if (offset + 30 > bytes.byteLength) {
    throw new Error('Corrupt ZIP local header.');
  }
  if (view.getUint32(offset, true) !== LOCAL_HEADER_SIGNATURE) {
    throw new Error('Invalid ZIP local file signature.');
  }

  const fileNameLen = view.getUint16(offset + 26, true);
  const extraLen = view.getUint16(offset + 28, true);
  const dataStart = offset + 30 + fileNameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new Error('Truncated ZIP entry data.');
  }

  const slice = bytes.subarray(dataStart, dataEnd);
  let rawBytes: Uint8Array;

  if (entry.compressionMethod === 0) {
    rawBytes = slice;
  } else if (entry.compressionMethod === 8) {
    rawBytes = await inflateRaw(slice);
  } else {
    throw new Error(
      `Unsupported ZIP compression method (${entry.compressionMethod}).`,
    );
  }

  return new TextDecoder('utf-8').decode(rawBytes);
}

/**
 * Extracts playlists from a Spotify Account Data `.zip` archive client-side
 * by reading `Playlist*.json` and `YourLibrary.json` entries.
 */
export async function parseSpotifyAccountZip(
  buffer: ArrayBuffer,
): Promise<PlaylistCollectionResponse> {
  const bytes = new Uint8Array(buffer);
  const entries = readCentralDirectory(bytes);

  if (!entries) {
    return {
      ok: false,
      error: {
        code: 'PARSE_ERROR',
        message: 'Could not read this ZIP archive. Please check that it is a valid .zip file.',
      },
    };
  }

  const matchingEntries = entries
    .filter((entry) => isSpotifyPlaylistExportFilename(entry.fileName))
    .sort((a, b) => {
      const aBase = getBaseFileName(a.fileName).toLowerCase();
      const bBase = getBaseFileName(b.fileName).toLowerCase();
      const aIsLib = aBase === 'yourlibrary.json';
      const bIsLib = bBase === 'yourlibrary.json';
      if (aIsLib !== bIsLib) return aIsLib ? 1 : -1;
      return aBase.localeCompare(bBase, undefined, { numeric: true });
    });

  if (matchingEntries.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message:
          'No Spotify playlist files (Playlist1.json or YourLibrary.json) were found inside this ZIP archive.',
      },
    };
  }

  const collected: Playlist[] = [];
  let cumulativeBytes = 0;

  for (const entry of matchingEntries) {
    cumulativeBytes += entry.uncompressedSize;
    if (cumulativeBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      return {
        ok: false,
        error: {
          code: 'PARSE_ERROR',
          message:
            'ZIP archive exceeds maximum supported size (64 MB). Please extract Playlist1.json and upload it directly.',
        },
      };
    }
    let text: string;
    try {
      text = await extractEntryText(bytes, entry);
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'PARSE_ERROR',
          message:
            err instanceof Error
              ? err.message
              : `Failed to extract ${getBaseFileName(entry.fileName)} from ZIP.`,
        },
      };
    }

    const baseName = getBaseFileName(entry.fileName);
    const parsed = parseManualPlaylists(text, { format: 'json' });
    if (parsed.ok) {
      for (let i = 0; i < parsed.playlists.length; i++) {
        const pl = parsed.playlists[i];
        collected.push({
          ...pl,
          id: `manual:zip:${baseName}:${i}`,
        });
      }
    }
  }

  if (collected.length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_PLAYLIST',
        message:
          'Found Spotify export files in the ZIP, but none contained any tracks.',
      },
    };
  }

  return { ok: true, playlists: collected };
}

export { isSpotifyPlaylistExportFilename };
