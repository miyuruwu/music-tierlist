import { NextResponse } from 'next/server';
import { ingestPlaylist } from '@/lib/ingestion';
import {
  getClientIp,
  isAllowedOrigin,
  SlidingWindowRateLimiter,
} from '@/lib/server/rateLimit';
import type { PlaylistApiResponse, PlaylistErrorCode } from '@/lib/types';

const MAX_PLAYLIST_BODY_BYTES = 4_096;
const playlistRateLimiter = new SlidingWindowRateLimiter('playlist', 30, 60_000);

function errorCodeToHttpStatus(code: PlaylistErrorCode): number {
  switch (code) {
    case 'INVALID_URL':
    case 'UNSUPPORTED_URL':
      return 400;
    case 'PRIVATE_OR_UNAVAILABLE':
      return 404;
    case 'EMPTY_PLAYLIST':
    case 'TRUNCATED_PLAYLIST':
      return 422;
    case 'RATE_LIMITED':
      return 429;
    case 'PARSE_ERROR':
      return 502;
    case 'NETWORK_ERROR':
      return 504;
    default:
      return 502;
  }
}

export async function POST(
  request: Request,
): Promise<NextResponse<PlaylistApiResponse>> {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'Cross-origin requests are not allowed.',
        },
      },
      { status: 403 },
    );
  }

  const rate = await playlistRateLimiter.check(getClientIp(request));
  if (!rate.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'RATE_LIMITED',
          message:
            'Too many playlist requests. Please wait a moment and try again.',
        },
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSec) },
      },
    );
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_PLAYLIST_BODY_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'Request body is too large.',
        },
      },
      { status: 413 },
    );
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'Could not read request body.',
        },
      },
      { status: 400 },
    );
  }

  if (new TextEncoder().encode(rawText).byteLength > MAX_PLAYLIST_BODY_BYTES) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'Request body is too large.',
        },
      },
      { status: 413 },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'Invalid JSON request body. Expected { "url": "..." }.',
        },
      },
      { status: 400 },
    );
  }

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    typeof (body as { url?: unknown }).url !== 'string' ||
    (body as { url: string }).url.trim().length === 0
  ) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'INVALID_URL',
          message: 'Please provide a non-empty playlist "url" string.',
        },
      },
      { status: 400 },
    );
  }

  try {
    const result = await ingestPlaylist((body as { url: string }).url);
    if (result.ok) {
      return NextResponse.json(result, { status: 200 });
    }
    const status = errorCodeToHttpStatus(result.error.code);
    // Do not leak raw internal transport details on 5xx responses
    const safeError =
      status >= 500
        ? { code: result.error.code, message: result.error.message }
        : result.error;
    return NextResponse.json({ ok: false, error: safeError }, { status });
  } catch {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'PARSE_ERROR',
          message: 'Unexpected error while ingesting playlist.',
        },
      },
      { status: 502 },
    );
  }
}
