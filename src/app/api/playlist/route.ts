import { NextResponse } from 'next/server';
import { ingestPlaylist } from '@/lib/ingestion';
import type { PlaylistApiResponse, PlaylistErrorCode } from '@/lib/types';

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
  let body: unknown;
  try {
    body = await request.json();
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
    return NextResponse.json(result, {
      status: errorCodeToHttpStatus(result.error.code),
    });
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
