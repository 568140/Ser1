import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import type { WsHub } from '../ws/hub.js';
import { getConversationAuthInfo } from '../auth/authz.js';
import {
  APP_LIMITS,
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidConvId,
  isValidDocId,
  isValidPhoneHash,
  isValidUuid,
  MESSAGE_TYPES,
  parseLimitParam,
  parseSinceParam,
  sanitizeText,
} from '../auth/validation.js';

function mapConvRow(row: Record<string, unknown>) {
  const isSelf = Boolean(row.is_self);
  const a = String(row.a_phone_hash).trim();
  const b = String(row.b_phone_hash).trim();
  return {
    id: row.id,
    members: isSelf ? [a] : Array.from(new Set([a, b])),
    isSelf,
    aPhoneHash: a,
    aName: row.a_name,
    aPublicKey: row.a_public_key,
    aFingerprint: row.a_fingerprint,
    bPhoneHash: b,
    bName: row.b_name,
    bPublicKey: row.b_public_key,
    bFingerprint: row.b_fingerprint,
    lastSenderHash: String(row.last_sender_hash).trim(),
    lastMessageAtMs: row.last_message_at ? new Date(String(row.last_message_at)).getTime() : null,
    aLastDeliveredAtMs: row.a_last_delivered_at ? new Date(String(row.a_last_delivered_at)).getTime() : null,
    bLastDeliveredAtMs: row.b_last_delivered_at ? new Date(String(row.b_last_delivered_at)).getTime() : null,
    aLastReadAtMs: row.a_last_read_at ? new Date(String(row.a_last_read_at)).getTime() : null,
    bLastReadAtMs: row.b_last_read_at ? new Date(String(row.b_last_read_at)).getTime() : null,
    aTypingAtMs: row.a_typing_at ? new Date(String(row.a_typing_at)).getTime() : null,
    bTypingAtMs: row.b_typing_at ? new Date(String(row.b_typing_at)).getTime() : null,
    aRecordingAtMs: row.a_recording_at ? new Date(String(row.a_recording_at)).getTime() : null,
    bRecordingAtMs: row.b_recording_at ? new Date(String(row.b_recording_at)).getTime() : null,
    pinnedMessageIds: Array.isArray(row.pinned_message_ids) ? row.pinned_message_ids : [],
    blockedBy: Array.isArray(row.blocked_by) ? row.blocked_by : [],
    createdAtMs: row.created_at ? new Date(String(row.created_at)).getTime() : null,
    updatedAtMs: row.updated_at ? new Date(String(row.updated_at)).getTime() : null,
  };
}

function mapMessageRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    convId: row.conv_id,
    senderHash: String(row.sender_hash).trim(),
    ciphertext: row.ciphertext,
    iv: row.iv,
    msgType: row.msg_type,
    mediaId: row.media_id ?? null,
    reactions: isPlainObject(row.reactions) ? row.reactions : {},
    editedAtMs: row.edited_at ? new Date(String(row.edited_at)).getTime() : null,
    deletedForEveryone: Boolean(row.deleted_for_everyone),
    deletedFor: Array.isArray(row.deleted_for) ? row.deleted_for : [],
    listenedBy: Array.isArray(row.listened_by) ? row.listened_by : [],
    seq: Number(row.seq),
    createdAtMs: new Date(String(row.created_at)).getTime(),
    updatedAtMs: new Date(String(row.updated_at)).getTime(),
  };
}

/**
 * E2EE 1:1 and self-notes conversations & messages.
 * Supports:
 *   - Client-supplied IDs for idempotent offline outbox retries (`ON CONFLICT DO NOTHING`)
 *   - Cursor sync (`since` timestamp / `afterSeq`) after disconnect
 *   - Server-side membership, block state, and 1-hour edit/delete-for-everyone windows
 */
