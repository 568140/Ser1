import type { Database } from '../db/pool.js';
import type { LocalMediaStore } from '../storage/localMediaStore.js';

export interface CleanupStats {
  expiredChallenges: number;
  expiredPushEvents: number;
  expiredRateLimits: number;
  expiredStatuses: number;
  expiredMediaObjects: number;
  staleIceCandidates: number;
}

/**
 * Deletes expired transient records and expired status/media files from disk.
 * Runs safely and idempotently on a low-overhead background interval.
 */
export async function runCleanupOnce(
  db: Database,
  mediaStore: LocalMediaStore,
): Promise<CleanupStats> {
  const ch = await db.query('DELETE FROM push_challenges WHERE expires_at <= NOW()');
  const pe = await db.query('DELETE FROM push_events WHERE expires_at <= NOW()');
  const rl = await db.query('DELETE FROM push_rate_limits WHERE reset_at <= NOW()');
  const st = await db.query('DELETE FROM statuses WHERE expires_at <= NOW()');
  const ice = await db.query(
    `DELETE FROM call_candidates WHERE created_at <= NOW() - INTERVAL '2 hours'`,
  );

  // Remove expired media files on disk first, then DB metadata rows.
  const expMedia = await db.query<{ id: string; storage_key: string }>(
    `SELECT id, storage_key FROM media_objects WHERE expires_at IS NOT NULL AND expires_at <= NOW() LIMIT 200`,
  );
  let deletedMediaCount = 0;
  for (const row of expMedia.rows) {
    try {
      await mediaStore.delete(row.storage_key);
      await db.query('DELETE FROM media_objects WHERE id = $1', [row.id]);
      deletedMediaCount += 1;
    } catch {
      // Keep row for retry on next sweep if unlink temporarily failed.
    }
  }

  return {
    expiredChallenges: ch.rowCount ?? 0,
    expiredPushEvents: pe.rowCount ?? 0,
    expiredRateLimits: rl.rowCount ?? 0,
    expiredStatuses: st.rowCount ?? 0,
    expiredMediaObjects: deletedMediaCount,
    staleIceCandidates: ice.rowCount ?? 0,
  };
}

export function startCleanupScheduler(
  db: Database,
  mediaStore: LocalMediaStore,
  intervalMs: number,
  onError?: (err: unknown) => void,
): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await runCleanupOnce(db, mediaStore);
    } catch (err) {
      onError?.(err);
    } finally {
      running = false;
    }
  }, intervalMs);
  timer.unref();

  return () => clearInterval(timer);
}
