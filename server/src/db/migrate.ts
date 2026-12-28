import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Database } from './pool.js';

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Repeatable, transactional SQL migration runner.
 * Tracks applied filenames and SHA-256 checksums inside `schema_migrations`.
 * Never mutates or seeds application data.
 */
export async function runMigrations(
  db: Database,
  migrationsDir: string = path.resolve(process.cwd(), 'migrations'),
): Promise<MigrationResult> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    VARCHAR(255) PRIMARY KEY,
      checksum    CHAR(64) NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const entries = await fs.readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const existingRes = await db.query<{ filename: string; checksum: string }>(
    'SELECT filename, checksum FROM schema_migrations',
  );
  const existingMap = new Map(existingRes.rows.map((row) => [row.filename, row.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of sqlFiles) {
    const fullPath = path.resolve(migrationsDir, filename);
    if (!fullPath.startsWith(path.resolve(migrationsDir) + path.sep)) {
      throw new Error(`Unsafe migration path rejected: ${filename}`);
    }
    const sql = await fs.readFile(fullPath, 'utf8');
    const checksum = sha256(sql);
    const recorded = existingMap.get(filename);

    if (recorded) {
      if (recorded !== checksum) {
        throw new Error(
          `Migration checksum mismatch for ${filename}. Never modify an already-applied migration.`,
        );
      }
      skipped.push(filename);
      continue;
    }

    await db.withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        'INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)',
        [filename, checksum],
      );
    });
    applied.push(filename);
  }

  return { applied, skipped };
}
