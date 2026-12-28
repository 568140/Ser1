import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerConfig } from '../config/env.js';
import type { Database } from '../db/pool.js';
import type { RateLimiter } from '../auth/rateLimit.js';
import {
  BASE64URL_PROOF_RE,
  CHALLENGE_ID_RE,
  CHALLENGE_TTL_MS,
  generateChallengeId,
  generateEphemeralP256KeyPair,
  generateNonce,
  importClientP256PublicKey,
  signHs256SessionToken,
  verifyEcdhProof,
} from '../auth/crypto.js';
import {
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidAccountId,
  isValidDeviceId,
} from '../auth/validation.js';

const CHALLENGE_RATE_LIMIT = { max: 15, windowSec: 60 };
const SESSION_RATE_LIMIT = { max: 15, windowSec: 60 };

/**
 * ECDH P-256 Challenge–Response session endpoints.
 * Fully compatible with existing `src/services/pushSessionClient.ts`:
 *   - POST /api/push/challenge  &  POST /api/auth/challenge
 *   - POST /api/push/session    &  POST /api/auth/session
 *
 * Security invariants:
 * - Single-use 2-minute ephemeral challenge stored server-only in `push_challenges`.
 * - Challenge is atomically marked `used = TRUE` in SQL BEFORE proof verification
 *   to prevent replay attacks and brute-force retries.
 * - Challenge row is deleted in `finally` so ephemeral server private key material is purged.
 */
