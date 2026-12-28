import type { Database } from '../db/pool.js';
import { sha256Hex } from './crypto.js';

export interface RateLimiter {
  consume(bucketKey: string, max: number, windowSec: number): Promise<boolean>;
}

/**
 * Atomic PostgreSQL fixed-window rate limiter stored in `push_rate_limits`.
 * Uses a single INSERT ... ON CONFLICT DO UPDATE statement to avoid race conditions.
 */
export function createPgRateLimiter(db: Database): RateLimiter {
  return {
    async consume(bucketKey: string, max: number, windowSec: number): Promise<boolean> {
      const safeMax = Math.max(1, Math.floor(max));
      const safeWindow = Math.max(1, Math.floor(windowSec));
      const bucketHash = sha256Hex(bucketKey);

      const res = await db.query<{ count: number }>(
        `
        INSERT INTO push_rate_limits (bucket_hash, count, reset_at)
        VALUES ($1, 1, NOW() + make_interval(secs => $2))
        ON CONFLICT (bucket_hash) DO UPDATE
          SET count = CASE
                        WHEN push_rate_limits.reset_at <= NOW() THEN 1
                        ELSE push_rate_limits.count + 1
                      END,
              reset_at = CASE
                           WHEN push_rate_limits.reset_at <= NOW()
                             THEN NOW() + make_interval(secs => $2)
                           ELSE push_rate_limits.reset_at
                         END
        RETURNING count
        `,
        [bucketHash, safeWindow],
      );

      const currentCount = res.rows[0]?.count ?? 1;
      return currentCount <= safeMax;
    },
  };
}

/**
 * Lightweight bounded in-memory rate limiter used in unit tests or before DB init.
 */
export function createMemoryRateLimiter(maxBuckets = 5000): RateLimiter {
  const buckets = new Map<string, { count: number; resetAtMs: number }>();

  return {
    async consume(bucketKey: string, max: number, windowSec: number): Promise<boolean> {
      const now = Date.now();
      const key = sha256Hex(bucketKey);
      const existing = buckets.get(key);

      if (!existing || existing.resetAtMs <= now) {
        if (buckets.size >= maxBuckets) {
          for (const [k, v] of buckets) {
            if (v.resetAtMs <= now) buckets.delete(k);
          }
          if (buckets.size >= maxBuckets) {
            const oldestKey = buckets.keys().next().value;
            if (oldestKey) buckets.delete(oldestKey);
          }
        }
        buckets.set(key, { count: 1, resetAtMs: now + windowSec * 1000 });
        return true;
      }

      existing.count += 1;
      return existing.count <= max;
    },
  };
}
