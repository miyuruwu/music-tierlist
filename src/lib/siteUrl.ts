export const DEFAULT_SITE_URL = 'https://music-tierlist.vercel.app';

function normalizeSiteUrlCandidate(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  // Reject internal whitespace, backslashes, and protocol-relative / path-relative inputs
  if (/[\s\\]/.test(trimmed) || trimmed.startsWith('/')) {
    return null;
  }

  let candidate: string;
  if (/^https?:\/\//i.test(trimmed)) {
    // Require an authority host immediately after `://` (rejects `https:///evil.com`)
    if (!/^https?:\/\/[^/\s\\?#]/i.test(trimmed)) {
      return null;
    }
    candidate = trimmed;
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))/.test(trimmed)) {
    // Reject opaque or non-HTTP(S) schemes (e.g. `https:evil.com`, `ftp://...`, `javascript:...`)
    return null;
  } else {
    candidate = `https://${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname || parsed.username || parsed.password) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function getSiteUrl(): string {
  const candidates = [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ];

  for (const candidate of candidates) {
    const normalized = normalizeSiteUrlCandidate(candidate);
    if (normalized) return normalized;
  }

  return DEFAULT_SITE_URL;
}
