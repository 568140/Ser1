import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import type { RateLimiter } from '../auth/rateLimit.js';
import type { FcmSender } from '../push/fcmSender.js';
import { sha256Hex } from '../auth/crypto.js';
import { authorizePushDispatch } from '../auth/authz.js';
import {
  APP_LIMITS,
  APP_VERSION_RE,
  buildMaskedFcmData,
  EVENT_ID_RE,
  findForbiddenSensitiveKey,
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidAccountId,
  isValidConvId,
  isValidDeviceId,
  isValidEventType,
  isValidFcmToken,
  isValidPlatform,
  isValidTargetKind,
  sanitizeDeviceLabel,
  type PushPlatform,
} from '../auth/validation.js';

/**
 * Push notification registration & masked data-only wake-up dispatch backed by PostgreSQL.
 * Optional FCM HTTP v1 sender is used strictly for Android/Web background wake-up;
 * zero message content, phone numbers, media, or encryption keys ever enter push payloads.
 */
export function registerPushRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    rateLimiter: RateLimiter;
    fcmSender: FcmSender | null;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  app.post('/api/push/register', { preHandler: deps.requireAuth, bodyLimit: 16 * 1024 }, async (req, reply) => {
    const withinLimit = await deps.rateLimiter.consume(`preg:${req.auth!.accountId}`, 20, 60);
    if (!withinLimit) return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Rate limit exceeded' });

    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });
    if (!hasOnlyAllowedKeys(req.body, ['platform', 'token', 'deviceId', 'deviceLabel', 'appVersion', 'accountId'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { platform, token, deviceId, deviceLabel, appVersion, accountId } = req.body;
    if (!isValidPlatform(platform)) return reply.code(400).send({ ok: false, code: 'invalid_platform', error: 'Invalid platform' });
    if (!isValidFcmToken(token)) return reply.code(400).send({ ok: false, code: 'invalid_token', error: 'Invalid token' });
    if (!isValidDeviceId(deviceId)) return reply.code(400).send({ ok: false, code: 'invalid_device_id', error: 'Invalid deviceId' });
    if (accountId !== undefined && accountId !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'account_mismatch', error: 'Token account mismatch' });
    }
    if (deviceId !== req.auth!.deviceId) {
      return reply.code(403).send({ ok: false, code: 'device_mismatch', error: 'Token device mismatch' });
    }
    const cleanVersion =
      appVersion !== undefined && typeof appVersion === 'string' && APP_VERSION_RE.test(appVersion)
        ? appVersion
        : null;

    const tokenHash = sha256Hex(token);

    await deps.db.withTransaction(async (client) => {
      // Remove duplicate registration of the same token under any previous device.
      await client.query('DELETE FROM push_devices WHERE token_hash = $1 AND NOT (account_id = $2 AND device_id = $3)', [
        tokenHash,
        req.auth!.accountId,
        deviceId,
      ]);

      await client.query(
        `INSERT INTO push_devices (
           account_id, device_id, platform, token, token_hash, device_label, app_version, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())
         ON CONFLICT (account_id, device_id) DO UPDATE
           SET platform = EXCLUDED.platform,
               token = EXCLUDED.token,
               token_hash = EXCLUDED.token_hash,
               device_label = EXCLUDED.device_label,
               app_version = EXCLUDED.app_version,
               updated_at = NOW()`,
        [req.auth!.accountId, deviceId, platform, token, tokenHash, sanitizeDeviceLabel(deviceLabel), cleanVersion],
      );

      // Enforce max 20 devices per account by pruning oldest entries.
      await client.query(
        `DELETE FROM push_devices
         WHERE account_id = $1
           AND device_id NOT IN (
             SELECT device_id FROM push_devices
             WHERE account_id = $1
             ORDER BY updated_at DESC
             LIMIT $2
           )`,
        [req.auth!.accountId, APP_LIMITS.maxDevicesPerAccount],
      );
    });

    return reply.send({ ok: true });
  });

  app.post('/api/push/unregister', { preHandler: deps.requireAuth, bodyLimit: 16 * 1024 }, async (req, reply) => {
    const withinLimit = await deps.rateLimiter.consume(`punreg:${req.auth!.accountId}`, 20, 60);
    if (!withinLimit) return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Rate limit exceeded' });

    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });
    if (!hasOnlyAllowedKeys(req.body, ['platform', 'deviceId', 'token', 'accountId'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { deviceId, accountId } = req.body;
    if (!isValidDeviceId(deviceId)) return reply.code(400).send({ ok: false, code: 'invalid_device_id', error: 'Invalid deviceId' });
    if (accountId !== undefined && accountId !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'account_mismatch', error: 'Token account mismatch' });
    }
    if (deviceId !== req.auth!.deviceId) {
      return reply.code(403).send({ ok: false, code: 'device_mismatch', error: 'Token device mismatch' });
    }

    await deps.db.query('DELETE FROM push_devices WHERE account_id = $1 AND device_id = $2', [
      req.auth!.accountId,
      deviceId,
    ]);
    return reply.send({ ok: true });
  });

  app.post('/api/push/dispatch', { preHandler: deps.requireAuth, bodyLimit: 16 * 1024 }, async (req, reply) => {
    const withinLimit = await deps.rateLimiter.consume(`pdisp:${req.auth!.accountId}`, 60, 60);
    if (!withinLimit) return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Rate limit exceeded' });

    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });
    if (findForbiddenSensitiveKey(req.body)) {
      return reply.code(400).send({
        ok: false,
        code: 'sensitive_field_forbidden',
        error: 'Push dispatch payload must not contain message content, media, phone numbers, or encryption fields',
      });
    }
    if (
      !hasOnlyAllowedKeys(req.body, [
        'eventId',
        'type',
        'targetKind',
        'targetId',
        'recipientIds',
        'senderDeviceId',
        'createdAtMs',
      ])
    ) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }

    const { eventId, type, targetKind, targetId, recipientIds, senderDeviceId, createdAtMs } = req.body;
    if (typeof eventId !== 'string' || !EVENT_ID_RE.test(eventId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_event_id', error: 'Invalid eventId' });
    }
    if (!isValidEventType(type)) return reply.code(400).send({ ok: false, code: 'invalid_event_type', error: 'Invalid type' });
    if (!isValidTargetKind(targetKind)) return reply.code(400).send({ ok: false, code: 'invalid_target_kind', error: 'Invalid targetKind' });
    if (!isValidConvId(targetId)) return reply.code(400).send({ ok: false, code: 'invalid_target_id', error: 'Invalid targetId' });
    if (!Array.isArray(recipientIds) || recipientIds.length === 0) {
      return reply.code(400).send({ ok: false, code: 'invalid_recipients', error: 'recipientIds must be non-empty' });
    }
    const uniqueRecipients = Array.from(new Set(recipientIds));
    if (uniqueRecipients.length > APP_LIMITS.maxRecipientsPerDispatch || !uniqueRecipients.every(isValidAccountId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_recipients', error: 'Invalid recipientIds' });
    }
    if (senderDeviceId !== undefined && !isValidDeviceId(senderDeviceId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_sender_device_id', error: 'Invalid senderDeviceId' });
    }
    if (createdAtMs !== undefined && (typeof createdAtMs !== 'number' || !Number.isFinite(createdAtMs) || createdAtMs < 0)) {
      return reply.code(400).send({ ok: false, code: 'invalid_created_at', error: 'Invalid createdAtMs' });
    }

    const authz = await authorizePushDispatch(deps.db, {
      senderAccountId: req.auth!.accountId,
      targetKind,
      targetId,
      recipientIds: uniqueRecipients,
    });
    if (!authz.ok) {
      return reply.code(authz.statusCode).send({ ok: false, code: authz.code, error: authz.message });
    }

    // Event deduplication (1 hour TTL)
    const eventHash = sha256Hex(`${req.auth!.accountId}:${eventId}`);
    const dedup = await deps.db.query(
      `INSERT INTO push_events (event_hash, created_at, expires_at)
       VALUES ($1, NOW(), NOW() + INTERVAL '1 hour')
       ON CONFLICT (event_hash) DO NOTHING
       RETURNING event_hash`,
      [eventHash],
    );
    if (!dedup.rows[0]) {
      return reply.send({ ok: true, deduplicated: true, sentCount: 0 });
    }

    if (!deps.fcmSender) {
      return reply.send({
        ok: true,
        fcmConfigured: false,
        sentCount: 0,
      });
    }

    const devicesRes = await deps.db.query<{
      account_id: string;
      device_id: string;
      platform: PushPlatform;
      token: string;
    }>(
      `SELECT account_id, device_id, platform, token
       FROM push_devices
       WHERE account_id = ANY($1::char(64)[])`,
      [authz.allowedRecipients],
    );

    const maskedData = buildMaskedFcmData({
      eventId,
      type,
      targetKind,
      targetId,
      createdAtMs: Number.isFinite(Number(createdAtMs)) ? Math.floor(Number(createdAtMs)) : Date.now(),
    });
    const highPriority = type === 'call_invite';

    let sentCount = 0;
    let prunedCount = 0;
    for (const dev of devicesRes.rows) {
      if (senderDeviceId && dev.account_id.trim() === req.auth!.accountId && dev.device_id === senderDeviceId) {
        continue;
      }
      const res = await deps.fcmSender.sendDataOnly({
        token: dev.token,
        platform: dev.platform,
        data: maskedData,
        highPriority,
      });
      if (res.ok) {
        sentCount += 1;
      } else if (res.invalidToken) {
        await deps.db.query('DELETE FROM push_devices WHERE account_id = $1 AND device_id = $2', [
          dev.account_id,
          dev.device_id,
        ]);
        prunedCount += 1;
      }
    }

    return reply.send({ ok: true, sentCount, prunedCount });
  });
}
