import { AppError } from '../errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Fixed-window in-memory rate limiter.
 *
 * Limits are per process, which matches the single-process deployment model.
 * Buckets are pruned lazily so an attacker cannot grow memory without bound.
 */
export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private operations = 0;

  constructor(
    private readonly enabled: boolean,
    private readonly now: () => number = () => Date.now(),
  ) {}

  enforce(key: string, limit: number, windowMs: number): void {
    if (!this.enabled) return;
    const now = this.now();
    this.operations += 1;
    if (this.operations % 500 === 0) this.prune(now);

    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return;
    }
    if (bucket.count >= limit) {
      throw new AppError('RATE_LIMITED', 'Too many requests', {
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
      });
    }
    bucket.count += 1;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private prune(now: number): void {
    if (this.buckets.size < 5000) {
      for (const [key, bucket] of this.buckets) {
        if (bucket.resetAt <= now) this.buckets.delete(key);
      }
      return;
    }
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
    if (this.buckets.size > 50_000) this.buckets.clear();
  }
}

export const WINDOWS = {
  login: 15 * 60_000,
  register: 60 * 60_000,
  password: 60 * 60_000,
  generation: 60_000,
  upload: 60_000,
  adminMutation: 60_000,
} as const;
