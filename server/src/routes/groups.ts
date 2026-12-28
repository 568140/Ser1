import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database, DbExecutor } from '../db/pool.js';
import type { WsHub } from '../ws/hub.js';
import type { RateLimiter } from '../auth/rateLimit.js';
import { getGroupAuthInfo } from '../auth/authz.js';
import {
  APP_LIMITS,
  hasOnlyAllowedKeys,
  INVITE_CODE_RE,
  isPlainObject,
  isValidDocId,
  isValidPhoneHash,
  isValidUuid,
  MESSAGE_TYPES,
  parseLimitParam,
  parseSinceParam,
  sanitizeText,
} from '../auth/validation.js';

const MAX_GROUP_MENTIONS = 20;
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

function generateInviteCode(length = 12): string {
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

function normalizeInviteCode(raw: string): string {
  return raw.trim().replace(/^.*invite=/i, '').replace(/[^a-zA-Z0-9_-]/g, '');
}

async function getDisplayName(db: DbExecutor, phoneHash: string, fallback = 'Member'): Promise<string> {
  const res = await db.query<{ display_name: string }>(
    'SELECT display_name FROM phones WHERE phone_hash = $1',
    [phoneHash],
  );
  return res.rows[0]?.display_name ?? fallback;
}

async function appendAuditAndOptionalSystemMessage(
  client: DbExecutor,
  params: {
    groupId: string;
    action:
      | 'create'
      | 'rename'
      | 'edit_description'
      | 'edit_avatar'
      | 'add_member'
      | 'remove_member'
      | 'leave'
      | 'promote_admin'
      | 'demote_admin'
      | 'update_permissions'
      | 'pin_message'
      | 'unpin_message'
      | 'invite_toggle'
      | 'invite_reset'
      | 'join_request_approved'
      | 'join_request_rejected'
      | 'join_via_invite'
      | 'clear_messages';
    actorHash: string;
    actorName: string;
    targetHash?: string;
    targetName?: string;
    summary: string;
    emitSystemMessage?: boolean;
    updateGroupPreview?: boolean;
  },
): Promise<{ auditEntry: Record<string, unknown>; systemMessage: Record<string, unknown> | null }> {
  const cleanSummary = params.summary.trim().slice(0, 240);
  const auditId = `ga_${crypto.randomBytes(10).toString('hex')}`;
  const auditRes = await client.query(
    `INSERT INTO group_audit_log (
       id, group_id, action, actor_hash, actor_name, target_hash, target_name, summary
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      auditId,
      params.groupId,
      params.action,
      params.actorHash,
      params.actorName.slice(0, 64),
      params.targetHash ?? null,
      params.targetName ? params.targetName.slice(0, 64) : null,
      cleanSummary,
    ],
  );

  let systemMessage: Record<string, unknown> | null = null;
  if (params.emitSystemMessage) {
    const sysId = `gm_${crypto.randomBytes(10).toString('hex')}`;
    const sysRes = await client.query(
      `INSERT INTO group_messages (id, group_id, sender_hash, sender_name, msg_type, text)
       VALUES ($1,$2,$3,$4,'system',$5)
       RETURNING *`,
      [sysId, params.groupId, params.actorHash, params.actorName.slice(0, 64), cleanSummary.slice(0, 2000)],
    );
    systemMessage = mapGroupMsg(sysRes.rows[0]);
  }

  if (params.updateGroupPreview) {
    await client.query(
      `UPDATE groups
       SET last_sender_hash = $2,
           last_sender_name = $3,
           last_preview = $4,
           last_message_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [params.groupId, params.actorHash, params.actorName.slice(0, 64), cleanSummary.slice(0, 140)],
    );
  }

  return {
    auditEntry: mapAuditRow(auditRes.rows[0]),
    systemMessage,
  };
}

function mapGroupRow(
  g: Record<string, unknown>,
  members: Array<{ phone_hash: string; display_name: string; is_admin: boolean; last_read_at: Date | null }>,
) {
  const memberHashes: string[] = [];
  const adminHashes: string[] = [];
  const membersMap: Record<string, string> = {};
  const memberLastReadMap: Record<string, number> = {};

  for (const m of members) {
    const h = m.phone_hash.trim();
    memberHashes.push(h);
    if (m.is_admin) adminHashes.push(h);
    membersMap[h] = m.display_name;
    if (m.last_read_at) memberLastReadMap[h] = new Date(m.last_read_at).getTime();
  }

  return {
    id: g.id,
    name: g.name,
    description: g.description ?? '',
    avatarMediaId: g.avatar_media_id ?? null,
    avatarDataUrl: g.avatar_data_url ?? '',
    adminHashes,
    memberHashes,
    membersMap,
    memberLastReadMap,
    onlyAdminsSend: Boolean(g.only_admins_send),
    onlyAdminsEditInfo: Boolean(g.only_admins_edit_info),
    onlyAdminsAddMembers: Boolean(g.only_admins_add_members),
    requireJoinApproval: Boolean(g.require_join_approval),
    onlyAdminsPin: Boolean(g.only_admins_pin),
    pinnedMessageIds: Array.isArray(g.pinned_message_ids) ? g.pinned_message_ids : [],
    inviteCode: g.invite_code ?? null,
    inviteEnabled: Boolean(g.invite_enabled),
    lastSenderHash: String(g.last_sender_hash).trim(),
    lastSenderName: g.last_sender_name ?? null,
    lastPreview: g.last_preview ?? null,
    lastMessageAtMs: g.last_message_at ? new Date(String(g.last_message_at)).getTime() : null,
    typingMap: isPlainObject(g.typing_map) ? g.typing_map : {},
    recordingMap: isPlainObject(g.recording_map) ? g.recording_map : {},
    createdByHash: String(g.created_by_hash).trim(),
    createdAtMs: new Date(String(g.created_at)).getTime(),
    updatedAtMs: new Date(String(g.updated_at)).getTime(),
  };
}

function mapGroupMsg(row: Record<string, unknown>) {
  return {
    id: row.id,
    groupId: row.group_id,
    senderHash: String(row.sender_hash).trim(),
    senderName: row.sender_name,
    msgType: row.msg_type,
    text: row.text,
    mediaId: row.media_id ?? null,
    mediaData: row.media_data ?? null,
    mediaMeta: row.media_meta ?? null,
    mentions: Array.isArray(row.mentions) ? row.mentions : [],
    forwarded: Boolean(row.forwarded),
    replyTo: row.reply_to ?? null,
    reactions: isPlainObject(row.reactions) ? row.reactions : {},
    editedAtMs: row.edited_at ? new Date(String(row.edited_at)).getTime() : null,
    deletedForEveryone: Boolean(row.deleted_for_everyone),
    deletedFor: Array.isArray(row.deleted_for) ? row.deleted_for : [],
    seq: Number(row.seq),
    createdAtMs: new Date(String(row.created_at)).getTime(),
    updatedAtMs: new Date(String(row.updated_at)).getTime(),
  };
}

function mapJoinRequestRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    groupId: row.group_id,
    requesterHash: String(row.requester_hash).trim(),
    requesterName: row.requester_name,
    inviteCode: row.invite_code ?? null,
    status: row.status,
    reviewedByHash: row.reviewed_by_hash ? String(row.reviewed_by_hash).trim() : null,
    reviewedByName: row.reviewed_by_name ?? null,
    createdAtMs: new Date(String(row.created_at)).getTime(),
    reviewedAtMs: row.reviewed_at ? new Date(String(row.reviewed_at)).getTime() : null,
  };
}

function mapAuditRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    groupId: row.group_id,
    action: row.action,
    actorHash: String(row.actor_hash).trim(),
    actorName: row.actor_name,
    targetHash: row.target_hash ? String(row.target_hash).trim() : null,
    targetName: row.target_name ?? null,
    summary: row.summary,
    createdAtMs: new Date(String(row.created_at)).getTime(),
  };
}

async function loadGroupWithMembers(db: Database, groupId: string) {
  const gRes = await db.query('SELECT * FROM groups WHERE id = $1', [groupId]);
  if (!gRes.rows[0]) return null;
  const mRes = await db.query<{
    phone_hash: string;
    display_name: string;
    is_admin: boolean;
    last_read_at: Date | null;
  }>(
    'SELECT phone_hash, display_name, is_admin, last_read_at FROM group_members WHERE group_id = $1',
    [groupId],
  );
  return mapGroupRow(gRes.rows[0], mRes.rows);
}

/**
 * Complete group management routes matching `src/services/groupService.ts` & `firestore.rules`.
 * Matches live app semantics: non-E2EE structured group messages (1:1 chats remain E2EE).
 */
export function registerGroupRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    wsHub: WsHub;
    rateLimiter?: RateLimiter;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  // List my groups with optional cursor sync
  app.get('/api/groups', { preHandler: deps.requireAuth }, async (req, reply) => {
    const since = parseSinceParam((req.query as { since?: string }).since);
    const gRes = since
      ? await deps.db.query(
          `SELECT g.* FROM groups g
           INNER JOIN group_members gm ON gm.group_id = g.id
           WHERE gm.phone_hash = $1 AND g.updated_at > $2
           ORDER BY g.last_message_at DESC LIMIT 100`,
          [req.auth!.accountId, since],
        )
      : await deps.db.query(
          `SELECT g.* FROM groups g
           INNER JOIN group_members gm ON gm.group_id = g.id
           WHERE gm.phone_hash = $1
           ORDER BY g.last_message_at DESC LIMIT 100`,
          [req.auth!.accountId],
        );

    const groups = [];
    for (const g of gRes.rows) {
      const mRes = await deps.db.query<{
        phone_hash: string;
        display_name: string;
        is_admin: boolean;
        last_read_at: Date | null;
      }>('SELECT phone_hash, display_name, is_admin, last_read_at FROM group_members WHERE group_id = $1', [g.id]);
      groups.push(mapGroupRow(g, mRes.rows));
    }
    return reply.send({ ok: true, groups, serverTimeMs: Date.now() });
  });

  // Lookup group preview by invite code (rate-limited; returns only enabled groups)
  app.get('/api/groups/invite/:code', { preHandler: deps.requireAuth }, async (req, reply) => {
    if (deps.rateLimiter) {
      const ok = await deps.rateLimiter.consume(`grpinv:${req.auth!.accountId}`, 20, 60);
      if (!ok) return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Too many invite lookups' });
    }
    const code = normalizeInviteCode((req.params as { code: string }).code);
    if (!INVITE_CODE_RE.test(code)) {
      return reply.code(400).send({ ok: false, code: 'invalid_invite_code', error: 'Invalid invite code' });
    }
    const res = await deps.db.query(
      `SELECT id, name, description, avatar_data_url, avatar_media_id, require_join_approval, invite_enabled,
              (SELECT COUNT(*)::int FROM group_members gm WHERE gm.group_id = groups.id) AS member_count
       FROM groups
       WHERE invite_code = $1 AND invite_enabled = TRUE`,
      [code],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ ok: false, code: 'invite_not_found', error: 'No active group found for invite code' });
    }
    return reply.send({
      ok: true,
      invite: {
        groupId: row.id,
        name: row.name,
        description: row.description ?? '',
        avatarDataUrl: row.avatar_data_url ?? '',
        avatarMediaId: row.avatar_media_id ?? null,
        requireJoinApproval: Boolean(row.require_join_approval),
        memberCount: Number(row.member_count),
      },
    });
  });

  // Join group via invite code (or create idempotent pending join request if requireJoinApproval is enabled)
  app.post('/api/groups/join', { preHandler: deps.requireAuth, bodyLimit: 8 * 1024 }, async (req, reply) => {
    if (deps.rateLimiter) {
      const ok = await deps.rateLimiter.consume(`grpjoin:${req.auth!.accountId}`, 15, 60);
      if (!ok) return reply.code(429).send({ ok: false, code: 'rate_limited', error: 'Too many join attempts' });
    }
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['inviteCode'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Only inviteCode is allowed' });
    }
    const cleanCode = typeof req.body.inviteCode === 'string' ? normalizeInviteCode(req.body.inviteCode) : '';
    if (!INVITE_CODE_RE.test(cleanCode)) {
      return reply.code(400).send({ ok: false, code: 'invalid_invite_code', error: 'Invalid invite code' });
    }

    const gRes = await deps.db.query<{
      id: string;
      name: string;
      require_join_approval: boolean;
      invite_enabled: boolean;
    }>('SELECT id, name, require_join_approval, invite_enabled FROM groups WHERE invite_code = $1', [cleanCode]);
    const g = gRes.rows[0];
    if (!g || !g.invite_enabled) {
      return reply.code(404).send({ ok: false, code: 'invite_not_found', error: 'Invite code not found or disabled' });
    }

    const userHash = req.auth!.accountId;
    const memberCheck = await deps.db.query(
      'SELECT 1 FROM group_members WHERE group_id = $1 AND phone_hash = $2',
      [g.id, userHash],
    );
    if (memberCheck.rows[0]) {
      const group = await loadGroupWithMembers(deps.db, g.id);
      return reply.send({ ok: true, status: 'already_member', group });
    }

    const cntRes = await deps.db.query<{ cnt: number }>(
      'SELECT COUNT(*)::int AS cnt FROM group_members WHERE group_id = $1',
      [g.id],
    );
    if ((cntRes.rows[0]?.cnt ?? 0) >= APP_LIMITS.maxGroupMembers) {
      return reply.code(409).send({ ok: false, code: 'group_full', error: 'Group reached maximum 50 members' });
    }

    const userName = await getDisplayName(deps.db, userHash);

    if (g.require_join_approval) {
      const reqId = `jr_${userHash.slice(0, 16)}`;
      const ins = await deps.db.query(
        `INSERT INTO group_join_requests (id, group_id, requester_hash, requester_name, invite_code, status)
         VALUES ($1,$2,$3,$4,$5,'pending')
         ON CONFLICT (group_id, id) DO NOTHING
         RETURNING *`,
        [reqId, g.id, userHash, userName, cleanCode],
      );
      const exRow = ins.rows[0] ?? (await deps.db.query('SELECT * FROM group_join_requests WHERE group_id = $1 AND id = $2', [g.id, reqId])).rows[0];
      const request = mapJoinRequestRow(exRow);
      if (ins.rows[0]) {
        deps.wsHub.broadcastToRoom(`group:${g.id}`, 'group.join_request.created', { request });
      }
      return reply.code(ins.rows[0] ? 201 : 200).send({
        ok: true,
        status: 'pending_approval',
        duplicate: !ins.rows[0],
        request,
        groupId: g.id,
      });
    }

    const outcome = await deps.db.withTransaction(async (client) => {
      const lockedCnt = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM group_members WHERE group_id = $1',
        [g.id],
      );
      if ((lockedCnt.rows[0]?.cnt ?? 0) >= APP_LIMITS.maxGroupMembers) {
        return { full: true as const };
      }
      const add = await client.query(
        `INSERT INTO group_members (group_id, phone_hash, display_name, is_admin)
         VALUES ($1,$2,$3,FALSE)
         ON CONFLICT (group_id, phone_hash) DO NOTHING
         RETURNING phone_hash`,
        [g.id, userHash, userName],
      );
      if (!add.rows[0]) return { already: true as const };
      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId: g.id,
        action: 'join_via_invite',
        actorHash: userHash,
        actorName: userName,
        summary: `انضم ${userName} عبر رمز الدعوة`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { joined: true as const, systemMessage, auditEntry };
    });

    if ('full' in outcome) {
      return reply.code(409).send({ ok: false, code: 'group_full', error: 'Group reached maximum 50 members' });
    }
    const group = await loadGroupWithMembers(deps.db, g.id);
    if ('joined' in outcome) {
      deps.wsHub.broadcastToRoom(`group:${g.id}`, 'group.updated', { group });
      if (outcome.systemMessage) {
        deps.wsHub.broadcastToRoom(`group:${g.id}`, 'group.message.created', { message: outcome.systemMessage });
      }
      deps.wsHub.broadcastToRoom(`group:${g.id}`, 'group.audit.created', { entry: outcome.auditEntry });
    }
    return reply.send({ ok: true, status: 'joined' in outcome ? 'joined' : 'already_member', group });
  });

  // Create group (idempotent by id; defaults match src/services/groupService.ts)
  app.post('/api/groups', { preHandler: deps.requireAuth, bodyLimit: 256 * 1024 }, async (req, reply) => {
    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });
    const allowed = ['id', 'name', 'description', 'avatarDataUrl', 'avatarMediaId', 'memberHashes'];
    if (!hasOnlyAllowedKeys(req.body, allowed)) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const id = b.id !== undefined ? b.id : `grp_${crypto.randomBytes(12).toString('hex')}`;
    if (!isValidDocId(id)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid group id' });
    const name = sanitizeText(b.name, APP_LIMITS.maxNameLength);
    const description = b.description !== undefined ? sanitizeText(b.description, 200) : '';
    if (!name || description === null) {
      return reply.code(400).send({ ok: false, code: 'invalid_group_info', error: 'Invalid name or description' });
    }
    if (b.avatarDataUrl !== undefined && (typeof b.avatarDataUrl !== 'string' || b.avatarDataUrl.length > APP_LIMITS.maxAvatarDataUrlLength)) {
      return reply.code(400).send({ ok: false, code: 'invalid_avatar', error: 'Invalid avatarDataUrl' });
    }
    if (b.avatarMediaId !== undefined && b.avatarMediaId !== null && !isValidUuid(b.avatarMediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid avatarMediaId' });
    }

    const rawMembers = Array.isArray(b.memberHashes) ? b.memberHashes : [];
    const memberSet = new Set<string>([req.auth!.accountId]);
    for (const m of rawMembers) {
      if (isValidPhoneHash(m)) memberSet.add(m);
    }
    if (memberSet.size > APP_LIMITS.maxGroupMembers) {
      return reply.code(400).send({ ok: false, code: 'too_many_members', error: 'Max 50 members allowed' });
    }

    const phonesRes = await deps.db.query<{ phone_hash: string; display_name: string }>(
      'SELECT phone_hash, display_name FROM phones WHERE phone_hash = ANY($1::char(64)[])',
      [Array.from(memberSet)],
    );
    const creator = phonesRes.rows.find((r) => r.phone_hash.trim() === req.auth!.accountId);
    if (!creator) return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Creator not found' });

    const inviteCode = generateInviteCode(12);
    const created = await deps.db.withTransaction(async (client) => {
      const ins = await client.query(
        `INSERT INTO groups (
           id, name, description, avatar_data_url, avatar_media_id,
           only_admins_send, only_admins_edit_info, only_admins_add_members,
           require_join_approval, only_admins_pin, invite_code, invite_enabled,
           last_sender_hash, last_sender_name, created_by_hash
         ) VALUES ($1,$2,$3,$4,$5,FALSE,TRUE,TRUE,FALSE,TRUE,$6,FALSE,$7,$8,$7)
         ON CONFLICT (id) DO NOTHING
         RETURNING id`,
        [
          id,
          name,
          description,
          typeof b.avatarDataUrl === 'string' ? b.avatarDataUrl : null,
          b.avatarMediaId ?? null,
          inviteCode,
          req.auth!.accountId,
          creator.display_name,
        ],
      );
      if (!ins.rows[0]) return { duplicate: true as const };

      for (const p of phonesRes.rows) {
        const h = p.phone_hash.trim();
        await client.query(
          `INSERT INTO group_members (group_id, phone_hash, display_name, is_admin)
           VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
          [id, h, p.display_name, h === req.auth!.accountId],
        );
      }

      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId: id,
        action: 'create',
        actorHash: req.auth!.accountId,
        actorName: creator.display_name,
        summary: `أنشأ ${creator.display_name} مجموعة «${name}»`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { duplicate: false as const, systemMessage, auditEntry };
    });

    const group = await loadGroupWithMembers(deps.db, id);
    if (!group) return reply.code(500).send({ ok: false, code: 'create_failed', error: 'Could not load created group' });
    if (!group.memberHashes.includes(req.auth!.accountId)) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Group ID already in use' });
    }
    if (!created.duplicate) {
      for (const h of group.memberHashes) {
        deps.wsHub.emitToAccount(h, 'group.created', { group });
      }
    }
    return reply.code(created.duplicate ? 200 : 201).send({ ok: true, duplicate: created.duplicate, group });
  });

  // Get single group (members only)
  app.get('/api/groups/:groupId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });
    const group = await loadGroupWithMembers(deps.db, groupId);
    return reply.send({ ok: true, group });
  });

  // Update group details, permissions, pins, invite settings, read receipt, typing/recording indicators
  app.patch('/api/groups/:groupId', { preHandler: deps.requireAuth, bodyLimit: 256 * 1024 }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });
    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });

    const allowed = [
      'name',
      'description',
      'avatarDataUrl',
      'avatarMediaId',
      'onlyAdminsSend',
      'onlyAdminsEditInfo',
      'onlyAdminsAddMembers',
      'requireJoinApproval',
      'onlyAdminsPin',
      'inviteEnabled',
      'inviteCode',
      'regenerateInvite',
      'pinnedMessageIds',
      'markRead',
      'typing',
      'recording',
    ];
    if (!hasOnlyAllowedKeys(req.body, allowed)) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }

    const b = req.body;
    const isAdmin = authInfo.info.isAdmin;
    const actorHash = req.auth!.accountId;
    const editingInfo =
      b.name !== undefined || b.description !== undefined || b.avatarDataUrl !== undefined || b.avatarMediaId !== undefined;
    if (editingInfo && authInfo.info.onlyAdminsEditInfo && !isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can edit group info' });
    }
    const editingPerms =
      b.onlyAdminsSend !== undefined ||
      b.onlyAdminsEditInfo !== undefined ||
      b.onlyAdminsAddMembers !== undefined ||
      b.requireJoinApproval !== undefined ||
      b.onlyAdminsPin !== undefined ||
      b.inviteEnabled !== undefined ||
      b.inviteCode !== undefined ||
      b.regenerateInvite === true;
    if (editingPerms && !isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can change group settings' });
    }
    if (b.pinnedMessageIds !== undefined && authInfo.info.onlyAdminsPin && !isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can pin messages' });
    }
    if ((b.typing !== undefined || b.recording !== undefined) && authInfo.info.onlyAdminsSend && !isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_only_group', error: 'Only admins can type/record in this group' });
    }

    const actorName = await getDisplayName(deps.db, actorHash);
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };
    const audits: Array<{
      action:
        | 'rename'
        | 'edit_description'
        | 'edit_avatar'
        | 'update_permissions'
        | 'pin_message'
        | 'unpin_message'
        | 'invite_toggle'
        | 'invite_reset';
      summary: string;
      emitSystemMessage?: boolean;
      updateGroupPreview?: boolean;
    }> = [];

    if (b.name !== undefined) {
      const name = sanitizeText(b.name, APP_LIMITS.maxNameLength);
      if (!name) return reply.code(400).send({ ok: false, code: 'invalid_name', error: 'Invalid name' });
      pushSet('name', name);
      audits.push({
        action: 'rename',
        summary: `غيّر ${actorName} اسم المجموعة إلى «${name}»`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
    }
    if (b.description !== undefined) {
      const desc = sanitizeText(b.description, 200);
      if (desc === null) return reply.code(400).send({ ok: false, code: 'invalid_description', error: 'Invalid description' });
      pushSet('description', desc);
      audits.push({
        action: 'edit_description',
        summary: `حدّث ${actorName} وصف المجموعة`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
    }
    if (b.avatarDataUrl !== undefined) {
      if (typeof b.avatarDataUrl !== 'string' || b.avatarDataUrl.length > APP_LIMITS.maxAvatarDataUrlLength) {
        return reply.code(400).send({ ok: false, code: 'invalid_avatar', error: 'Invalid avatar' });
      }
      pushSet('avatar_data_url', b.avatarDataUrl);
      audits.push({
        action: 'edit_avatar',
        summary: `حدّث ${actorName} صورة المجموعة`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
    }
    if (b.avatarMediaId !== undefined) {
      if (b.avatarMediaId !== null && !isValidUuid(b.avatarMediaId)) {
        return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid avatarMediaId' });
      }
      pushSet('avatar_media_id', b.avatarMediaId);
      audits.push({
        action: 'edit_avatar',
        summary: `حدّث ${actorName} صورة المجموعة`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
    }

    const permLabels: string[] = [];
    if (typeof b.onlyAdminsSend === 'boolean') {
      pushSet('only_admins_send', b.onlyAdminsSend);
      permLabels.push(b.onlyAdminsSend ? 'الإرسال للمشرفين فقط' : 'الإرسال للجميع');
    }
    if (typeof b.onlyAdminsEditInfo === 'boolean') {
      pushSet('only_admins_edit_info', b.onlyAdminsEditInfo);
      permLabels.push(b.onlyAdminsEditInfo ? 'تعديل المعلومات للمشرفين فقط' : 'تعديل المعلومات للجميع');
    }
    if (typeof b.onlyAdminsAddMembers === 'boolean') {
      pushSet('only_admins_add_members', b.onlyAdminsAddMembers);
      permLabels.push(b.onlyAdminsAddMembers ? 'إضافة الأعضاء للمشرفين فقط' : 'إضافة الأعضاء للجميع');
    }
    if (typeof b.requireJoinApproval === 'boolean') {
      pushSet('require_join_approval', b.requireJoinApproval);
      permLabels.push(b.requireJoinApproval ? 'تفعيل موافقة المشرف للانضمام' : 'إيقاف موافقة الانضمام');
    }
    if (typeof b.onlyAdminsPin === 'boolean') {
      pushSet('only_admins_pin', b.onlyAdminsPin);
      permLabels.push(b.onlyAdminsPin ? 'تثبيت الرسائل للمشرفين فقط' : 'تثبيت الرسائل للجميع');
    }
    if (permLabels.length > 0) {
      audits.push({
        action: 'update_permissions',
        summary: `حدّث ${actorName} الصلاحيات: ${permLabels.join('، ')}`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
    }

    if (b.regenerateInvite === true) {
      const nextCode = generateInviteCode(12);
      pushSet('invite_code', nextCode);
      pushSet('invite_enabled', true);
      audits.push({
        action: 'invite_reset',
        summary: `أعاد ${actorName} تعيين رمز الدعوة (تم إبطال الرمز السابق)`,
      });
    } else {
      if (b.inviteCode !== undefined) {
        if (b.inviteCode !== null && (typeof b.inviteCode !== 'string' || !INVITE_CODE_RE.test(b.inviteCode))) {
          return reply.code(400).send({ ok: false, code: 'invalid_invite_code', error: 'Invalid inviteCode' });
        }
        pushSet('invite_code', b.inviteCode);
        audits.push({
          action: 'invite_reset',
          summary: `أعاد ${actorName} تعيين رمز الدعوة`,
        });
      }
      if (typeof b.inviteEnabled === 'boolean') {
        pushSet('invite_enabled', b.inviteEnabled);
        audits.push({
          action: 'invite_toggle',
          summary: b.inviteEnabled ? `فعّل ${actorName} رابط/رمز الدعوة` : `عطّل ${actorName} رابط/رمز الدعوة`,
        });
      }
    }

    if (b.pinnedMessageIds !== undefined) {
      if (
        !Array.isArray(b.pinnedMessageIds) ||
        b.pinnedMessageIds.length > APP_LIMITS.maxPinnedMessages ||
        !b.pinnedMessageIds.every(isValidDocId)
      ) {
        return reply.code(400).send({ ok: false, code: 'invalid_pins', error: 'Invalid pinnedMessageIds' });
      }
      const prevRes = await deps.db.query<{ pinned_message_ids: string[] }>(
        'SELECT pinned_message_ids FROM groups WHERE id = $1',
        [groupId],
      );
      const prevPins = Array.isArray(prevRes.rows[0]?.pinned_message_ids) ? prevRes.rows[0].pinned_message_ids : [];
      const nextPins = Array.from(new Set(b.pinnedMessageIds));
      const changed =
        prevPins.length !== nextPins.length || prevPins.some((id, idx) => id !== nextPins[idx]);
      pushSet('pinned_message_ids', JSON.stringify(nextPins));
      if (changed) {
        const added = nextPins.length >= prevPins.length;
        audits.push({
          action: added ? 'pin_message' : 'unpin_message',
          summary: added ? `ثبّت ${actorName} رسالة في المجموعة` : `ألغى ${actorName} تثبيت رسالة`,
          emitSystemMessage: true,
          updateGroupPreview: true,
        });
      }
    }

    const emittedEvents: Array<{ type: string; data: unknown }> = [];
    const nowMs = Date.now();
    if (typeof b.typing === 'boolean') {
      if (b.typing) {
        values.push(actorHash, nowMs);
        sets.push(
          `typing_map = jsonb_set(COALESCE(typing_map, '{}'::jsonb), ARRAY[$${values.length - 1}::text], to_jsonb($${values.length}::bigint), TRUE)`,
        );
      } else {
        values.push(actorHash);
        sets.push(`typing_map = COALESCE(typing_map, '{}'::jsonb) - $${values.length}::text`);
      }
      emittedEvents.push({
        type: 'group.typing',
        data: { groupId, phoneHash: actorHash, active: b.typing, atMs: b.typing ? nowMs : null },
      });
    }

    if (typeof b.recording === 'boolean') {
      if (b.recording) {
        values.push(actorHash, nowMs);
        sets.push(
          `recording_map = jsonb_set(COALESCE(recording_map, '{}'::jsonb), ARRAY[$${values.length - 1}::text], to_jsonb($${values.length}::bigint), TRUE)`,
        );
      } else {
        values.push(actorHash);
        sets.push(`recording_map = COALESCE(recording_map, '{}'::jsonb) - $${values.length}::text`);
      }
      emittedEvents.push({
        type: 'group.recording',
        data: { groupId, phoneHash: actorHash, active: b.recording, atMs: b.recording ? nowMs : null },
      });
    }

    await deps.db.withTransaction(async (client) => {
      if (b.markRead === true) {
        await client.query(
          'UPDATE group_members SET last_read_at = NOW() WHERE group_id = $1 AND phone_hash = $2',
          [groupId, actorHash],
        );
      }
      if (sets.length > 1) {
        values.push(groupId);
        await client.query(`UPDATE groups SET ${sets.join(', ')} WHERE id = $${values.length}`, values);
      }
      for (const a of audits) {
        const { auditEntry, systemMessage } = await appendAuditAndOptionalSystemMessage(client, {
          groupId,
          action: a.action,
          actorHash,
          actorName,
          summary: a.summary,
          emitSystemMessage: a.emitSystemMessage,
          updateGroupPreview: a.updateGroupPreview,
        });
        emittedEvents.push({ type: 'group.audit.created', data: { entry: auditEntry } });
        if (systemMessage) {
          emittedEvents.push({ type: 'group.message.created', data: { message: systemMessage } });
        }
      }
    });

    const group = await loadGroupWithMembers(deps.db, groupId);
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.updated', { group });
    for (const ev of emittedEvents) {
      deps.wsHub.broadcastToRoom(`group:${groupId}`, ev.type, ev.data);
    }
    return reply.send({ ok: true, group });
  });

  // Delete entire group (owner only)
  app.delete('/api/groups/:groupId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (authInfo.info.createdByHash !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only group owner can delete group' });
    }

    const membersRes = await deps.db.query<{ phone_hash: string }>(
      'SELECT phone_hash FROM group_members WHERE group_id = $1',
      [groupId],
    );
    await deps.db.query('DELETE FROM groups WHERE id = $1', [groupId]);
    deps.wsHub.evictRoom(`group:${groupId}`);
    for (const m of membersRes.rows) {
      deps.wsHub.emitToAccount(m.phone_hash.trim(), 'group.deleted', { groupId });
    }
    return reply.send({ ok: true });
  });

  // Add member to group (admin, or any member when onlyAdminsAddMembers is false; idempotent)
  app.post('/api/groups/:groupId/members', { preHandler: deps.requireAuth, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });
    if (authInfo.info.onlyAdminsAddMembers && !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can add members' });
    }
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['memberHash'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Only memberHash is allowed' });
    }
    const { memberHash } = req.body;
    if (!isValidPhoneHash(memberHash)) {
      return reply.code(400).send({ ok: false, code: 'invalid_member_hash', error: 'Invalid memberHash' });
    }

    const targetRes = await deps.db.query<{ display_name: string }>(
      'SELECT display_name FROM phones WHERE phone_hash = $1',
      [memberHash],
    );
    if (!targetRes.rows[0]) {
      return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Target account not found' });
    }
    const targetName = targetRes.rows[0].display_name;
    const actorName = await getDisplayName(deps.db, req.auth!.accountId);

    const outcome = await deps.db.withTransaction(async (client) => {
      const cntRes = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM group_members WHERE group_id = $1',
        [groupId],
      );
      const alreadyRes = await client.query(
        'SELECT 1 FROM group_members WHERE group_id = $1 AND phone_hash = $2',
        [groupId, memberHash],
      );
      if (alreadyRes.rows[0]) return { duplicate: true as const };
      if ((cntRes.rows[0]?.cnt ?? 0) >= APP_LIMITS.maxGroupMembers) {
        return { full: true as const };
      }

      await client.query(
        `INSERT INTO group_members (group_id, phone_hash, display_name, is_admin)
         VALUES ($1,$2,$3,FALSE) ON CONFLICT (group_id, phone_hash) DO NOTHING`,
        [groupId, memberHash, targetName],
      );
      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: 'add_member',
        actorHash: req.auth!.accountId,
        actorName,
        targetHash: memberHash,
        targetName,
        summary: `أضاف ${actorName} العضو ${targetName}`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { duplicate: false as const, systemMessage, auditEntry };
    });

    if ('full' in outcome) {
      return reply.code(409).send({ ok: false, code: 'group_full', error: 'Group reached maximum 50 members' });
    }
    const group = await loadGroupWithMembers(deps.db, groupId);
    if (!outcome.duplicate) {
      deps.wsHub.emitToAccount(memberHash, 'group.created', { group });
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.updated', { group });
      if (outcome.systemMessage) {
        deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.created', { message: outcome.systemMessage });
      }
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: outcome.auditEntry });
    }
    return reply.code(outcome.duplicate ? 200 : 201).send({ ok: true, duplicate: outcome.duplicate, group });
  });

  // Remove a member (admin only; cannot remove owner)
  app.delete('/api/groups/:groupId/members/:memberHash', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId, memberHash } = req.params as { groupId: string; memberHash: string };
    if (!isValidDocId(groupId) || !isValidPhoneHash(memberHash)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid groupId or memberHash' });
    }
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember || !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can remove members' });
    }
    if (memberHash === authInfo.info.createdByHash) {
      return reply.code(403).send({ ok: false, code: 'cannot_remove_owner', error: 'Cannot remove group owner' });
    }

    const actorName = await getDisplayName(deps.db, req.auth!.accountId);
    const outcome = await deps.db.withTransaction(async (client) => {
      const del = await client.query<{ display_name: string }>(
        'DELETE FROM group_members WHERE group_id = $1 AND phone_hash = $2 RETURNING display_name',
        [groupId, memberHash],
      );
      if (!del.rows[0]) return { removed: false as const };
      const targetName = del.rows[0].display_name;
      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: 'remove_member',
        actorHash: req.auth!.accountId,
        actorName,
        targetHash: memberHash,
        targetName,
        summary: `أزال ${actorName} العضو ${targetName}`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { removed: true as const, systemMessage, auditEntry };
    });

    if (!outcome.removed) {
      return reply.send({ ok: true, removed: false });
    }
    deps.wsHub.removeAccountFromRoom(`group:${groupId}`, memberHash);
    deps.wsHub.emitToAccount(memberHash, 'group.removed', { groupId });
    const group = await loadGroupWithMembers(deps.db, groupId);
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.updated', { group });
    if (outcome.systemMessage) {
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.created', { message: outcome.systemMessage });
    }
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: outcome.auditEntry });
    return reply.send({ ok: true, removed: true, group });
  });

  // Leave group (non-owner members only; owner must delete group instead)
  app.post('/api/groups/:groupId/leave', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });
    if (authInfo.info.createdByHash === req.auth!.accountId) {
      return reply.code(403).send({
        ok: false,
        code: 'owner_cannot_leave',
        error: 'Group owner must delete the group instead of leaving',
      });
    }

    const actorName = await getDisplayName(deps.db, req.auth!.accountId);
    const outcome = await deps.db.withTransaction(async (client) => {
      const del = await client.query(
        'DELETE FROM group_members WHERE group_id = $1 AND phone_hash = $2 RETURNING phone_hash',
        [groupId, req.auth!.accountId],
      );
      if (!del.rows[0]) return { left: false as const };
      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: 'leave',
        actorHash: req.auth!.accountId,
        actorName,
        summary: `غادر ${actorName} المجموعة`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { left: true as const, systemMessage, auditEntry };
    });

    deps.wsHub.removeAccountFromRoom(`group:${groupId}`, req.auth!.accountId);
    if (outcome.left) {
      const group = await loadGroupWithMembers(deps.db, groupId);
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.updated', { group });
      if (outcome.systemMessage) {
        deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.created', { message: outcome.systemMessage });
      }
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: outcome.auditEntry });
    }
    return reply.send({ ok: true, left: outcome.left });
  });

  // Promote or demote group admin (owner only; owner cannot be demoted)
  app.post('/api/groups/:groupId/admins', { preHandler: deps.requireAuth, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (authInfo.info.createdByHash !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only group owner can promote or demote admins' });
    }
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['targetHash', 'makeAdmin'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Only targetHash and makeAdmin allowed' });
    }
    const { targetHash, makeAdmin } = req.body;
    if (!isValidPhoneHash(targetHash) || typeof makeAdmin !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'Valid targetHash and boolean makeAdmin required' });
    }
    if (!makeAdmin && targetHash === authInfo.info.createdByHash) {
      return reply.code(403).send({ ok: false, code: 'cannot_demote_owner', error: 'Cannot demote group owner' });
    }

    const actorName = await getDisplayName(deps.db, req.auth!.accountId);
    const outcome = await deps.db.withTransaction(async (client) => {
      const mRes = await client.query<{ display_name: string; is_admin: boolean }>(
        'SELECT display_name, is_admin FROM group_members WHERE group_id = $1 AND phone_hash = $2',
        [groupId, targetHash],
      );
      const member = mRes.rows[0];
      if (!member) return { notFound: true as const };
      if (Boolean(member.is_admin) === makeAdmin) return { changed: false as const };

      await client.query(
        'UPDATE group_members SET is_admin = $3 WHERE group_id = $1 AND phone_hash = $2',
        [groupId, targetHash, makeAdmin],
      );
      const note = makeAdmin
        ? `عيّن ${actorName} العضو ${member.display_name} مشرفاً`
        : `ألغى ${actorName} إشراف ${member.display_name}`;
      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: makeAdmin ? 'promote_admin' : 'demote_admin',
        actorHash: req.auth!.accountId,
        actorName,
        targetHash,
        targetName: member.display_name,
        summary: note,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { changed: true as const, systemMessage, auditEntry };
    });

    if ('notFound' in outcome) {
      return reply.code(404).send({ ok: false, code: 'member_not_found', error: 'Target is not a member of this group' });
    }
    const group = await loadGroupWithMembers(deps.db, groupId);
    if (outcome.changed) {
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.updated', { group });
      if (outcome.systemMessage) {
        deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.created', { message: outcome.systemMessage });
      }
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: outcome.auditEntry });
    }
    return reply.send({ ok: true, changed: outcome.changed, group });
  });

  // Group messages list (cursor sync)
  app.get('/api/groups/:groupId/messages', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });

    const q = req.query as { since?: string; afterSeq?: string; limit?: string };
    const limit = parseLimitParam(q.limit, 100, 300);
    const since = parseSinceParam(q.since);
    const afterSeqRaw = Number(q.afterSeq);
    const afterSeq = Number.isInteger(afterSeqRaw) && afterSeqRaw >= 0 ? afterSeqRaw : null;

    let res;
    if (afterSeq !== null) {
      res = await deps.db.query(
        'SELECT * FROM group_messages WHERE group_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3',
        [groupId, afterSeq, limit],
      );
    } else if (since) {
      res = await deps.db.query(
        'SELECT * FROM group_messages WHERE group_id = $1 AND updated_at > $2 ORDER BY updated_at ASC, seq ASC LIMIT $3',
        [groupId, since, limit],
      );
    } else {
      res = await deps.db.query(
        'SELECT * FROM group_messages WHERE group_id = $1 ORDER BY created_at DESC, seq DESC LIMIT $2',
        [groupId, limit],
      );
      res.rows.reverse();
    }
    const messages = res.rows.map(mapGroupMsg);
    const nextCursorSeq = messages.length > 0 ? Math.max(...messages.map((m) => m.seq)) : afterSeq ?? 0;
    return reply.send({ ok: true, messages, nextCursorSeq, serverTimeMs: Date.now() });
  });

  // Clear all messages in a group (admin only + audit log)
  app.delete('/api/groups/:groupId/messages', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember || !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can clear group messages' });
    }
    const actorName = await getDisplayName(deps.db, req.auth!.accountId);
    const { deletedCount, auditEntry } = await deps.db.withTransaction(async (client) => {
      const del = await client.query('DELETE FROM group_messages WHERE group_id = $1', [groupId]);
      await client.query(
        `UPDATE groups SET pinned_message_ids = '[]'::jsonb, last_preview = 'تم مسح الرسائل', updated_at = NOW() WHERE id = $1`,
        [groupId],
      );
      const { auditEntry: aud } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: 'clear_messages',
        actorHash: req.auth!.accountId,
        actorName,
        summary: `مسح ${actorName} رسائل المجموعة`,
      });
      return { deletedCount: del.rowCount ?? 0, auditEntry: aud };
    });

    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.messages.cleared', { groupId });
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: auditEntry });
    return reply.send({ ok: true, deletedCount });
  });

  // Idempotent group message creation
  app.post('/api/groups/:groupId/messages', { preHandler: deps.requireAuth, bodyLimit: 900 * 1024 }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });
    if (authInfo.info.onlyAdminsSend && !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can send messages' });
    }
    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });
    const allowed = ['id', 'msgType', 'text', 'mediaId', 'mediaData', 'mediaMeta', 'mentions', 'forwarded', 'replyTo'];
    if (!hasOnlyAllowedKeys(req.body, allowed)) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }

    const b = req.body;
    if (!isValidDocId(b.id)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid message id' });
    if (typeof b.msgType !== 'string' || !MESSAGE_TYPES.has(b.msgType)) {
      return reply.code(400).send({ ok: false, code: 'invalid_msg_type', error: 'Invalid msgType' });
    }
    if (b.forwarded !== undefined && typeof b.forwarded !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_forwarded', error: 'forwarded must be boolean' });
    }
    if (b.mentions !== undefined && !Array.isArray(b.mentions)) {
      return reply.code(400).send({ ok: false, code: 'invalid_mentions', error: 'mentions must be an array' });
    }
    if (typeof b.text !== 'string' || b.text.length > APP_LIMITS.maxPlaintextLength) {
      return reply.code(400).send({ ok: false, code: 'invalid_text', error: 'Invalid text' });
    }
    if (b.mediaData !== undefined && b.mediaData !== null && (typeof b.mediaData !== 'string' || b.mediaData.length > 680_000)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media', error: 'Invalid mediaData' });
    }
    if (b.mediaId !== undefined && b.mediaId !== null && !isValidUuid(b.mediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid mediaId' });
    }

    const senderName = await getDisplayName(deps.db, req.auth!.accountId);
    const mentions = Array.isArray(b.mentions)
      ? Array.from(new Set(b.mentions.filter(isValidPhoneHash))).slice(0, MAX_GROUP_MENTIONS)
      : [];

    const result = await deps.db.withTransaction(async (client) => {
      const ins = await client.query(
        `INSERT INTO group_messages (
           id, group_id, sender_hash, sender_name, msg_type, text,
           media_id, media_data, media_meta, mentions, forwarded, reply_to
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12::jsonb)
         ON CONFLICT (group_id, id) DO NOTHING
         RETURNING *`,
        [
          b.id,
          groupId,
          req.auth!.accountId,
          senderName,
          b.msgType,
          b.text,
          b.mediaId ?? null,
          b.mediaData ?? null,
          b.mediaMeta ? JSON.stringify(b.mediaMeta) : null,
          JSON.stringify(mentions),
          Boolean(b.forwarded),
          b.replyTo ? JSON.stringify(b.replyTo) : null,
        ],
      );
      if (ins.rows[0]) {
        const preview = (b.text as string).trim().slice(0, 140) || `[${b.msgType}]`;
        await client.query(
          `UPDATE groups
           SET last_sender_hash = $2,
               last_sender_name = $3,
               last_preview = $4,
               last_message_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [groupId, req.auth!.accountId, senderName, preview],
        );
        return { duplicate: false as const, row: ins.rows[0] };
      }
      const existing = await client.query('SELECT * FROM group_messages WHERE group_id = $1 AND id = $2', [groupId, b.id]);
      return { duplicate: true as const, row: existing.rows[0] };
    });

    const message = mapGroupMsg(result.row);
    if (!result.duplicate) {
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.created', { message });
    }
    return reply.code(result.duplicate ? 200 : 201).send({ ok: true, duplicate: result.duplicate, message });
  });

  // Edit, delete-for-everyone, delete-for-me, or react to a group message
  app.patch('/api/groups/:groupId/messages/:messageId', { preHandler: deps.requireAuth, bodyLimit: 16 * 1024 }, async (req, reply) => {
    const { groupId, messageId } = req.params as { groupId: string; messageId: string };
    if (!isValidDocId(groupId) || !isValidDocId(messageId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid groupId or messageId' });
    }
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });

    const exRes = await deps.db.query(
      'SELECT * FROM group_messages WHERE group_id = $1 AND id = $2',
      [groupId, messageId],
    );
    const existing = exRes.rows[0];
    if (!existing) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Message not found' });

    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['text', 'mentions', 'deleteForEveryone', 'deleteForMe', 'reaction'])) {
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

    if (b.text !== undefined || b.mentions !== undefined) {
      if (!isSender) return reply.code(403).send({ ok: false, code: 'not_sender', error: 'Only sender can edit message' });
      if (String(existing.msg_type) !== 'text') {
        return reply.code(400).send({ ok: false, code: 'not_editable', error: 'Only text messages can be edited' });
      }
      if (Boolean(existing.deleted_for_everyone)) {
        return reply.code(409).send({ ok: false, code: 'message_deleted', error: 'Cannot edit deleted message' });
      }
      if (ageMs > APP_LIMITS.editWindowMs) {
        return reply.code(403).send({ ok: false, code: 'edit_window_expired', error: 'Edit window expired (1 hour)' });
      }
      if (b.text !== undefined) {
        if (typeof b.text !== 'string' || b.text.length > APP_LIMITS.maxPlaintextLength) {
          return reply.code(400).send({ ok: false, code: 'invalid_text', error: 'Invalid text' });
        }
        pushSet('text', b.text.trim());
      }
      if (b.mentions !== undefined) {
        if (!Array.isArray(b.mentions)) {
          return reply.code(400).send({ ok: false, code: 'invalid_mentions', error: 'mentions must be an array' });
        }
        pushSet(
          'mentions',
          JSON.stringify(Array.from(new Set(b.mentions.filter(isValidPhoneHash))).slice(0, MAX_GROUP_MENTIONS)),
        );
      }
      sets.push('edited_at = NOW()');
    }

    if (b.deleteForEveryone !== undefined && typeof b.deleteForEveryone !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'deleteForEveryone must be boolean' });
    }
    if (b.deleteForMe !== undefined && typeof b.deleteForMe !== 'boolean') {
      return reply.code(400).send({ ok: false, code: 'invalid_field', error: 'deleteForMe must be boolean' });
    }

    if (b.deleteForEveryone === true) {
      if (!isSender && !authInfo.info.isAdmin) {
        return reply.code(403).send({ ok: false, code: 'not_authorized', error: 'Only sender or admin can delete for everyone' });
      }
      if (String(existing.msg_type) === 'system') {
        return reply.code(403).send({ ok: false, code: 'system_message_immutable', error: 'Cannot delete system message' });
      }
      pushSet('text', '');
      sets.push('media_id = NULL', 'media_data = NULL', 'media_meta = NULL');
      pushSet('deleted_for_everyone', true);
    }

    if (b.deleteForMe === true) {
      const current = new Set<string>(Array.isArray(existing.deleted_for) ? existing.deleted_for : []);
      current.add(req.auth!.accountId);
      pushSet('deleted_for', JSON.stringify(Array.from(current).slice(0, APP_LIMITS.maxGroupMembers)));
    }

    if (b.reaction !== undefined) {
      const reactions = isPlainObject(existing.reactions) ? { ...existing.reactions } : {};
      if (b.reaction === null || b.reaction === '') {
        delete reactions[req.auth!.accountId];
      } else {
        const cleaned = sanitizeText(b.reaction, 16);
        if (!cleaned) return reply.code(400).send({ ok: false, code: 'invalid_reaction', error: 'Invalid reaction' });
        reactions[req.auth!.accountId] = cleaned;
      }
      pushSet('reactions', JSON.stringify(reactions));
    }

    if (sets.length === 1) {
      return reply.send({ ok: true, message: mapGroupMsg(existing) });
    }

    values.push(groupId, messageId);
    const updatedRes = await deps.db.query(
      `UPDATE group_messages SET ${sets.join(', ')}
       WHERE group_id = $${values.length - 1} AND id = $${values.length}
       RETURNING *`,
      values,
    );
    const message = mapGroupMsg(updatedRes.rows[0]);
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.updated', { message });
    return reply.send({ ok: true, message });
  });

  // Create join request directly by groupId (requires active invite code matching group's inviteCode)
  app.post('/api/groups/:groupId/join-requests', { preHandler: deps.requireAuth, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['inviteCode'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Only inviteCode is allowed' });
    }
    const cleanCode = typeof req.body.inviteCode === 'string' ? normalizeInviteCode(req.body.inviteCode) : '';
    if (!INVITE_CODE_RE.test(cleanCode)) {
      return reply.code(400).send({ ok: false, code: 'invalid_invite_code', error: 'Invalid inviteCode' });
    }

    const gRes = await deps.db.query<{ invite_code: string | null; invite_enabled: boolean }>(
      'SELECT invite_code, invite_enabled FROM groups WHERE id = $1',
      [groupId],
    );
    const g = gRes.rows[0];
    if (!g) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!g.invite_enabled || g.invite_code !== cleanCode) {
      return reply.code(403).send({ ok: false, code: 'invalid_invite_code', error: 'Invite code disabled or mismatched' });
    }

    const userHash = req.auth!.accountId;
    const memberRes = await deps.db.query(
      'SELECT 1 FROM group_members WHERE group_id = $1 AND phone_hash = $2',
      [groupId, userHash],
    );
    if (memberRes.rows[0]) {
      return reply.code(409).send({ ok: false, code: 'already_member', error: 'Already a member of this group' });
    }

    const userName = await getDisplayName(deps.db, userHash);
    const reqId = `jr_${userHash.slice(0, 16)}`;
    const ins = await deps.db.query(
      `INSERT INTO group_join_requests (id, group_id, requester_hash, requester_name, invite_code, status)
       VALUES ($1,$2,$3,$4,$5,'pending')
       ON CONFLICT (group_id, id) DO NOTHING
       RETURNING *`,
      [reqId, groupId, userHash, userName, cleanCode],
    );
    const row = ins.rows[0] ?? (await deps.db.query('SELECT * FROM group_join_requests WHERE group_id = $1 AND id = $2', [groupId, reqId])).rows[0];
    const request = mapJoinRequestRow(row);
    if (ins.rows[0]) {
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.join_request.created', { request });
    }
    return reply.code(ins.rows[0] ? 201 : 200).send({ ok: true, duplicate: !ins.rows[0], request });
  });

  // List join requests (admins only)
  app.get('/api/groups/:groupId/join-requests', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember || !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can view join requests' });
    }
    const res = await deps.db.query(
      'SELECT * FROM group_join_requests WHERE group_id = $1 ORDER BY created_at DESC LIMIT 100',
      [groupId],
    );
    return reply.send({ ok: true, requests: res.rows.map(mapJoinRequestRow) });
  });

  // Approve pending join request (admin only, transactional & idempotent)
  app.post('/api/groups/:groupId/join-requests/:requestId/approve', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId, requestId } = req.params as { groupId: string; requestId: string };
    if (!isValidDocId(groupId) || !isValidDocId(requestId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid groupId or requestId' });
    }
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember || !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can approve join requests' });
    }
    const actorName = await getDisplayName(deps.db, req.auth!.accountId);

    const outcome = await deps.db.withTransaction(async (client) => {
      const rqRes = await client.query(
        'SELECT * FROM group_join_requests WHERE group_id = $1 AND id = $2 FOR UPDATE',
        [groupId, requestId],
      );
      const rq = rqRes.rows[0];
      if (!rq) return { notFound: true as const };
      if (String(rq.status) !== 'pending') return { alreadyReviewed: true as const, status: rq.status, row: rq };

      const cntRes = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM group_members WHERE group_id = $1',
        [groupId],
      );
      if ((cntRes.rows[0]?.cnt ?? 0) >= APP_LIMITS.maxGroupMembers) {
        return { full: true as const };
      }

      const requesterHash = String(rq.requester_hash).trim();
      const requesterName = String(rq.requester_name);
      const upd = await client.query(
        `UPDATE group_join_requests
         SET status = 'approved',
             reviewed_by_hash = $3,
             reviewed_by_name = $4,
             reviewed_at = NOW()
         WHERE group_id = $1 AND id = $2
         RETURNING *`,
        [groupId, requestId, req.auth!.accountId, actorName],
      );
      await client.query(
        `INSERT INTO group_members (group_id, phone_hash, display_name, is_admin)
         VALUES ($1,$2,$3,FALSE) ON CONFLICT (group_id, phone_hash) DO NOTHING`,
        [groupId, requesterHash, requesterName],
      );
      const { systemMessage, auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: 'join_request_approved',
        actorHash: req.auth!.accountId,
        actorName,
        targetHash: requesterHash,
        targetName: requesterName,
        summary: `وافق ${actorName} على انضمام ${requesterName}`,
        emitSystemMessage: true,
        updateGroupPreview: true,
      });
      return { approved: true as const, requesterHash, row: upd.rows[0], systemMessage, auditEntry };
    });

    if ('notFound' in outcome) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Join request not found' });
    if ('full' in outcome) return reply.code(409).send({ ok: false, code: 'group_full', error: 'Group reached maximum 50 members' });
    if ('alreadyReviewed' in outcome) {
      return reply.code(409).send({
        ok: false,
        code: 'already_reviewed',
        error: `Join request already ${outcome.status}`,
        request: mapJoinRequestRow(outcome.row),
      });
    }

    const request = mapJoinRequestRow(outcome.row);
    const group = await loadGroupWithMembers(deps.db, groupId);
    deps.wsHub.emitToAccount(outcome.requesterHash, 'group.created', { group });
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.join_request.updated', { request });
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.updated', { group });
    if (outcome.systemMessage) {
      deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.message.created', { message: outcome.systemMessage });
    }
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: outcome.auditEntry });
    return reply.send({ ok: true, request, group });
  });

  // Reject pending join request (admin only, transactional & idempotent)
  app.post('/api/groups/:groupId/join-requests/:requestId/reject', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId, requestId } = req.params as { groupId: string; requestId: string };
    if (!isValidDocId(groupId) || !isValidDocId(requestId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid groupId or requestId' });
    }
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember || !authInfo.info.isAdmin) {
      return reply.code(403).send({ ok: false, code: 'admin_required', error: 'Only admins can reject join requests' });
    }
    const actorName = await getDisplayName(deps.db, req.auth!.accountId);

    const outcome = await deps.db.withTransaction(async (client) => {
      const rqRes = await client.query(
        'SELECT * FROM group_join_requests WHERE group_id = $1 AND id = $2 FOR UPDATE',
        [groupId, requestId],
      );
      const rq = rqRes.rows[0];
      if (!rq) return { notFound: true as const };
      if (String(rq.status) !== 'pending') return { alreadyReviewed: true as const, status: rq.status, row: rq };

      const requesterHash = String(rq.requester_hash).trim();
      const requesterName = String(rq.requester_name);
      const upd = await client.query(
        `UPDATE group_join_requests
         SET status = 'rejected',
             reviewed_by_hash = $3,
             reviewed_by_name = $4,
             reviewed_at = NOW()
         WHERE group_id = $1 AND id = $2
         RETURNING *`,
        [groupId, requestId, req.auth!.accountId, actorName],
      );
      const { auditEntry } = await appendAuditAndOptionalSystemMessage(client, {
        groupId,
        action: 'join_request_rejected',
        actorHash: req.auth!.accountId,
        actorName,
        targetHash: requesterHash,
        targetName: requesterName,
        summary: `رفض ${actorName} طلب انضمام ${requesterName}`,
      });
      return { rejected: true as const, row: upd.rows[0], auditEntry };
    });

    if ('notFound' in outcome) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Join request not found' });
    if ('alreadyReviewed' in outcome) {
      return reply.code(409).send({
        ok: false,
        code: 'already_reviewed',
        error: `Join request already ${outcome.status}`,
        request: mapJoinRequestRow(outcome.row),
      });
    }

    const request = mapJoinRequestRow(outcome.row);
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.join_request.updated', { request });
    deps.wsHub.broadcastToRoom(`group:${groupId}`, 'group.audit.created', { entry: outcome.auditEntry });
    return reply.send({ ok: true, request });
  });

  // Immutable append-only audit log read (members only)
  app.get('/api/groups/:groupId/audit-log', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { groupId } = req.params as { groupId: string };
    if (!isValidDocId(groupId)) return reply.code(400).send({ ok: false, code: 'invalid_group_id', error: 'Invalid groupId' });
    const authInfo = await getGroupAuthInfo(deps.db, groupId, req.auth!.accountId);
    if (!authInfo.exists) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Group not found' });
    if (!authInfo.info.isMember) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Not a group member' });
    }
    const res = await deps.db.query(
      'SELECT * FROM group_audit_log WHERE group_id = $1 ORDER BY created_at DESC LIMIT 100',
      [groupId],
    );
    return reply.send({ ok: true, entries: res.rows.map(mapAuditRow) });
  });
}
