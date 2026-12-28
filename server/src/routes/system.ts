import type { FastifyInstance } from 'fastify';
import type { Database } from '../db/pool.js';
import type { WsHub } from '../ws/hub.js';

export function registerSystemRoutes(
  app: FastifyInstance,
  deps: { db: Database; wsHub: WsHub },
): void {
  app.get('/api/health', async (_req, reply) => {
    const dbOk = await deps.db.healthCheck();
    const status = dbOk ? 200 : 503;
    return reply.code(status).send({
      ok: dbOk,
      status: dbOk ? 'healthy' : 'degraded',
      db: dbOk ? 'up' : 'down',
      wsConnections: deps.wsHub.getConnectedCount(),
      serverTimeMs: Date.now(),
    });
  });

  app.get('/api/time', async (_req, reply) => {
    const now = new Date();
    reply.header('Cache-Control', 'no-store');
    reply.header('Date', now.toUTCString());
    return reply.send({
      ok: true,
      serverTimeMs: now.getTime(),
      iso: now.toISOString(),
    });
  });
}
