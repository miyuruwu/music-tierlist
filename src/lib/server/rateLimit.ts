interface RateBucket {
  count: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
  backend: 'upstash' | 'memory';
}

const MAX_TRACKED_KEYS = 5_000;
const UPSTASH_TIMEOUT_MS = 2_000;

interface UpstashConfig {
  url: string;
  token: string;
}

function getUpstashConfig(): UpstashConfig | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL ?? '').trim().replace(/\/+$/, '');
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? '').trim();
  if (!url || !token) return null;
  if (!url.startsWith('https://')) return null;
  return { url, token };
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  constructor(
    private readonly namespace: string,
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  checkLocal(key: string): RateLimitResult {
    const now = Date.now();
    const existing = this.buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      if (this.buckets.size >= MAX_TRACKED_KEYS) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, retryAfterSec: 0, backend: 'memory' };
    }

    if (existing.count >= this.maxRequests) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((existing.resetAt - now) / 1000),
      );
      return { allowed: false, retryAfterSec, backend: 'memory' };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSec: 0, backend: 'memory' };
  }

  /**
   * Uses Upstash Redis REST pipeline for distributed rate limiting when
   * `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set,
   * automatically falling back to the local in-memory limiter otherwise.
   */
  async check(key: string): Promise<RateLimitResult> {
    const upstash = getUpstashConfig();
    if (!upstash) {
      return this.checkLocal(key);
    }

    const redisKey = `rl:${this.namespace}:${key}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTASH_TIMEOUT_MS);

    try {
      const res = await fetch(`${upstash.url}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstash.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([
          ['INCR', redisKey],
          ['PEXPIRE', redisKey, String(this.windowMs), 'NX'],
          ['PTTL', redisKey],
        ]),
        signal: controller.signal,
      });

      if (!res.ok) {
        return this.checkLocal(key);
      }

      const data = (await res.json()) as Array<{ result?: unknown }>;
      const count = Number(data?.[0]?.result);
      const pttl = Number(data?.[2]?.result);

      if (!Number.isFinite(count)) {
        return this.checkLocal(key);
      }

      if (count > this.maxRequests) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((Number.isFinite(pttl) && pttl > 0 ? pttl : this.windowMs) / 1000),
        );
        return { allowed: false, retryAfterSec, backend: 'upstash' };
      }

      return { allowed: true, retryAfterSec: 0, backend: 'upstash' };
    } catch {
      // Fail gracefully to in-memory limiter if Redis is transiently unreachable
      return this.checkLocal(key);
    } finally {
      clearTimeout(timer);
    }
  }

  reset(): void {
    this.buckets.clear();
  }
}

export function getClientIp(request: Request): string {
  const vercelForwarded = request.headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) {
    const first = vercelForwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'local';
}

/**
 * Validates that a browser `Origin` header (when present) matches the request host.
 * Allows non-browser / server-to-server requests that omit `Origin`.
 */
export function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }

  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  const hostHeader = request.headers.get('host')?.trim().toLowerCase();

  let requestHost = forwardedHost || hostHeader || '';
  if (!requestHost) {
    try {
      requestHost = new URL(request.url).host.toLowerCase();
    } catch {
      return false;
    }
  }

  return originHost === requestHost;
}
