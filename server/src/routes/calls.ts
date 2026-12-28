import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import type { WsHub } from '../ws/hub.js';
import { getConversationAuthInfo } from '../auth/authz.js';
import {
  CALL_STATUSES,
  CALL_TYPES,
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidConvId,
  isValidDocId,
  parseSinceParam,
} from '../auth/validation.js';

const TERMINAL_CALL_STATUSES = new Set(['rejected', 'ended', 'missed']);

function mapCallRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    convId: row.conv_id,
    callerHash: String(row.caller_hash).trim(),
    calleeHash: String(row.callee_hash).trim(),
    callType: row.call_type,
    status: row.status,
    offerCiphertext: row.offer_ciphertext,
    offerIv: row.offer_iv,
    answerCiphertext: row.answer_ciphertext ?? null,
    answerIv: row.answer_iv ?? null,
    endedByHash: row.ended_by_hash ? String(row.ended_by_hash).trim() : null,
    durationSec: row.duration_sec !== null && row.duration_sec !== undefined ? Number(row.duration_sec) : null,
    createdAtMs: new Date(String(row.created_at)).getTime(),
    updatedAtMs: new Date(String(row.updated_at)).getTime(),
  };
}

/**
 * E2EE WebRTC signaling endpoints.
 * SDP offer/answer and ICE candidates remain AES-GCM encrypted by the client.
 */