export function registerConversationRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    wsHub: WsHub;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  app.get('/api/conversations', { preHandler: deps.requireAuth }, async (req, reply) => {
    const q = req.query as { since?: string; limit?: string };
    const since = parseSinceParam(q.since);
    const limit = parseLimitParam(q.limit, 100, 200);

    const res = since
      ? await deps.db.query(
          `SELECT c.*
           FROM conversations c
           INNER JOIN conversation_members cm ON cm.conv_id = c.id
           WHERE cm.phone_hash = $1 AND c.updated_at > $2
           ORDER BY c.last_message_at DESC
           LIMIT $3`,
          [req.auth!.accountId, since, limit],
        )
      : await deps.db.query(
          `SELECT c.*
           FROM conversations c
           INNER JOIN conversation_members cm ON cm.conv_id = c.id
           WHERE cm.phone_hash = $1
           ORDER BY c.last_message_at DESC
           LIMIT $2`,
          [req.auth!.accountId, limit],
        );

    return reply.send({
      ok: true,
      conversations: res.rows.map(mapConvRow),
      serverTimeMs: Date.now(),
    });
  });

  app.post('/api/conversations', { preHandler: deps.requireAuth, bodyLimit: 16 * 1024 }, async (req, reply) => {
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['id', 'peerPhoneHash', 'isSelf'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { id, peerPhoneHash } = req.body;
    if (!isValidConvId(id)) {
      return reply.code(400).send({ ok: false, code: 'invalid_conv_id', error: 'Invalid conversation id' });
    }
    const me = req.auth!.accountId;
    const isSelf = req.body.isSelf === true || !peerPhoneHash || peerPhoneHash === me;
    const targetPeer = isSelf ? me : peerPhoneHash;
    if (!isValidPhoneHash(targetPeer)) {
      return reply.code(400).send({ ok: false, code: 'invalid_peer_hash', error: 'Invalid peerPhoneHash' });
    }

    const existing = await getConversationAuthInfo(deps.db, id, me);
    if (existing.exists) {
      if (!existing.isMember) {
        return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Conversation ID already belongs to other members' });
      }
      const rowRes = await deps.db.query('SELECT * FROM conversations WHERE id = $1', [id]);
      return reply.send({ ok: true, conversation: mapConvRow(rowRes.rows[0]) });
    }

    // Load canonical public keys & display names from DB (server never trusts spoofed keys).
    const accountsRes = await deps.db.query<{
      phone_hash: string;
      display_name: string;
      public_key_spki: string;
      key_fingerprint: string;
    }>(
      'SELECT phone_hash, display_name, public_key_spki, key_fingerprint FROM phones WHERE phone_hash = ANY($1::char(64)[])',
      [isSelf ? [me] : [me, targetPeer]],
    );
    const byHash = new Map(accountsRes.rows.map((r) => [r.phone_hash.trim(), r]));
    const meRow = byHash.get(me);
    const peerRow = byHash.get(targetPeer);
    if (!meRow || !peerRow) {
      return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Participant account not found' });
    }

    const [aHash, bHash] = isSelf ? [me, me] : [me, targetPeer].sort();
    const aRow = byHash.get(aHash)!;
    const bRow = byHash.get(bHash)!;

    const conv = await deps.db.withTransaction(async (client) => {
      const ins = await client.query(
        `INSERT INTO conversations (
           id, is_self,
           a_phone_hash, a_name, a_public_key, a_fingerprint,
           b_phone_hash, b_name, b_public_key, b_fingerprint,
           last_sender_hash, last_message_at, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW(),NOW())
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [
          id,
          isSelf,
          aRow.phone_hash.trim(), aRow.display_name, aRow.public_key_spki, aRow.key_fingerprint,
          bRow.phone_hash.trim(), bRow.display_name, bRow.public_key_spki, bRow.key_fingerprint,
          me,
        ],
      );
      if (ins.rows[0]) {
        await client.query(
          `INSERT INTO conversation_members (conv_id, phone_hash, slot)
           VALUES ($1, $2, 'a') ON CONFLICT DO NOTHING`,
          [id, aRow.phone_hash.trim()],
        );
        if (!isSelf) {
          await client.query(
            `INSERT INTO conversation_members (conv_id, phone_hash, slot)
             VALUES ($1, $2, 'b') ON CONFLICT DO NOTHING`,
            [id, bRow.phone_hash.trim()],
          );
        }
        return ins.rows[0];
      }
      const existingRow = await client.query('SELECT * FROM conversations WHERE id = $1', [id]);
      return existingRow.rows[0];
    });

    const mapped = mapConvRow(conv);
    for (const member of mapped.members) {
      deps.wsHub.emitToAccount(member, 'conversation.created', { conversation: mapped });
    }
    return reply.code(201).send({ ok: true, conversation: mapped });
  });

  // Update read/delivered/typing/recording receipts, pins, or block state
  app.patch('/api/conversations/:convId', { preHandler: deps.requireAuth, bodyLimit: 8 * 1024 }, async (req, reply) => {
    const { convId } = req.params as { convId: string };
    if (!isValidConvId(convId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_conv_id', error: 'Invalid convId' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a conversation member' });

    if (
      !isPlainObject(req.body) ||
      !hasOnlyAllowedKeys(req.body, ['markDelivered', 'markRead', 'typing', 'recording', 'pinnedMessageIds', 'blocked'])
    ) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const slot = req.auth!.accountId === authInfo.info.aPhoneHash ? 'a' : 'b';
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };

    if (b.markDelivered !== undefined && typeof b.markDelivered !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'markDelivered must be boolean' });
    }
    if (b.markRead !== undefined && typeof b.markRead !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'markRead must be boolean' });
    }
    if (b.typing !== undefined && typeof b.typing !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'typing must be boolean' });
    }
    if (b.recording !== undefined && typeof b.recording !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'recording must be boolean' });
    }

    if (b.markDelivered === true) sets.push(`${slot}_last_delivered_at = NOW()`);
    if (b.markRead === true) sets.push(`${slot}_last_read_at = NOW()`);
    if (b.typing === true) sets.push(`${slot}_typing_at = NOW()`);
    if (b.typing === false) sets.push(`${slot}_typing_at = NULL`);
    if (b.recording === true) sets.push(`${slot}_recording_at = NOW()`);
    if (b.recording === false) sets.push(`${slot}_recording_at = NULL`);

    if (b.pinnedMessageIds !== undefined) {
      if (
        !Array.isArray(b.pinnedMessageIds) ||
        b.pinnedMessageIds.length > APP_LIMITS.maxPinnedMessages ||
        !b.pinnedMessageIds.every(isValidDocId)
      ) {
        return reply.code(400).send({ ok: false, code: 'invalid_pins', error: 'Invalid pinnedMessageIds' });
      }
      pushSet('pinned_message_ids', JSON.stringify(Array.from(new Set(b.pinnedMessageIds))));
    }

    if (b.blocked !== undefined) {
      if (typeof b.blocked !== 'boolean') {
        return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'blocked must be boolean' });
      }
      if (authInfo.info.isSelf) {
        return reply.code(400).send({ ok: false, code: 'self_block_forbidden', error: 'Cannot block self conversation' });
      }
      const current = new Set(authInfo.info.blockedBy);
      if (b.blocked) current.add(req.auth!.accountId);
      else current.delete(req.auth!.accountId);
      pushSet('blocked_by', JSON.stringify(Array.from(current).slice(0, 2)));
    }

    values.push(convId);
    const res = await deps.db.query(
      `UPDATE conversations SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    const conversation = mapConvRow(res.rows[0]);
    deps.wsHub.broadcastToRoom(`conv:${convId}`, 'conversation.updated', { conversation });
    return reply.send({ ok: true, conversation });
  });

  // List messages with cursor sync (`since` or `afterSeq`)
  app.get('/api/conversations/:convId/messages', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { convId } = req.params as { convId: string };
    if (!isValidConvId(convId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_conv_id', error: 'Invalid convId' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a conversation member' });

    const q = req.query as { since?: string; afterSeq?: string; limit?: string };
    const limit = parseLimitParam(q.limit, 100, 300);
    const since = parseSinceParam(q.since);
    const afterSeqRaw = Number(q.afterSeq);
    const afterSeq = Number.isInteger(afterSeqRaw) && afterSeqRaw >= 0 ? afterSeqRaw : null;

    let res;
    if (afterSeq !== null) {
      res = await deps.db.query(
        `SELECT * FROM messages
         WHERE conv_id = $1 AND seq > $2
         ORDER BY seq ASC
         LIMIT $3`,
        [convId, afterSeq, limit],
      );
    } else if (since) {
      res = await deps.db.query(
        `SELECT * FROM messages
         WHERE conv_id = $1 AND updated_at > $2
         ORDER BY updated_at ASC, seq ASC
         LIMIT $3`,
        [convId, since, limit],
      );
    } else {
      res = await deps.db.query(
        `SELECT * FROM messages
         WHERE conv_id = $1
         ORDER BY created_at DESC, seq DESC
         LIMIT $2`,
        [convId, limit],
      );
      res.rows.reverse();
    }

    const messages = res.rows.map(mapMessageRow);
    const nextCursorSeq = messages.length > 0 ? Math.max(...messages.map((m) => m.seq)) : afterSeq ?? 0;
    return reply.send({ ok: true, messages, nextCursorSeq, serverTimeMs: Date.now() });
  });

  // Idempotent encrypted message creation (client generates `id` for Offline Outbox)
  app.post('/api/conversations/:convId/messages', { preHandler: deps.requireAuth, bodyLimit: 900 * 1024 }, async (req, reply) => {
    const { convId } = req.params as { convId: string };
    if (!isValidConvId(convId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_conv_id', error: 'Invalid convId' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a conversation member' });
    if (authInfo.info.blockedBy.length > 0 && !authInfo.info.isSelf) {
      return reply.code(403).send({ ok: false, code: 'conversation_blocked', error: 'Conversation is blocked' });
    }

    if (!isPlainObject(req.body)) {
      return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON object required' });
    }
    if (!hasOnlyAllowedKeys(req.body, ['id', 'ciphertext', 'iv', 'msgType', 'mediaId'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { id, ciphertext, iv, msgType, mediaId } = req.body;
    if (!isValidDocId(id)) {
      return reply.code(400).send({ ok: false, code: 'invalid_message_id', error: 'Invalid message id' });
    }
    if (typeof ciphertext !== 'string' || ciphertext.length < 1 || ciphertext.length > APP_LIMITS.maxCiphertextLength) {
      return reply.code(400).send({ ok: false, code: 'invalid_ciphertext', error: 'Invalid ciphertext' });
    }
    if (typeof iv !== 'string' || iv.length < 12 || iv.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_iv', error: 'Invalid iv' });
    }
    if (typeof msgType !== 'string' || !MESSAGE_TYPES.has(msgType)) {
      return reply.code(400).send({ ok: false, code: 'invalid_msg_type', error: 'Invalid msgType' });
    }
    if (mediaId !== undefined && mediaId !== null && !isValidUuid(mediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid mediaId' });
    }

    const result = await deps.db.withTransaction(async (client) => {
      const ins = await client.query(
        `INSERT INTO messages (id, conv_id, sender_hash, ciphertext, iv, msg_type, media_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (conv_id, id) DO NOTHING
         RETURNING *`,
        [id, convId, req.auth!.accountId, ciphertext, iv, msgType, mediaId ?? null],
      );

      if (ins.rows[0]) {
        await client.query(
          `UPDATE conversations
           SET last_sender_hash = $2,
               last_message_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [convId, req.auth!.accountId],
        );
        return { duplicate: false, row: ins.rows[0] };
      }

      const existing = await client.query(
        'SELECT * FROM messages WHERE conv_id = $1 AND id = $2',
        [convId, id],
      );
      return { duplicate: true, row: existing.rows[0] };
    });

    const message = mapMessageRow(result.row);
    if (!result.duplicate) {
      deps.wsHub.broadcastToRoom(`conv:${convId}`, 'message.created', { message });
      for (const member of authInfo.info.members) {
        if (member !== req.auth!.accountId) {
          deps.wsHub.emitToAccount(member, 'conversation.activity', { convId, lastMessageAtMs: message.createdAtMs });
        }
      }
    }
    return reply.code(result.duplicate ? 200 : 201).send({
      ok: true,
      duplicate: result.duplicate,
      message,
    });
  });

  // Update message (edit within 1h, delete-for-everyone within 1h, delete-for-me, listenedBy, reactions)
  app.patch('/api/conversations/:convId/messages/:messageId', { preHandler: deps.requireAuth, bodyLimit: 900 * 1024 }, async (req, reply) => {
    const { convId, messageId } = req.params as { convId: string; messageId: string };
    if (!isValidConvId(convId) || !isValidDocId(messageId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid conversation or message id' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a conversation member' });

    const existingRes = await deps.db.query(
      'SELECT * FROM messages WHERE conv_id = $1 AND id = $2',
      [convId, messageId],
    );
    const existing = existingRes.rows[0];
    if (!existing) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Message not found' });

    if (
      !isPlainObject(req.body) ||
      !hasOnlyAllowedKeys(req.body, ['ciphertext', 'iv', 'deleteForEveryone', 'deleteForMe', 'markListened', 'reaction'])
    ) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const isSender = String(existing.sender_hash).trim() === req.auth!.accountId;
    const ageMs = Date.now() - new Date(String(existing.created_at)).getTime();
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };

    if (b.ciphertext !== undefined || b.iv !== undefined) {
      if (!isSender) return reply.code(403).send({ ok: false, code: 'not_sender', error: 'Only sender can edit message' });
      if (ageMs > APP_LIMITS.editWindowMs) return reply.code(403).send({ ok: false, code: 'edit_window_expired', error: 'Edit window expired (1 hour)' });
      if (
        typeof b.ciphertext !== 'string' || b.ciphertext.length < 1 || b.ciphertext.length > APP_LIMITS.maxCiphertextLength ||
        typeof b.iv !== 'string' || b.iv.length < 12 || b.iv.length > 64
      ) {
        return reply.code(400).send({ ok: false, code: 'invalid_cipher_payload', error: 'Invalid ciphertext or iv' });
      }
      pushSet('ciphertext', b.ciphertext);
      pushSet('iv', b.iv);
      sets.push('edited_at = NOW()');
    }

    if (b.deleteForEveryone === true) {
      if (!isSender) return reply.code(403).send({ ok: false, code: 'not_sender', error: 'Only sender can delete for everyone' });
      if (ageMs > APP_LIMITS.deleteForEveryoneWindowMs) {
        return reply.code(403).send({ ok: false, code: 'delete_window_expired', error: 'Delete-for-everyone window expired (1 hour)' });
      }
      pushSet('deleted_for_everyone', true);
    }

    if (b.deleteForMe === true) {
      const current = new Set<string>(Array.isArray(existing.deleted_for) ? existing.deleted_for : []);
      current.add(req.auth!.accountId);
      pushSet('deleted_for', JSON.stringify(Array.from(current).slice(0, 2)));
    }

    if (b.markListened === true) {
      const current = new Set<string>(Array.isArray(existing.listened_by) ? existing.listened_by : []);
      current.add(req.auth!.accountId);
      pushSet('listened_by', JSON.stringify(Array.from(current).slice(0, 2)));
    }

    if (b.reaction !== undefined) {
      const reactions = isPlainObject(existing.reactions) ? { ...existing.reactions } : {};
      if (b.reaction === null || b.reaction === '') {
        delete reactions[req.auth!.accountId];
      } else {
        const cleaned = sanitizeText(b.reaction, 256);
        if (!cleaned) return reply.code(400).send({ ok: false, code: 'invalid_reaction', error: 'Invalid reaction' });
        reactions[req.auth!.accountId] = cleaned;
      }
      pushSet('reactions', JSON.stringify(reactions));
    }

    values.push(convId, messageId);
    const updatedRes = await deps.db.query(
      `UPDATE messages SET ${sets.join(', ')}
       WHERE conv_id = $${values.length - 1} AND id = $${values.length}
       RETURNING *`,
      values,
    );
    const message = mapMessageRow(updatedRes.rows[0]);
    deps.wsHub.broadcastToRoom(`conv:${convId}`, 'message.updated', { message });
    return reply.send({ ok: true, message });
  });
}
