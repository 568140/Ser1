import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import {
  MediaStorageError,
  type LocalMediaStore,
  type MediaScope,
} from '../storage/localMediaStore.js';
import { canReadMediaObject, canUploadMediaToScope } from '../auth/authz.js';
import { APP_LIMITS, isValidConvId, isValidUuid, MEDIA_SCOPES } from '../auth/validation.js';

/**
 * Private media upload/download/delete endpoints.
 *
 * Security invariants:
 * - Files live outside any public web root; never served directly as static files.
 * - Upload/download strictly gated by Bearer JWT + PostgreSQL scope membership/privacy checks.
 * - Streams directly to/from disk (low memory footprint for 960 MB VPS).
 * - Client-side encrypted media (1:1 chats) stays encrypted as opaque binary `.bin` blobs.
 */
export function registerMediaRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    mediaStore: LocalMediaStore;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  app.post('/api/media', { preHandler: deps.requireAuth }, async (req, reply) => {
    const file = await req.file();
    if (!file) {
      return reply.code(400).send({ ok: false, code: 'missing_file', error: 'Multipart file part is required' });
    }

    const q = req.query as {
      scope?: string;
      scopeId?: string;
      isEncrypted?: string;
      iv?: string;
    };
    const scope = (q.scope ?? '').trim() as MediaScope;
    const scopeId = (q.scopeId ?? '').trim();
    const isEncrypted = q.isEncrypted !== 'false';
    const iv = q.iv ? q.iv.trim() : null;

    if (!MEDIA_SCOPES.has(scope)) {
      file.file.resume();
      return reply.code(400).send({ ok: false, code: 'invalid_scope', error: 'Invalid media scope' });
    }
    if (!isValidConvId(scopeId)) {
      file.file.resume();
      return reply.code(400).send({ ok: false, code: 'invalid_scope_id', error: 'Invalid scopeId' });
    }
    if (iv && (iv.length < 12 || iv.length > 64)) {
      file.file.resume();
      return reply.code(400).send({ ok: false, code: 'invalid_iv', error: 'Invalid iv' });
    }

    const allowed = await canUploadMediaToScope(deps.db, req.auth!.accountId, scope, scopeId);
    if (!allowed.allowed) {
      file.file.resume();
      return reply.code(allowed.statusCode).send({ ok: false, code: allowed.code, error: allowed.message });
    }

    let stored;
    try {
      stored = await deps.mediaStore.saveStream(scope, scopeId, file.file);
    } catch (err) {
      if (err instanceof MediaStorageError) {
        return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message });
      }
      return reply.code(500).send({ ok: false, code: 'media_store_error', error: 'Failed to store media' });
    }

    const expiresAt = scope === 'status' ? new Date(Date.now() + APP_LIMITS.statusTtlMs) : null;
    const safeMime = (file.mimetype || 'application/octet-stream').slice(0, 128);
    const safeOrigName = file.filename
      ? file.filename.replace(/[\u0000-\u001F\u007F/\\]/g, '_').slice(0, 255)
      : null;

    const ins = await deps.db.query(
      `INSERT INTO media_objects (
         owner_hash, scope, scope_id, storage_key, mime_type, size_bytes,
         sha256_hex, is_encrypted, iv, original_name, expires_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, scope, scope_id, mime_type, size_bytes, sha256_hex, is_encrypted, iv, created_at, expires_at`,
      [
        req.auth!.accountId,
        scope,
        scopeId,
        stored.storageKey,
        safeMime,
        stored.sizeBytes,
        stored.sha256Hex,
        isEncrypted,
        iv,
        safeOrigName,
        expiresAt,
      ],
    );

    const row = ins.rows[0];
    return reply.code(201).send({
      ok: true,
      media: {
        id: row.id,
        scope: row.scope,
        scopeId: row.scope_id,
        mimeType: row.mime_type,
        sizeBytes: Number(row.size_bytes),
        sha256Hex: row.sha256_hex,
        isEncrypted: Boolean(row.is_encrypted),
        iv: row.iv ?? null,
        createdAtMs: new Date(String(row.created_at)).getTime(),
        expiresAtMs: row.expires_at ? new Date(String(row.expires_at)).getTime() : null,
      },
    });
  });

  app.get('/api/media/:mediaId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { mediaId } = req.params as { mediaId: string };
    if (!isValidUuid(mediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid media ID' });
    }

    const res = await deps.db.query<{
      id: string;
      owner_hash: string;
      scope: MediaScope;
      scope_id: string;
      storage_key: string;
      mime_type: string;
      size_bytes: string;
      is_encrypted: boolean;
      iv: string | null;
      expires_at: Date | null;
    }>('SELECT * FROM media_objects WHERE id = $1', [mediaId]);

    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ ok: false, code: 'not_found', error: 'Media not found' });
    }

    const allowed = await canReadMediaObject(deps.db, req.auth!.accountId, row);
    if (!allowed) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not authorized to access this media' });
    }

    try {
      const stream = await deps.mediaStore.openReadStream(row.storage_key);
      reply.header('Content-Type', row.is_encrypted ? 'application/octet-stream' : row.mime_type);
      reply.header('Content-Length', String(row.size_bytes));
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'private, no-store');
      if (row.iv) reply.header('X-Media-Iv', row.iv);
      reply.header('X-Media-Encrypted', row.is_encrypted ? 'true' : 'false');
      return reply.send(stream);
    } catch (err) {
      if (err instanceof MediaStorageError) {
        return reply.code(err.statusCode).send({ ok: false, code: err.code, error: err.message });
      }
      return reply.code(500).send({ ok: false, code: 'media_read_error', error: 'Failed to read media' });
    }
  });

  app.delete('/api/media/:mediaId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { mediaId } = req.params as { mediaId: string };
    if (!isValidUuid(mediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid media ID' });
    }
    const res = await deps.db.query<{ owner_hash: string; storage_key: string }>(
      'SELECT owner_hash, storage_key FROM media_objects WHERE id = $1',
      [mediaId],
    );
    const row = res.rows[0];
    if (!row) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Media not found' });
    if (row.owner_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Only owner can delete media' });
    }

    await deps.mediaStore.delete(row.storage_key);
    await deps.db.query('DELETE FROM media_objects WHERE id = $1', [mediaId]);
    return reply.send({ ok: true });
  });
}
