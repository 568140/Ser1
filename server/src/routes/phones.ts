import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import type { RateLimiter } from '../auth/rateLimit.js';
import type { WsHub } from '../ws/hub.js';
import { importClientP256PublicKey } from '../auth/crypto.js';
import {
  APP_LIMITS,
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidDeviceId,
  isValidDocId,
  isValidPhoneHash,
  isValidUuid,
  sanitizeDeviceLabel,
  sanitizeText,
  validatePrivacySettings,
} from '../auth/validation.js';

function mapPhoneRow(row: Record<string, unknown>) {
  return {
    phoneHash: String(row.phone_hash).trim(),
    displayName: row.display_name,
    publicKeySpki: row.public_key_spki,
    keyFingerprint: row.key_fingerprint,
    pinHash: row.pin_hash,
    pinSalt: row.pin_salt,
    pinIterations: Number(row.pin_iterations),
    wrappedPrivateKey: row.wrapped_private_key,
    wrapIv: row.wrap_iv,
    wrapSalt: row.wrap_salt,
    triggerMode: row.trigger_mode,
    autoLockMinutes: Number(row.auto_lock_minutes),
    bio: row.bio ?? '',
    avatarMediaId: row.avatar_media_id ?? null,
    avatarDataUrl: row.avatar_data_url ?? '',
    isOnline: Boolean(row.is_online),
    lastActiveAtMs: row.last_active_at ? new Date(String(row.last_active_at)).getTime() : null,
    privacySettings: row.privacy_settings,
    createdAtMs: row.created_at ? new Date(String(row.created_at)).getTime() : null,
    updatedAtMs: row.updated_at ? new Date(String(row.updated_at)).getTime() : null,
  };
}

/**
 * Phone account endpoints.
 * Listing all phones is strictly disabled; lookups accept exact SHA-256 `phoneHash` only
 * and are rate-limited to deter enumeration.
 */
