import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import type { WsHub } from '../ws/hub.js';
import { canViewStatusRow } from '../auth/authz.js';
import {
  APP_LIMITS,
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidDocId,
  isValidPhoneHash,
  isValidUuid,
  parseSinceParam,
  sanitizeText,
  STATUS_KINDS,
  STATUS_PRIVACY_MODES,
} from '../auth/validation.js';

function mapStatusRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    authorHash: String(row.author_hash).trim(),
    authorName: row.author_name,
    authorAvatar: row.author_avatar ?? '',
    kind: row.kind,
    text: row.text ?? null,
    bgColor: row.bg_color ?? null,
    mediaId: row.media_id ?? null,
    imageDataUrl: row.image_data_url ?? null,
    videoDataUrl: row.video_data_url ?? null,
    videoMime: row.video_mime ?? null,
    videoDurationSec: row.video_duration_sec !== null && row.video_duration_sec !== undefined ? Number(row.video_duration_sec) : null,
    caption: row.caption ?? null,
    privacyMode: row.privacy_mode,
    allowedHashes: Array.isArray(row.allowed_hashes) ? row.allowed_hashes : [],
    excludedHashes: Array.isArray(row.excluded_hashes) ? row.excluded_hashes : [],
    createdAtMs: new Date(String(row.created_at)).getTime(),
    expiresAtMs: new Date(String(row.expires_at)).getTime(),
  };
}

/**
 * 24-hour status updates with server-authoritative expiry and audience privacy filtering.
 */