export function registerCallRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    wsHub: WsHub;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  app.get('/api/conversations/:convId/calls', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { convId } = req.params as { convId: string };
    if (!isValidConvId(convId)) return reply.code(400).send({ ok: false, code: 'invalid_conv_id', error: 'Invalid convId' });
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a member' });

    const since = parseSinceParam((req.query as { since?: string }).since);
    const res = since
      ? await deps.db.query(
          'SELECT * FROM calls WHERE conv_id = $1 AND updated_at > $2 ORDER BY created_at DESC LIMIT 50',
          [convId, since],
        )
      : await deps.db.query(
          'SELECT * FROM calls WHERE conv_id = $1 ORDER BY created_at DESC LIMIT 50',
          [convId],
        );

    return reply.send({ ok: true, calls: res.rows.map(mapCallRow) });
  });

  app.post('/api/conversations/:convId/calls', { preHandler: deps.requireAuth, bodyLimit: 96 * 1024 }, async (req, reply) => {
    const { convId } = req.params as { convId: string };
    if (!isValidConvId(convId)) return reply.code(400).send({ ok: false, code: 'invalid_conv_id', error: 'Invalid convId' });
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a member' });
    if (authInfo.info.isSelf) return reply.code(400).send({ ok: false, code: 'self_call_forbidden', error: 'Cannot call self' });
    if (authInfo.info.blockedBy.length > 0) {
      return reply.code(403).send({ ok: false, code: 'conversation_blocked', error: 'Conversation is blocked' });
    }

    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['id', 'callType', 'offerCiphertext', 'offerIv'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { id, callType, offerCiphertext, offerIv } = req.body;
    if (!isValidDocId(id)) return reply.code(400).send({ ok: false, code: 'invalid_call_id', error: 'Invalid call id' });
    if (typeof callType !== 'string' || !CALL_TYPES.has(callType)) {
      return reply.code(400).send({ ok: false, code: 'invalid_call_type', error: 'Invalid callType' });
    }
    if (typeof offerCiphertext !== 'string' || offerCiphertext.length < 1 || offerCiphertext.length > 64_000) {
      return reply.code(400).send({ ok: false, code: 'invalid_offer', error: 'Invalid offerCiphertext' });
    }
    if (typeof offerIv !== 'string' || offerIv.length < 12 || offerIv.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_offer_iv', error: 'Invalid offerIv' });
    }

    const caller = req.auth!.accountId;
    const callee = authInfo.info.members.find((m) => m !== caller)!;

    const ins = await deps.db.query(
      `INSERT INTO calls (
         id, conv_id, caller_hash, callee_hash, call_type, status, offer_ciphertext, offer_iv
       ) VALUES ($1,$2,$3,$4,$5,'ringing',$6,$7)
       ON CONFLICT (conv_id, id) DO NOTHING
       RETURNING *`,
      [id, convId, caller, callee, callType, offerCiphertext, offerIv],
    );

    const row = ins.rows[0] ?? (await deps.db.query('SELECT * FROM calls WHERE conv_id = $1 AND id = $2', [convId, id])).rows[0];
    const call = mapCallRow(row);
    if (ins.rows[0]) {
      deps.wsHub.emitToAccount(callee, 'call.incoming', { call });
      deps.wsHub.broadcastToRoom(`conv:${convId}`, 'call.updated', { call });
    }
    return reply.code(ins.rows[0] ? 201 : 200).send({ ok: true, duplicate: !ins.rows[0], call });
  });

  app.patch('/api/conversations/:convId/calls/:callId', { preHandler: deps.requireAuth, bodyLimit: 96 * 1024 }, async (req, reply) => {
    const { convId, callId } = req.params as { convId: string; callId: string };
    if (!isValidConvId(convId) || !isValidDocId(callId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid id' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not authorized' });
    const curRes = await deps.db.query('SELECT * FROM calls WHERE conv_id = $1 AND id = $2', [convId, callId]);
    const current = curRes.rows[0];
    if (!current) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Call not found' });

    if (
      !isPlainObject(req.body) ||
      !hasOnlyAllowedKeys(req.body, ['status', 'answerCiphertext', 'answerIv', 'durationSec'])
    ) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const currentStatus = String(current.status);
    if (TERMINAL_CALL_STATUSES.has(currentStatus)) {
      return reply.code(409).send({ ok: false, code: 'call_already_ended', error: 'Call is already in terminal state' });
    }

    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };

    if (b.status !== undefined) {
      if (typeof b.status !== 'string' || !CALL_STATUSES.has(b.status)) {
        return reply.code(400).send({ ok: false, code: 'invalid_status', error: 'Invalid call status' });
      }
      if (b.status === 'accepted' && String(current.callee_hash).trim() !== req.auth!.accountId) {
        return reply.code(403).send({ ok: false, code: 'callee_only', error: 'Only callee can accept call' });
      }
      pushSet('status', b.status);
      if (TERMINAL_CALL_STATUSES.has(b.status)) {
        pushSet('ended_by_hash', req.auth!.accountId);
      }
    }

    if (b.answerCiphertext !== undefined || b.answerIv !== undefined) {
      if (String(current.callee_hash).trim() !== req.auth!.accountId) {
        return reply.code(403).send({ ok: false, code: 'callee_only', error: 'Only callee can supply answer' });
      }
      if (
        typeof b.answerCiphertext !== 'string' || b.answerCiphertext.length < 1 || b.answerCiphertext.length > 64_000 ||
        typeof b.answerIv !== 'string' || b.answerIv.length < 12 || b.answerIv.length > 64
      ) {
        return reply.code(400).send({ ok: false, code: 'invalid_answer', error: 'Invalid answer payload' });
      }
      pushSet('answer_ciphertext', b.answerCiphertext);
      pushSet('answer_iv', b.answerIv);
    }

    if (b.durationSec !== undefined) {
      const dur = Number(b.durationSec);
      if (!Number.isInteger(dur) || dur < 0 || dur > 86_400) {
        return reply.code(400).send({ ok: false, code: 'invalid_duration', error: 'Invalid durationSec' });
      }
      pushSet('duration_sec', dur);
    }

    values.push(convId, callId);
    const updatedRes = await deps.db.query(
      `UPDATE calls SET ${sets.join(', ')} WHERE conv_id = $${values.length - 1} AND id = $${values.length} RETURNING *`,
      values,
    );
    const call = mapCallRow(updatedRes.rows[0]);
    deps.wsHub.broadcastToRoom(`conv:${convId}`, 'call.updated', { call });
    return reply.send({ ok: true, call });
  });

  app.get('/api/conversations/:convId/calls/:callId/candidates', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { convId, callId } = req.params as { convId: string; callId: string };
    if (!isValidConvId(convId) || !isValidDocId(callId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid id' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not authorized' });
    const since = parseSinceParam((req.query as { since?: string }).since);
    const res = since
      ? await deps.db.query(
          `SELECT * FROM call_candidates WHERE conv_id = $1 AND call_id = $2 AND created_at > $3 ORDER BY created_at ASC`,
          [convId, callId, since],
        )
      : await deps.db.query(
          `SELECT * FROM call_candidates WHERE conv_id = $1 AND call_id = $2 ORDER BY created_at ASC`,
          [convId, callId],
        );

    return reply.send({
      ok: true,
      candidates: res.rows.map((r) => ({
        id: r.id,
        senderHash: String(r.sender_hash).trim(),
        role: r.role,
        ciphertext: r.ciphertext,
        iv: r.iv,
        createdAtMs: new Date(String(r.created_at)).getTime(),
      })),
    });
  });

  app.post('/api/conversations/:convId/calls/:callId/candidates', { preHandler: deps.requireAuth, bodyLimit: 16 * 1024 }, async (req, reply) => {
    const { convId, callId } = req.params as { convId: string; callId: string };
    if (!isValidConvId(convId) || !isValidDocId(callId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid id' });
    }
    const authInfo = await getConversationAuthInfo(deps.db, convId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Conversation not found' });
    if (!authInfo.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not authorized' });
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['id', 'role', 'ciphertext', 'iv'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const { id, role, ciphertext, iv } = req.body;
    if (!isValidDocId(id)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid candidate id' });
    if (role !== 'caller' && role !== 'callee') return reply.code(400).send({ ok: false, code: 'invalid_role', error: 'Invalid role' });
    if (typeof ciphertext !== 'string' || ciphertext.length < 1 || ciphertext.length > 8000) {
      return reply.code(400).send({ ok: false, code: 'invalid_ciphertext', error: 'Invalid ciphertext' });
    }
    if (typeof iv !== 'string' || iv.length < 12 || iv.length > 64) {
      return reply.code(400).send({ ok: false, code: 'invalid_iv', error: 'Invalid iv' });
    }

    const parentRes = await deps.db.query<{ caller_hash: string; callee_hash: string }>(
      'SELECT caller_hash, callee_hash FROM calls WHERE conv_id = $1 AND id = $2',
      [convId, callId],
    );
    const parentCall = parentRes.rows[0];
    if (!parentCall) {
      return reply.code(404).send({ ok: false, code: 'call_not_found', error: 'Call not found' });
    }
    const expectedRole = parentCall.caller_hash.trim() === req.auth!.accountId ? 'caller' : 'callee';
    if (role !== expectedRole) {
      return reply.code(403).send({ ok: false, code: 'role_mismatch', error: 'Candidate role does not match call participant' });
    }

    const ins = await deps.db.query(
      `INSERT INTO call_candidates (id, conv_id, call_id, sender_hash, role, ciphertext, iv)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (conv_id, call_id, id) DO NOTHING
       RETURNING *`,
      [id, convId, callId, req.auth!.accountId, role, ciphertext, iv],
    );

    if (ins.rows[0]) {
      const candidate = {
        id: ins.rows[0].id,
        callId,
        convId,
        senderHash: req.auth!.accountId,
        role,
        ciphertext,
        iv,
        createdAtMs: new Date(String(ins.rows[0].created_at)).getTime(),
      };
      deps.wsHub.broadcastToRoom(`conv:${convId}`, 'call.candidate', { candidate });
      return reply.code(201).send({ ok: true, duplicate: false, candidate });
    }
    return reply.send({ ok: true, duplicate: true });
  });
}