export function registerPhoneRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    rateLimiter: RateLimiter;
    wsHub: WsHub;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  // Exact registration (idempotent if same keypair retries; 409 if phoneHash exists with different key).
  app.post('/api/phones', { bodyLimit: 256 * 1024 }, async (req, reply) => {
    const allowedIp = await deps.rateLimiter.consume(`reg:${req.ip}`, 10, 60);
    if (!allowedIp) {
      return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Too many account creation requests' });
    }
    if (!isPlainObject(req.body)) {
      return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON object required' });
    }

    const allowed = [
      'phoneHash',
      'displayName',
      'publicKeySpki',
      'keyFingerprint',
      'pinHash',
      'pinSalt',
      'pinIterations',
      'wrappedPrivateKey',
      'wrapIv',
      'wrapSalt',
      'triggerMode',
      'autoLockMinutes',
    ];
    if (!hasOnlyAllowedKeys(req.body, allowed)) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }

    const b = req.body;
    const displayName = sanitizeText(b.displayName, APP_LIMITS.maxNameLength);
    const pinIterations = Number(b.pinIterations);
    const autoLockMinutes = Number(b.autoLockMinutes ?? 5);
    const triggerMode = b.triggerMode ?? 'equals';

    if (!isValidPhoneHash(b.phoneHash)) {
      return reply.code(400).send({ ok: false, code: 'invalid_phone_hash', error: 'Invalid phoneHash' });
    }
    if (!displayName) {
      return reply.code(400).send({ ok: false, code: 'invalid_display_name', error: 'Invalid displayName' });
    }
    if (typeof b.publicKeySpki !== 'string' || !importClientP256PublicKey(b.publicKeySpki)) {
      return reply.code(400).send({ ok: false, code: 'invalid_public_key', error: 'Invalid P-256 SPKI public key' });
    }
    if (typeof b.keyFingerprint !== 'string' || b.keyFingerprint.length < 8 || b.keyFingerprint.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_fingerprint', error: 'Invalid keyFingerprint' });
    }
    if (typeof b.pinHash !== 'string' || b.pinHash.length < 20 || b.pinHash.length > 128) {
      return reply.code(400).send({ ok: false, code: 'invalid_pin_envelope', error: 'Invalid pinHash' });
    }
    if (typeof b.pinSalt !== 'string' || b.pinSalt.length < 12 || b.pinSalt.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_pin_envelope', error: 'Invalid pinSalt' });
    }
    if (!Number.isInteger(pinIterations) || pinIterations < APP_LIMITS.minPbkdf2Rounds || pinIterations > APP_LIMITS.maxPbkdf2Rounds) {
      return reply.code(400).send({ ok: false, code: 'invalid_pin_iterations', error: 'Invalid pinIterations' });
    }
    if (typeof b.wrappedPrivateKey !== 'string' || b.wrappedPrivateKey.length < 20 || b.wrappedPrivateKey.length > 4096) {
      return reply.code(400).send({ ok: false, code: 'invalid_key_wrap', error: 'Invalid wrappedPrivateKey' });
    }
    if (typeof b.wrapIv !== 'string' || b.wrapIv.length < 12 || b.wrapIv.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_key_wrap', error: 'Invalid wrapIv' });
    }
    if (typeof b.wrapSalt !== 'string' || b.wrapSalt.length < 12 || b.wrapSalt.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_key_wrap', error: 'Invalid wrapSalt' });
    }
    if (triggerMode !== 'equals' && triggerMode !== 'double_equals') {
      return reply.code(400).send({ ok: false, code: 'invalid_trigger_mode', error: 'Invalid triggerMode' });
    }
    if (!Number.isInteger(autoLockMinutes) || autoLockMinutes < 0 || autoLockMinutes > 1440) {
      return reply.code(400).send({ ok: false, code: 'invalid_auto_lock', error: 'Invalid autoLockMinutes' });
    }

    const insertRes = await deps.db.query(
      `INSERT INTO phones (
         phone_hash, display_name, public_key_spki, key_fingerprint,
         pin_hash, pin_salt, pin_iterations,
         wrapped_private_key, wrap_iv, wrap_salt,
         trigger_mode, auto_lock_minutes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (phone_hash) DO NOTHING
       RETURNING *`,
      [
        b.phoneHash,
        displayName,
        b.publicKeySpki.trim(),
        b.keyFingerprint.trim(),
        b.pinHash,
        b.pinSalt,
        pinIterations,
        b.wrappedPrivateKey,
        b.wrapIv,
        b.wrapSalt,
        triggerMode,
        autoLockMinutes,
      ],
    );

    if (insertRes.rows[0]) {
      return reply.code(201).send({ ok: true, account: mapPhoneRow(insertRes.rows[0]) });
    }

    return reply.code(409).send({
      ok: false,
      code: 'account_exists',
      error: 'An account already exists for this phone hash',
    });
  });

  // Exact lookup by phoneHash (used for cross-device encrypted envelope fetch and contact discovery).
  // Rate-limited tightly to prevent enumeration.
  app.post('/api/phones/lookup', { bodyLimit: 4 * 1024 }, async (req, reply) => {
    const withinLimit = await deps.rateLimiter.consume(`lookup:${req.ip}`, 30, 60);
    if (!withinLimit) {
      return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Too many lookup requests' });
    }
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['phoneHash'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { phoneHash } = req.body;
    if (!isValidPhoneHash(phoneHash)) {
      return reply.code(400).send({ ok: false, code: 'invalid_phone_hash', error: 'Invalid phoneHash' });
    }

    const res = await deps.db.query('SELECT * FROM phones WHERE phone_hash = $1', [phoneHash]);
    if (!res.rows[0]) {
      return reply.send({ ok: true, found: false, account: null });
    }
    return reply.send({ ok: true, found: true, account: mapPhoneRow(res.rows[0]) });
  });

  // Authenticated own-profile read
  app.get('/api/phones/me', { preHandler: deps.requireAuth }, async (req, reply) => {
    const res = await deps.db.query('SELECT * FROM phones WHERE phone_hash = $1', [req.auth!.accountId]);
    if (!res.rows[0]) {
      return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Account not found' });
    }
    return reply.send({ ok: true, account: mapPhoneRow(res.rows[0]) });
  });

  // Update own profile, presence, preferences, or re-wrapped security envelope
  app.patch('/api/phones/me', { preHandler: deps.requireAuth, bodyLimit: 256 * 1024 }, async (req, reply) => {
    if (!isPlainObject(req.body)) {
      return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON object required' });
    }
    const allowed = [
      'displayName',
      'bio',
      'avatarDataUrl',
      'avatarMediaId',
      'isOnline',
      'privacySettings',
      'triggerMode',
      'autoLockMinutes',
      'pinHash',
      'pinSalt',
      'pinIterations',
      'wrappedPrivateKey',
      'wrapIv',
      'wrapSalt',
    ];
    if (!hasOnlyAllowedKeys(req.body, allowed)) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }

    const b = req.body;
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };

    if (b.displayName !== undefined) {
      const name = sanitizeText(b.displayName, APP_LIMITS.maxNameLength);
      if (!name) return reply.code(400).send({ ok: false, code: 'invalid_display_name', error: 'Invalid displayName' });
      pushSet('display_name', name);
    }
    if (b.bio !== undefined) {
      const bio = sanitizeText(b.bio, APP_LIMITS.maxBioLength);
      if (bio === null) return reply.code(400).send({ ok: false, code: 'invalid_bio', error: 'Invalid bio' });
      pushSet('bio', bio);
    }
    if (b.avatarDataUrl !== undefined) {
      if (typeof b.avatarDataUrl !== 'string' || b.avatarDataUrl.length > APP_LIMITS.maxAvatarDataUrlLength) {
        return reply.code(400).send({ ok: false, code: 'invalid_avatar', error: 'Invalid avatarDataUrl' });
      }
      pushSet('avatar_data_url', b.avatarDataUrl);
    }
    if (b.avatarMediaId !== undefined) {
      if (b.avatarMediaId !== null && !isValidUuid(b.avatarMediaId)) {
        return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid avatarMediaId' });
      }
      pushSet('avatar_media_id', b.avatarMediaId);
    }
    if (b.isOnline !== undefined) {
      if (typeof b.isOnline !== 'boolean') {
        return reply.code(400).send({ ok: false, code: 'invalid_presence', error: 'Invalid isOnline' });
      }
      pushSet('is_online', b.isOnline);
      sets.push('last_active_at = NOW()');
    }
    if (b.privacySettings !== undefined) {
      if (!validatePrivacySettings(b.privacySettings)) {
        return reply.code(400).send({ ok: false, code: 'invalid_privacy', error: 'Invalid privacySettings' });
      }
      pushSet('privacy_settings', JSON.stringify(b.privacySettings));
    }
    if (b.triggerMode !== undefined) {
      if (b.triggerMode !== 'equals' && b.triggerMode !== 'double_equals') {
        return reply.code(400).send({ ok: false, code: 'invalid_trigger_mode', error: 'Invalid triggerMode' });
      }
      pushSet('trigger_mode', b.triggerMode);
    }
    if (b.autoLockMinutes !== undefined) {
      const m = Number(b.autoLockMinutes);
      if (!Number.isInteger(m) || m < 0 || m > 1440) {
        return reply.code(400).send({ ok: false, code: 'invalid_auto_lock', error: 'Invalid autoLockMinutes' });
      }
      pushSet('auto_lock_minutes', m);
    }

    // Security envelope must be updated together atomically.
    const envKeys = ['pinHash', 'pinSalt', 'pinIterations', 'wrappedPrivateKey', 'wrapIv', 'wrapSalt'];
    const providedEnvCount = envKeys.filter((k) => b[k] !== undefined).length;
    if (providedEnvCount > 0 && providedEnvCount !== envKeys.length) {
      return reply.code(400).send({
        ok: false,
        code: 'incomplete_security_envelope',
        error: 'All PIN and wrapped key fields must be provided together',
      });
    }
    if (providedEnvCount === envKeys.length) {
      const iters = Number(b.pinIterations);
      if (
        typeof b.pinHash !== 'string' || b.pinHash.length < 20 || b.pinHash.length > 128 ||
        typeof b.pinSalt !== 'string' || b.pinSalt.length < 12 || b.pinSalt.length > 64 ||
        !Number.isInteger(iters) || iters < APP_LIMITS.minPbkdf2Rounds || iters > APP_LIMITS.maxPbkdf2Rounds ||
        typeof b.wrappedPrivateKey !== 'string' || b.wrappedPrivateKey.length < 20 || b.wrappedPrivateKey.length > 4096 ||
        typeof b.wrapIv !== 'string' || b.wrapIv.length < 12 || b.wrapIv.length > 64 ||
        typeof b.wrapSalt !== 'string' || b.wrapSalt.length < 12 || b.wrapSalt.length > 64
      ) {
        return reply.code(400).send({ ok: false, code: 'invalid_security_envelope', error: 'Invalid security envelope' });
      }
      pushSet('pin_hash', b.pinHash);
      pushSet('pin_salt', b.pinSalt);
      pushSet('pin_iterations', iters);
      pushSet('wrapped_private_key', b.wrappedPrivateKey);
      pushSet('wrap_iv', b.wrapIv);
      pushSet('wrap_salt', b.wrapSalt);
    }

    values.push(req.auth!.accountId);
    const res = await deps.db.query(
      `UPDATE phones SET ${sets.join(', ')} WHERE phone_hash = $${values.length} RETURNING *`,
      values,
    );
    if (!res.rows[0]) {
      return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Account not found' });
    }
    const account = mapPhoneRow(res.rows[0]);
    deps.wsHub.emitToAccount(req.auth!.accountId, 'account.updated', {
      phoneHash: account.phoneHash,
      updatedAtMs: account.updatedAtMs,
    });
    return reply.send({ ok: true, account });
  });

  // Device sessions management
  app.get('/api/phones/me/sessions', { preHandler: deps.requireAuth }, async (req, reply) => {
    const res = await deps.db.query(
      `SELECT session_id, device_label, revoked, created_at, last_seen_at
       FROM phone_sessions
       WHERE phone_hash = $1
       ORDER BY last_seen_at DESC`,
      [req.auth!.accountId],
    );
    return reply.send({
      ok: true,
      sessions: res.rows.map((r) => ({
        id: r.session_id,
        deviceLabel: r.device_label,
        revoked: Boolean(r.revoked),
        createdAtMs: new Date(String(r.created_at)).getTime(),
        lastSeenAtMs: new Date(String(r.last_seen_at)).getTime(),
      })),
    });
  });

  app.put('/api/phones/me/sessions/:sessionId', { preHandler: deps.requireAuth, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    if (!isValidDeviceId(sessionId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_session_id', error: 'Invalid sessionId' });
    }
    if (sessionId !== req.auth!.deviceId) {
      return reply.code(403).send({ ok: false, code: 'device_mismatch', error: 'Cannot register another device session' });
    }
    if (req.body !== undefined && req.body !== null) {
      if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['deviceLabel'])) {
        return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
      }
    }
    const body = isPlainObject(req.body) ? req.body : {};
    const label = sanitizeDeviceLabel(body.deviceLabel);
    const res = await deps.db.query(
      `INSERT INTO phone_sessions (phone_hash, session_id, device_label, revoked, last_seen_at)
       VALUES ($1, $2, $3, FALSE, NOW())
       ON CONFLICT (phone_hash, session_id) DO UPDATE
         SET device_label = EXCLUDED.device_label,
             last_seen_at = NOW()
       WHERE phone_sessions.revoked = FALSE
       RETURNING session_id, device_label, revoked, created_at, last_seen_at`,
      [req.auth!.accountId, sessionId, label],
    );
    if (!res.rows[0]) {
      return reply.code(401).send({ ok: false, code: 'session_revoked', error: 'Session is revoked' });
    }
    return reply.send({ ok: true, session: res.rows[0] });
  });

  app.post('/api/phones/me/sessions/:sessionId/revoke', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    if (!isValidDeviceId(sessionId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_session_id', error: 'Invalid sessionId' });
    }
    await deps.db.query(
      `UPDATE phone_sessions SET revoked = TRUE, last_seen_at = NOW()
       WHERE phone_hash = $1 AND session_id = $2`,
      [req.auth!.accountId, sessionId],
    );
    return reply.send({ ok: true });
  });

  // E2EE Contacts cross-device sync (server stores only AES-GCM ciphertext + IV)
  app.get('/api/phones/me/contacts-meta', { preHandler: deps.requireAuth }, async (req, reply) => {
    const res = await deps.db.query(
      'SELECT ciphertext, iv, version, updated_at FROM phone_contacts_meta WHERE phone_hash = $1',
      [req.auth!.accountId],
    );
    if (!res.rows[0]) {
      return reply.send({ ok: true, meta: null });
    }
    return reply.send({
      ok: true,
      meta: {
        id: 'sync',
        phoneHash: req.auth!.accountId,
        ciphertext: res.rows[0].ciphertext,
        iv: res.rows[0].iv,
        version: Number(res.rows[0].version),
        updatedAtMs: new Date(String(res.rows[0].updated_at)).getTime(),
      },
    });
  });

  app.put('/api/phones/me/contacts-meta', { preHandler: deps.requireAuth, bodyLimit: 900 * 1024 }, async (req, reply) => {
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['ciphertext', 'iv', 'version'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { ciphertext, iv, version } = req.body;
    if (typeof ciphertext !== 'string' || ciphertext.length < 1 || ciphertext.length > APP_LIMITS.maxCiphertextLength) {
      return reply.code(400).send({ ok: false, code: 'invalid_ciphertext', error: 'Invalid ciphertext' });
    }
    if (typeof iv !== 'string' || iv.length < 12 || iv.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_iv', error: 'Invalid iv' });
    }
    if (version !== 1) {
      return reply.code(400).send({ ok: false, code: 'invalid_version', error: 'Unsupported version' });
    }

    const res = await deps.db.query(
      `INSERT INTO phone_contacts_meta (phone_hash, ciphertext, iv, version, updated_at)
       VALUES ($1, $2, $3, 1, NOW())
       ON CONFLICT (phone_hash) DO UPDATE
         SET ciphertext = EXCLUDED.ciphertext,
             iv = EXCLUDED.iv,
             version = 1,
             updated_at = NOW()
       RETURNING updated_at`,
      [req.auth!.accountId, ciphertext, iv],
    );
    return reply.send({
      ok: true,
      updatedAtMs: new Date(String(res.rows[0].updated_at)).getTime(),
    });
  });

  // Cross-device status seen map
  app.get('/api/phones/me/status-meta', { preHandler: deps.requireAuth }, async (req, reply) => {
    const res = await deps.db.query(
      'SELECT viewed_map, updated_at FROM phone_status_meta WHERE phone_hash = $1',
      [req.auth!.accountId],
    );
    if (!res.rows[0]) {
      return reply.send({ ok: true, viewedMap: {}, updatedAtMs: null });
    }
    return reply.send({
      ok: true,
      viewedMap: res.rows[0].viewed_map ?? {},
      updatedAtMs: new Date(String(res.rows[0].updated_at)).getTime(),
    });
  });

  app.put('/api/phones/me/status-meta', { preHandler: deps.requireAuth, bodyLimit: 64 * 1024 }, async (req, reply) => {
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['viewedMap'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    if (!isPlainObject(req.body.viewedMap)) {
      return reply.code(400).send({ ok: false, code: 'invalid_viewed_map', error: 'viewedMap must be an object' });
    }
    const entries = Object.entries(req.body.viewedMap);
    if (entries.length > APP_LIMITS.maxStatusViewsMapEntries) {
      return reply.code(400).send({ ok: false, code: 'too_many_entries', error: 'viewedMap exceeds 300 entries' });
    }
    const cleanMap: Record<string, number> = {};
    for (const [statusId, viewedAt] of entries) {
      if (!isValidDocId(statusId) || typeof viewedAt !== 'number' || !Number.isFinite(viewedAt) || viewedAt <= 0) {
        return reply.code(400).send({ ok: false, code: 'invalid_viewed_map_entry', error: 'Invalid status-meta entry' });
      }
      cleanMap[statusId] = Math.floor(viewedAt);
    }
    const res = await deps.db.query(
      `INSERT INTO phone_status_meta (phone_hash, viewed_map, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (phone_hash) DO UPDATE
         SET viewed_map = EXCLUDED.viewed_map,
             updated_at = NOW()
       RETURNING updated_at`,
      [req.auth!.accountId, JSON.stringify(cleanMap)],
    );
    return reply.send({
      ok: true,
      updatedAtMs: new Date(String(res.rows[0].updated_at)).getTime(),
    });
  });
}
