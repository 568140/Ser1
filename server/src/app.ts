import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import type { ServerConfig } from './config/env.js';
import type { Database } from './db/pool.js';
import type { RateLimiter } from './auth/rateLimit.js';
import type { LocalMediaStore } from './storage/localMediaStore.js';
import type { FcmSender } from './push/fcmSender.js';
import { WsHub } from './ws/hub.js';
import { createRequireAuth, extractBearerToken, isSessionRevoked } from './auth/middleware.js';
import { verifyHs256SessionToken } from './auth/crypto.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerPhoneRoutes } from './routes/phones.js';
import { registerConversationRoutes } from './routes/conversations.js';
import { registerCallRoutes } from './routes/calls.js';
import { registerGroupRoutes } from './routes/groups.js';
import { registerStatusRoutes } from './routes/statuses.js';
import { registerChannelRoutes } from './routes/channels.js';
import { registerMediaRoutes } from './routes/media.js';
import { registerPushRoutes } from './routes/push.js';

export interface AppDependencies {
  config: ServerConfig;
  db: Database;
  rateLimiter: RateLimiter;
  mediaStore: LocalMediaStore;
  fcmSender: FcmSender | null;
  wsHub?: WsHub;
}

/**
 * Builds a configured Fastify instance with:
 * - Strict CORS allowlist (never wildcard `*` on authenticated routes)
 * - Security headers on every response
 * - Privacy-safe request logging (never logs headers, Authorization, bodies, messages, or media)
 * - Streaming multipart upload cap
 * - Authenticated WebSocket endpoint at `/ws`
 */
export async function buildApp(deps: AppDependencies): Promise<{ app: FastifyInstance; wsHub: WsHub }> {
  const wsHub = deps.wsHub ?? new WsHub();

  const app = Fastify({
    trustProxy: deps.config.trustProxy,
    bodyLimit: 1024 * 1024, // 1 MB JSON ceiling; media uses streaming multipart
    logger: {
      level: deps.config.logLevel,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'body'],
        remove: true,
      },
      serializers: {
        req(req) {
          return {
            method: req.method,
            url: req.url.split('?')[0], // avoid logging query params/tokens
            remoteAddress: req.ip,
          };
        },
        res(res) {
          return { statusCode: res.statusCode };
        },
      },
    },
  });

  // Strict CORS origin validation (blocks wildcard * for authenticated APIs)
  const allowSet = new Set(deps.config.corsAllowedOrigins);
  await app.register(cors, {
    origin(origin, cb) {
      if (!origin) {
        cb(null, true); // Allow non-browser healthchecks / server-to-server requests
        return;
      }
      if (allowSet.has(origin)) {
        cb(null, true);
        return;
      }
      if (deps.config.nodeEnv !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        cb(null, true);
        return;
      }
      cb(null, false);
    },
    credentials: false,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Requested-With'],
    exposedHeaders: ['Date', 'X-Media-Iv', 'X-Media-Encrypted'],
  });

  await app.register(multipart, {
    limits: {
      files: 1,
      fileSize: deps.config.maxUploadBytes,
      fields: 8,
    },
  });

  await app.register(websocket, {
    options: {
      maxPayload: 16 * 1024, // Keep WS frames tiny for low-RAM VPS
    },
  });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    const statusCode = (err as { statusCode?: number }).statusCode;
    const errMessage = err instanceof Error ? err.message : 'Bad request';
    const errName = err instanceof Error ? err.name : 'UnknownError';
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      reply.code(statusCode).send({
        ok: false,
        code: 'bad_request',
        error: errMessage,
      });
      return;
    }
    req.log.error({ errName }, 'Unhandled server error');
    reply.code(500).send({
      ok: false,
      code: 'internal_error',
      error: 'Internal server error',
    });
  });

  const requireAuth = createRequireAuth(deps.config, deps.db);

  registerSystemRoutes(app, { db: deps.db, wsHub });
  registerAuthRoutes(app, { config: deps.config, db: deps.db, rateLimiter: deps.rateLimiter });
  registerPhoneRoutes(app, { db: deps.db, rateLimiter: deps.rateLimiter, wsHub, requireAuth });
  registerConversationRoutes(app, { db: deps.db, wsHub, requireAuth });
  registerCallRoutes(app, { db: deps.db, wsHub, requireAuth });
  registerGroupRoutes(app, { db: deps.db, rateLimiter: deps.rateLimiter, wsHub, requireAuth });
  registerStatusRoutes(app, { db: deps.db, wsHub, requireAuth });
  registerChannelRoutes(app, { db: deps.db, wsHub, requireAuth });
  registerMediaRoutes(app, { db: deps.db, mediaStore: deps.mediaStore, requireAuth });
  registerPushRoutes(app, {
    db: deps.db,
    rateLimiter: deps.rateLimiter,
    fcmSender: deps.fcmSender,
    requireAuth,
  });

  // Authenticated WebSocket endpoint (`/ws`)
  // Accepts token via Authorization header OR `?token=` query param during handshake (browsers can't set WS headers).
  app.get('/ws', { websocket: true }, async (socket, req) => {
    const queryToken = (req.query as { token?: string }).token;
    const token = extractBearerToken(req.headers.authorization) ?? (typeof queryToken === 'string' ? queryToken : null);

    if (!token) {
      wsHub.sendJson(socket, { type: 'error', code: 'missing_authorization' });
      socket.close(4401, 'Unauthorized');
      return;
    }

    const verified = verifyHs256SessionToken(token, {
      secret: deps.config.sessionSecret,
      issuer: deps.config.sessionIssuer,
      audience: deps.config.sessionAudience,
    });
    if (!verified.ok) {
      wsHub.sendJson(socket, { type: 'error', code: verified.code });
      socket.close(4401, 'Unauthorized');
      return;
    }

    try {
      const revoked = await isSessionRevoked(deps.db, verified.auth.accountId, verified.auth.deviceId);
      if (revoked) {
        wsHub.sendJson(socket, { type: 'error', code: 'session_revoked' });
        socket.close(4401, 'Session revoked');
        return;
      }
    } catch {
      socket.close(1013, 'Database unavailable');
      return;
    }

    const ctx = {
      socket,
      accountId: verified.auth.accountId,
      deviceId: verified.auth.deviceId,
      rooms: new Set<string>(),
      isAlive: true,
    };

    wsHub.registerClient(ctx);
    wsHub.sendJson(socket, {
      type: 'connected',
      accountId: ctx.accountId,
      deviceId: ctx.deviceId,
      serverTimeMs: Date.now(),
    });

    socket.on('pong', () => {
      ctx.isAlive = true;
    });

    socket.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      ctx.isAlive = true;
      const text = Buffer.isBuffer(data)
        ? data.toString('utf8')
        : Array.isArray(data)
          ? Buffer.concat(data).toString('utf8')
          : Buffer.from(data).toString('utf8');
      void wsHub.handleClientMessage(deps.db, ctx, text).catch(() => {
        wsHub.sendJson(socket, { type: 'error', code: 'ws_handler_error' });
      });
    });

    socket.on('close', () => {
      wsHub.removeClient(ctx);
    });

    socket.on('error', () => {
      wsHub.removeClient(ctx);
    });
  });

  return { app, wsHub };
}
