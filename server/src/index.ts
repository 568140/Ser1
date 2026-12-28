import { loadConfig } from './config/env.js';
import { createDatabase } from './db/pool.js';
import { createPgRateLimiter } from './auth/rateLimit.js';
import { LocalMediaStore } from './storage/localMediaStore.js';
import { createFcmHttpV1Sender } from './push/fcmSender.js';
import { startCleanupScheduler } from './jobs/cleanup.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const config = loadConfig();

  if (config.nodeEnv === 'production' && config.sessionSecret.length < 32) {
    throw new Error('PUSH_SESSION_SECRET must be set (>= 32 characters) in production');
  }
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL must be configured');
  }

  const db = createDatabase(config);
  const mediaStore = new LocalMediaStore(config.uploadDir, config.maxUploadBytes);
  await mediaStore.init();

  const rateLimiter = createPgRateLimiter(db);
  const fcmSender = config.fcm ? createFcmHttpV1Sender(config.fcm) : null;

  const { app, wsHub } = await buildApp({
    config,
    db,
    rateLimiter,
    mediaStore,
    fcmSender,
  });

  if (config.sessionSecretEphemeral) {
    app.log.warn('Using ephemeral in-memory session secret (non-production only)');
  }
  if (!fcmSender) {
    app.log.info('FCM HTTP v1 wake-up sender is disabled (FCM_* env vars not set)');
  }

  wsHub.startHeartbeat(30_000);
  const stopCleanup = startCleanupScheduler(db, mediaStore, config.cleanupIntervalMs, () => {
    app.log.warn('Background cleanup sweep encountered an error');
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down gracefully');
    stopCleanup();
    wsHub.stopHeartbeat();
    try {
      await app.close();
      await db.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
  app.log.info({ host: config.host, port: config.port }, 'CalcNote VPS backend listening');
}

main().catch((err) => {
  console.error('Fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