export function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    config: ServerConfig;
    db: Database;
    rateLimiter: RateLimiter;
    nowMs?: () => number;
  },
): void {
  const nowMs = deps.nowMs ?? Date.now;

  async function handleChallenge(req: FastifyRequest, reply: FastifyReply) {
    if (!deps.config.sessionSecret || deps.config.sessionSecret.length < 32) {
      return reply.code(503).send({
        ok: false,
        code: 'session_secret_not_configured',
        error: 'Session signing secret is not configured on the server',
      });
    }

    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['accountId', 'deviceId'])) {
      return reply.code(400).send({
        ok: false,
        code: 'unexpected_fields',
        error: 'Unexpected fields in challenge request',
      });
    }

    const { accountId, deviceId } = req.body;
    if (!isValidAccountId(accountId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_account_id', error: 'Invalid accountId' });
    }
    if (!isValidDeviceId(deviceId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_device_id', error: 'Invalid deviceId' });
    }

    const withinLimit = await deps.rateLimiter.consume(
      `chl:${accountId}:${req.ip}`,
      CHALLENGE_RATE_LIMIT.max,
      CHALLENGE_RATE_LIMIT.windowSec,
    );
    if (!withinLimit) {
      return reply.code(429).send({
        ok: false,
        code: 'rate_limited',
        error: 'Too many challenge requests, please retry shortly',
      });
    }

    const phoneRes = await deps.db.query<{ public_key_spki: string }>(
      'SELECT public_key_spki FROM phones WHERE phone_hash = $1',
      [accountId],
    );
    const publicKeySpki = phoneRes.rows[0]?.public_key_spki;
    if (!publicKeySpki || !importClientP256PublicKey(publicKeySpki)) {
      return reply.code(404).send({
        ok: false,
        code: 'account_not_found',
        error: 'Account public key is unavailable',
      });
    }

    const ephemeral = generateEphemeralP256KeyPair();
    const challengeId = generateChallengeId();
    const nonce = generateNonce();
    const now = nowMs();
    const expiresAtMs = now + CHALLENGE_TTL_MS;

    await deps.db.query(
      `INSERT INTO push_challenges (
         challenge_id, account_id, device_id, nonce, server_private_key_pkcs8, used, created_at, expires_at
       ) VALUES ($1, $2, $3, $4, $5, FALSE, to_timestamp($6 / 1000.0), to_timestamp($7 / 1000.0))`,
      [challengeId, accountId, deviceId, nonce, ephemeral.privateKeyPkcs8, now, expiresAtMs],
    );

    return reply.send({
      ok: true,
      challengeId,
      serverPublicKeySpki: ephemeral.publicKeySpki,
      nonce,
      expiresAtMs,
    });
  }

  async function handleSession(req: FastifyRequest, reply: FastifyReply) {
    if (!deps.config.sessionSecret || deps.config.sessionSecret.length < 32) {
      return reply.code(503).send({
        ok: false,
        code: 'session_secret_not_configured',
        error: 'Session signing secret is not configured on the server',
      });
    }

    if (
      !isPlainObject(req.body) ||
      !hasOnlyAllowedKeys(req.body, ['accountId', 'deviceId', 'challengeId', 'proof'])
    ) {
      return reply.code(400).send({
        ok: false,
        code: 'unexpected_fields',
        error: 'Unexpected fields in session request',
      });
    }

    const { accountId, deviceId, challengeId, proof } = req.body;
    if (!isValidAccountId(accountId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_account_id', error: 'Invalid accountId' });
    }
    if (!isValidDeviceId(deviceId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_device_id', error: 'Invalid deviceId' });
    }
    if (typeof challengeId !== 'string' || !CHALLENGE_ID_RE.test(challengeId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_challenge_id', error: 'Invalid challengeId' });
    }
    if (typeof proof !== 'string' || !BASE64URL_PROOF_RE.test(proof)) {
      return reply.code(400).send({ ok: false, code: 'invalid_proof_format', error: 'Invalid proof format' });
    }

    const withinLimit = await deps.rateLimiter.consume(
      `ses:${accountId}:${req.ip}`,
      SESSION_RATE_LIMIT.max,
      SESSION_RATE_LIMIT.windowSec,
    );
    if (!withinLimit) {
      return reply.code(429).send({
        ok: false,
        code: 'rate_limited',
        error: 'Too many session verification attempts',
      });
    }

    const now = nowMs();

    // Atomic single-use claim: only marks unused, unexpired, matching challenge as consumed.
    const claimRes = await deps.db.query<{
      nonce: string;
      server_private_key_pkcs8: string;
    }>(
      `UPDATE push_challenges
       SET used = TRUE,
           consumed_at = to_timestamp($4 / 1000.0)
       WHERE challenge_id = $1
         AND account_id = $2
         AND device_id = $3
         AND used = FALSE
         AND expires_at > to_timestamp($4 / 1000.0)
       RETURNING nonce, server_private_key_pkcs8`,
      [challengeId, accountId, deviceId, now],
    );

    const claimed = claimRes.rows[0];
    if (!claimed) {
      return reply.code(401).send({
        ok: false,
        code: 'invalid_challenge',
        error: 'Challenge not found, expired, mismatched, or already consumed',
      });
    }

    let proofValid = false;
    try {
      const phoneRes = await deps.db.query<{ public_key_spki: string }>(
        'SELECT public_key_spki FROM phones WHERE phone_hash = $1',
        [accountId],
      );
      const clientPublicKeySpki = phoneRes.rows[0]?.public_key_spki;
      if (clientPublicKeySpki) {
        proofValid = verifyEcdhProof({
          serverPrivateKeyPkcs8: claimed.server_private_key_pkcs8,
          clientPublicKeySpki,
          challengeId,
          nonce: claimed.nonce,
          accountId,
          deviceId,
          proof,
        });
      }
    } finally {
      // Purge ephemeral server private key material regardless of outcome.
      await deps.db.query('DELETE FROM push_challenges WHERE challenge_id = $1', [challengeId]).catch(() => {});
    }

    if (!proofValid) {
      return reply.code(401).send({
        ok: false,
        code: 'invalid_proof',
        error: 'Cryptographic proof verification failed',
      });
    }

    // Ensure session isn't explicitly revoked before issuing a fresh token.
    const sessRes = await deps.db.query<{ revoked: boolean }>(
      'SELECT revoked FROM phone_sessions WHERE phone_hash = $1 AND session_id = $2',
      [accountId, deviceId],
    );
    if (sessRes.rows[0]?.revoked === true) {
      return reply.code(401).send({
        ok: false,
        code: 'session_revoked',
        error: 'Device session has been revoked',
      });
    }

    const issued = signHs256SessionToken({
      accountId,
      deviceId,
      secret: deps.config.sessionSecret,
      issuer: deps.config.sessionIssuer,
      audience: deps.config.sessionAudience,
      nowSec: Math.floor(now / 1000),
      ttlSec: deps.config.sessionTtlSec,
    });

    return reply.send({
      ok: true,
      token: issued.token,
      expiresAtMs: issued.expiresAtMs,
    });
  }

  // Register both current push paths and unified auth aliases
  app.post('/api/push/challenge', { bodyLimit: 16 * 1024 }, handleChallenge);
  app.post('/api/auth/challenge', { bodyLimit: 16 * 1024 }, handleChallenge);
  app.post('/api/push/session', { bodyLimit: 16 * 1024 }, handleSession);
  app.post('/api/auth/session', { bodyLimit: 16 * 1024 }, handleSession);
}
