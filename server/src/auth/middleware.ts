import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ServerConfig } from '../config/env.js';
import type { Database } from '../db/pool.js';
import { verifyHs256SessionToken, type VerifiedSessionAuth } from './crypto.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: VerifiedSessionAuth;
  }
}

export function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) return null;
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/i.exec(authorizationHeader.trim());
  return match ? match[1] : null;
}

export async function isSessionRevoked(
  db: Database,
  accountId: string,
  deviceId: string,
): Promise<boolean> {
  const res = await db.query<{ revoked: boolean }>(
    `SELECT revoked FROM phone_sessions WHERE phone_hash = $1 AND session_id = $2`,
    [accountId, deviceId],
  );
  // If no explicit session row exists yet, treat as allowed only if not explicitly revoked.
  // Once a session row is revoked via /api/phones/:hash/sessions/:id/revoke, access is blocked immediately.
  return res.rows[0]?.revoked === true;
}

export function createRequireAuth(config: ServerConfig, db: Database) {
  return async function requireAuth(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      await reply.code(401).send({
        ok: false,
        code: 'missing_authorization',
        error: 'Bearer token is required',
      });
      return;
    }

    const verified = verifyHs256SessionToken(token, {
      secret: config.sessionSecret,
      issuer: config.sessionIssuer,
      audience: config.sessionAudience,
    });
    if (!verified.ok) {
      await reply.code(verified.statusCode).send({
        ok: false,
        code: verified.code,
        error: verified.message,
      });
      return;
    }

    try {
      const revoked = await isSessionRevoked(db, verified.auth.accountId, verified.auth.deviceId);
      if (revoked) {
        await reply.code(401).send({
          ok: false,
          code: 'session_revoked',
          error: 'Device session has been revoked',
        });
        return;
      }
    } catch {
      await reply.code(503).send({
        ok: false,
        code: 'database_unavailable',
        error: 'Unable to verify session status',
      });
      return;
    }

    request.auth = verified.auth;
  };
}