export function registerStatusRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    wsHub: WsHub;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  app.get('/api/statuses', { preHandler: deps.requireAuth }, async (req, reply) => {
    const since = parseSinceParam((req.query as { since?: string }).since);
    const res = since
      ? await deps.db.query(
          `SELECT * FROM statuses
           WHERE expires_at > NOW() AND created_at > $1
           ORDER BY created_at DESC LIMIT 200`,
          [since],
        )
      : await deps.db.query(
          `SELECT * FROM statuses
           WHERE expires_at > NOW()
           ORDER BY created_at DESC LIMIT 200`,
        );

    const visible = res.rows
      .filter((row) =>
        canViewStatusRow(
          {
            author_hash: String(row.author_hash),
            privacy_mode: String(row.privacy_mode),
            allowed_hashes: Array.isArray(row.allowed_hashes) ? row.allowed_hashes : [],
            excluded_hashes: Array.isArray(row.excluded_hashes) ? row.excluded_hashes : [],
            expires_at: row.expires_at as Date,
          },
          req.auth!.accountId,
        ),
      )
      .map(mapStatusRow);

    return reply.send({ ok: true, statuses: visible, serverTimeMs: Date.now() });
  });

  app.post('/api/statuses', { preHandler: deps.requireAuth, bodyLimit: 900 * 1024 }, async (req, reply) => {
    if (
      !isPlainObject(req.body) ||
      !hasOnlyAllowedKeys(req.body, [
        'id',
        'kind',
        'text',
        'bgColor',
        'mediaId',
        'imageDataUrl',
        'videoDataUrl',
        'videoMime',
        'videoDurationSec',
        'caption',
        'privacyMode',
        'allowedHashes',
        'excludedHashes',
      ])
    ) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    if (b.id !== undefined && !isValidDocId(b.id)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid status id' });
    }
    const id = typeof b.id === 'string' ? b.id : `st_${crypto.randomBytes(12).toString('hex')}`;
    if (typeof b.kind !== 'string' || !STATUS_KINDS.has(b.kind)) {
      return reply.code(400).send({ ok: false, code: 'invalid_kind', error: 'Invalid status kind' });
    }
    if (b.privacyMode !== undefined && (typeof b.privacyMode !== 'string' || !STATUS_PRIVACY_MODES.has(b.privacyMode))) {
      return reply.code(400).send({ ok: false, code: 'invalid_privacy_mode', error: 'Invalid privacyMode' });
    }
    const privacyMode = typeof b.privacyMode === 'string' ? b.privacyMode : 'contacts';

    if (b.allowedHashes !== undefined) {
      if (!Array.isArray(b.allowedHashes) || b.allowedHashes.length > APP_LIMITS.maxStatusPrivacyHashes || !b.allowedHashes.every(isValidPhoneHash)) {
        return reply.code(400).send({ ok: false, code: 'invalid_allowed_hashes', error: 'Invalid allowedHashes' });
      }
    }
    if (b.excludedHashes !== undefined) {
      if (!Array.isArray(b.excludedHashes) || b.excludedHashes.length > APP_LIMITS.maxStatusPrivacyHashes || !b.excludedHashes.every(isValidPhoneHash)) {
        return reply.code(400).send({ ok: false, code: 'invalid_excluded_hashes', error: 'Invalid excludedHashes' });
      }
    }
    const allowedHashes = Array.isArray(b.allowedHashes) ? Array.from(new Set(b.allowedHashes)) : [];
    const excludedHashes = Array.isArray(b.excludedHashes) ? Array.from(new Set(b.excludedHashes)) : [];

    if (b.mediaId !== undefined && b.mediaId !== null && !isValidUuid(b.mediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid mediaId' });
    }
    if (b.text !== undefined && b.text !== null && (typeof b.text !== 'string' || b.text.length > 400)) {
      return reply.code(400).send({ ok: false, code: 'invalid_text', error: 'text must be a string up to 400 chars' });
    }
    if (b.bgColor !== undefined && b.bgColor !== null && (typeof b.bgColor !== 'string' || b.bgColor.length > 24)) {
      return reply.code(400).send({ ok: false, code: 'invalid_bg_color', error: 'bgColor must be a string up to 24 chars' });
    }
    if (b.imageDataUrl !== undefined && b.imageDataUrl !== null && (typeof b.imageDataUrl !== 'string' || b.imageDataUrl.length > 420_000)) {
      return reply.code(400).send({ ok: false, code: 'invalid_image_data_url', error: 'imageDataUrl exceeds 420000 chars' });
    }
    if (b.videoDataUrl !== undefined && b.videoDataUrl !== null && (typeof b.videoDataUrl !== 'string' || b.videoDataUrl.length > 620_000)) {
      return reply.code(400).send({ ok: false, code: 'invalid_video_data_url', error: 'videoDataUrl exceeds 620000 chars' });
    }
    if (b.videoMime !== undefined && b.videoMime !== null && (typeof b.videoMime !== 'string' || b.videoMime.length > 48)) {
      return reply.code(400).send({ ok: false, code: 'invalid_video_mime', error: 'videoMime must be a string up to 48 chars' });
    }
    if (b.videoDurationSec !== undefined && b.videoDurationSec !== null) {
      if (typeof b.videoDurationSec !== 'number' || !Number.isInteger(b.videoDurationSec) || b.videoDurationSec < 0 || b.videoDurationSec > 60) {
        return reply.code(400).send({ ok: false, code: 'invalid_video_duration', error: 'videoDurationSec must be an integer 0..60' });
      }
    }
    if (b.caption !== undefined && b.caption !== null && (typeof b.caption !== 'string' || b.caption.length > 200)) {
      return reply.code(400).send({ ok: false, code: 'invalid_caption', error: 'caption must be a string up to 200 chars' });
    }

    const authorRes = await deps.db.query<{ display_name: string; avatar_data_url: string | null }>(
      'SELECT display_name, avatar_data_url FROM phones WHERE phone_hash = $1',
      [req.auth!.accountId],
    );
    const author = authorRes.rows[0];
    if (!author) return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Author not found' });

    const ins = await deps.db.query(
      `INSERT INTO statuses (
         id, author_hash, author_name, author_avatar, kind, text, bg_color,
         media_id, image_data_url, video_data_url, video_mime, video_duration_sec,
         caption, privacy_mode, allowed_hashes, excluded_hashes, created_at, expires_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,
         $8,$9,$10,$11,$12,
         $13,$14,$15::jsonb,$16::jsonb,NOW(),NOW() + INTERVAL '24 hours'
       )
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [
        id,
        req.auth!.accountId,
        author.display_name,
        author.avatar_data_url ?? null,
        b.kind,
        typeof b.text === 'string' ? b.text : null,
        typeof b.bgColor === 'string' ? b.bgColor : null,
        b.mediaId ?? null,
        typeof b.imageDataUrl === 'string' ? b.imageDataUrl : null,
        typeof b.videoDataUrl === 'string' ? b.videoDataUrl : null,
        typeof b.videoMime === 'string' ? b.videoMime : null,
        typeof b.videoDurationSec === 'number' ? b.videoDurationSec : null,
        typeof b.caption === 'string' ? b.caption : null,
        privacyMode,
        JSON.stringify(allowedHashes),
        JSON.stringify(excludedHashes),
      ],
    );

    const row = ins.rows[0] ?? (await deps.db.query('SELECT * FROM statuses WHERE id = $1', [id])).rows[0];
    if (String(row.author_hash).trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Status ID belongs to another user' });
    }
    const status = mapStatusRow(row);
    if (ins.rows[0]) {
      deps.wsHub.broadcastToRoom('status:feed', 'status.created', {
        id: status.id,
        authorHash: status.authorHash,
        createdAtMs: status.createdAtMs,
        expiresAtMs: status.expiresAtMs,
      });
    }
    return reply.code(ins.rows[0] ? 201 : 200).send({ ok: true, duplicate: !ins.rows[0], status });
  });

  app.delete('/api/statuses/:statusId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { statusId } = req.params as { statusId: string };
    if (!isValidDocId(statusId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid statusId' });
    const res = await deps.db.query<{ author_hash: string }>('SELECT author_hash FROM statuses WHERE id = $1', [statusId]);
    if (!res.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Status not found' });
    if (res.rows[0].author_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Only author can delete status' });
    }
    await deps.db.query('DELETE FROM statuses WHERE id = $1', [statusId]);
    deps.wsHub.broadcastToRoom('status:feed', 'status.deleted', { id: statusId });
    return reply.send({ ok: true });
  });

  // Idempotent view receipt
  app.put('/api/statuses/:statusId/views/me', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { statusId } = req.params as { statusId: string };
    if (!isValidDocId(statusId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid statusId' });
    const stRes = await deps.db.query('SELECT author_hash, privacy_mode, allowed_hashes, excluded_hashes, expires_at FROM statuses WHERE id = $1', [statusId]);
    const st = stRes.rows[0];
    if (!st) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Status not found' });
    if (!canViewStatusRow(st as never, req.auth!.accountId)) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not allowed to view status' });
    }
    const viewer = await deps.db.query<{ display_name: string; avatar_data_url: string | null }>(
      'SELECT display_name, avatar_data_url FROM phones WHERE phone_hash = $1',
      [req.auth!.accountId],
    );
    await deps.db.query(
      `INSERT INTO status_views (status_id, viewer_hash, viewer_name, viewer_avatar, viewed_at)
       VALUES ($1,$2,$3,$4,NOW())
       ON CONFLICT (status_id, viewer_hash) DO NOTHING`,
      [statusId, req.auth!.accountId, viewer.rows[0]?.display_name ?? 'User', viewer.rows[0]?.avatar_data_url ?? null],
    );
    return reply.send({ ok: true });
  });

  // Owner-only view receipts list
  app.get('/api/statuses/:statusId/views', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { statusId } = req.params as { statusId: string };
    if (!isValidDocId(statusId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid statusId' });
    const stRes = await deps.db.query<{ author_hash: string }>('SELECT author_hash FROM statuses WHERE id = $1', [statusId]);
    if (!stRes.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Status not found' });
    if (stRes.rows[0].author_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Only author can view receipts' });
    }
    const views = await deps.db.query(
      'SELECT viewer_hash, viewer_name, viewer_avatar, viewed_at FROM status_views WHERE status_id = $1 ORDER BY viewed_at DESC',
      [statusId],
    );
    return reply.send({ ok: true, views: views.rows });
  });

  // Idempotent reaction
  app.put('/api/statuses/:statusId/reactions/me', { preHandler: deps.requireAuth, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const { statusId } = req.params as { statusId: string };
    if (!isValidDocId(statusId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid statusId' });
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['emoji'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const emoji = sanitizeText(req.body.emoji, 16);
    if (!emoji) return reply.code(400).send({ ok: false, code: 'invalid_emoji', error: 'Invalid emoji' });

    const stRes = await deps.db.query('SELECT author_hash, privacy_mode, allowed_hashes, excluded_hashes, expires_at FROM statuses WHERE id = $1', [statusId]);
    const st = stRes.rows[0];
    if (!st) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Status not found' });
    if (!canViewStatusRow(st as never, req.auth!.accountId)) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not allowed to react to status' });
    }
    await deps.db.query(
      `INSERT INTO status_reactions (status_id, reactor_hash, emoji, created_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (status_id, reactor_hash) DO UPDATE SET emoji = EXCLUDED.emoji`,
      [statusId, req.auth!.accountId, emoji],
    );
    return reply.send({ ok: true });
  });
}
