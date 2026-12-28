import pg, { type Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import type { ServerConfig } from '../config/env.js';

export interface DbExecutor {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface Database {
  pool: Pool | null;
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<QueryResult<R>>;
  withTransaction<T>(fn: (client: DbExecutor) => Promise<T>): Promise<T>;
  healthCheck(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Creates a small, VPS-friendly PostgreSQL connection pool.
 * On a 960 MB RAM server we default to max 8 pooled connections.
 */
export function createDatabase(config: Pick<
  ServerConfig,
  'databaseUrl' | 'pgPoolMax' | 'pgIdleTimeoutMs' | 'pgConnectionTimeoutMs' | 'pgSsl'
>): Database {
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is not configured');
  }

  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: config.pgPoolMax,
    idleTimeoutMillis: config.pgIdleTimeoutMs,
    connectionTimeoutMillis: config.pgConnectionTimeoutMs,
    ssl: config.pgSsl ? { rejectUnauthorized: true } : undefined,
    application_name: 'calc-vault-server',
  });

  return {
    pool,
    query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) {
      return pool.query<R>(text, values);
    },
    async withTransaction<T>(fn: (client: DbExecutor) => Promise<T>): Promise<T> {
      const client: PoolClient = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback failure when connection is already dropped.
        }
        throw err;
      } finally {
        client.release();
      }
    },
    async healthCheck(): Promise<boolean> {
      try {
        const res = await pool.query<{ ok: number }>('SELECT 1 AS ok');
        return res.rows[0]?.ok === 1;
      } catch {
        return false;
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}
