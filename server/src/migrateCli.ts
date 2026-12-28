import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config/env.js';
import { createDatabase } from './db/pool.js';
import { runMigrations } from './db/migrate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, '..', 'migrations');

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL must be configured before running migrations');
  }
  const db = createDatabase(config);
  try {
    const result = await runMigrations(db, migrationsDir);
    console.log(
      `Migrations complete. Applied: [${result.applied.join(', ') || 'none'}], Skipped: [${result.skipped.join(', ') || 'none'}]`,
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
