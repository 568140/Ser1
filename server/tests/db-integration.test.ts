import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createDatabase } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPgRateLimiter } from '../src/auth/rateLimit.js';

const dbUrl = (process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? '').trim();

test('PostgreSQL migrations are repeatable and rate limiter works atomically', { skip: !dbUrl && 'TEST_DATABASE_URL / DATABASE_URL not set' }, async () => {
  const db = createDatabase({
    databaseUrl: dbUrl,
    pgPoolMax: 2,
    pgIdleTimeoutMs: 5000,
    pgConnectionTimeoutMs: 5000,
    pgSsl: false,
  });

  try {
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    const first = await runMigrations(db, migrationsDir);
    assert.ok(first.applied.length >= 0);

    // Second run must be completely idempotent (zero re-applied)
    const second = await runMigrations(db, migrationsDir);
    assert.equal(second.applied.length, 0);

    // Ensure schema starts empty with zero auto-seeded phones
    const countRes = await db.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM phones');
    assert.equal(countRes.rows[0]?.cnt, '0');

    // Rate limiter test
    const rl = createPgRateLimiter(db);
    const key = `test-rl-${Date.now()}`;
    assert.equal(await rl.consume(key, 2, 30), true);
    assert.equal(await rl.consume(key, 2, 30), true);
    assert.equal(await rl.consume(key, 2, 30), false);
  } finally {
    await db.close();
  }
});
