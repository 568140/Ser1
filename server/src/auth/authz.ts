import type { Database } from '../db/pool.js';
import type { MediaScope } from '../storage/localMediaStore.js';

export interface ConversationAuthInfo {
  id: string;
  isSelf: boolean;
  members: string[];
  blockedBy: string[];
  aPhoneHash: string;
  bPhoneHash: string;
}

export interface GroupAuthInfo {
  id: string;
  createdByHash: string;
  isMember: boolean;
  isAdmin: boolean;
  onlyAdminsSend: boolean;
  onlyAdminsEditInfo: boolean;
  onlyAdminsAddMembers: boolean;
  requireJoinApproval: boolean;
  onlyAdminsPin: boolean;
}

export async function getConversationAuthInfo(
  db: Database,
  convId: string,
  accountId: string,
): Promise<{ exists: false } | { exists: true; isMember: boolean; info: ConversationAuthInfo }> {
  const res = await db.query<{
    id: string;
    is_self: boolean;
    a_phone_hash: string;
    b_phone_hash: string;
    blocked_by: string[];
    is_member: boolean;
  }>(
    `
    SELECT
      c.id,
      c.is_self,
      c.a_phone_hash,
      c.b_phone_hash,
      c.blocked_by,
      EXISTS (
        SELECT 1 FROM conversation_members cm
        WHERE cm.conv_id = c.id AND cm.phone_hash = $2
      ) AS is_member
    FROM conversations c
    WHERE c.id = $1
    `,
    [convId, accountId],
  );

  const row = res.rows[0];
  if (!row) return { exists: false };

  const a = row.a_phone_hash.trim();
  const b = row.b_phone_hash.trim();
  const members = row.is_self ? [a] : Array.from(new Set([a, b]));
  const blockedBy = Array.isArray(row.blocked_by) ? row.blocked_by : [];

  return {
    exists: true,
    isMember: Boolean(row.is_member),
    info: {
      id: row.id,
      isSelf: row.is_self,
      members,
      blockedBy,
      aPhoneHash: a,
      bPhoneHash: b,
    },
  };
}

export async function getGroupAuthInfo(
  db: Database,
  groupId: string,
  accountId: string,
): Promise<{ exists: false } | { exists: true; info: GroupAuthInfo }> {
  const res = await db.query<{
    id: string;
    created_by_hash: string;
    only_admins_send: boolean;
    only_admins_edit_info: boolean;
    only_admins_add_members: boolean;
    require_join_approval: boolean;
    only_admins_pin: boolean;
    is_member: boolean;
    is_admin: boolean;
  }>(
    `
    SELECT
      g.id,
      g.created_by_hash,
      g.only_admins_send,
      g.only_admins_edit_info,
      g.only_admins_add_members,
      g.require_join_approval,
      g.only_admins_pin,
      (gm.phone_hash IS NOT NULL) AS is_member,
      COALESCE(gm.is_admin, FALSE) AS is_admin
    FROM groups g
    LEFT JOIN group_members gm
      ON gm.group_id = g.id AND gm.phone_hash = $2
    WHERE g.id = $1
    `,
    [groupId, accountId],
  );

  const row = res.rows[0];
  if (!row) return { exists: false };

  return {
    exists: true,
    info: {
      id: row.id,
      createdByHash: row.created_by_hash.trim(),
      isMember: Boolean(row.is_member),
      isAdmin: Boolean(row.is_admin),
      onlyAdminsSend: Boolean(row.only_admins_send),
      onlyAdminsEditInfo: Boolean(row.only_admins_edit_info),
      onlyAdminsAddMembers: Boolean(row.only_admins_add_members),
      requireJoinApproval: Boolean(row.require_join_approval),
      onlyAdminsPin: Boolean(row.only_admins_pin),
    },
  };
}

export function canViewStatusRow(
  status: {
    author_hash: string;
    privacy_mode: string;
    allowed_hashes: string[] | null;
    excluded_hashes: string[] | null;
    expires_at: Date | string;
  },
  viewerHash: string,
  nowMs: number = Date.now(),
): boolean {
  const expiresMs = new Date(status.expires_at).getTime();
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return false;
  }
  const author = status.author_hash.trim();
  if (author === viewerHash) return true;

  const allowed = Array.isArray(status.allowed_hashes) ? status.allowed_hashes : [];
  const excluded = Array.isArray(status.excluded_hashes) ? status.excluded_hashes : [];

  if (status.privacy_mode === 'only') {
    return allowed.includes(viewerHash);
  }
  if (status.privacy_mode === 'except') {
    return !excluded.includes(viewerHash);
  }
  // 'contacts' mode: viewer must not be excluded. (If an explicit snapshot was stored in allowed_hashes, honor it.)
  if (excluded.includes(viewerHash)) return false;
  if (allowed.length > 0) return allowed.includes(viewerHash);
  return true;
}

export async function canUploadMediaToScope(
  db: Database,
  accountId: string,
  scope: MediaScope,
  scopeId: string,
): Promise<{ allowed: boolean; statusCode: number; code: string; message: string }> {
  if (scope === 'avatar') {
    if (scopeId === accountId) return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
    // Group/channel avatar upload permitted only for admins/owners.
    const grp = await getGroupAuthInfo(db, scopeId, accountId);
    if (grp.exists) {
      if (!grp.info.isMember) {
        return { allowed: false, statusCode: 403, code: 'forbidden', message: 'Not a group member' };
      }
      if (grp.info.onlyAdminsEditInfo && !grp.info.isAdmin) {
        return { allowed: false, statusCode: 403, code: 'admin_required', message: 'Only admins can edit group avatar' };
      }
      return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
    }
    const ch = await db.query<{ owner_hash: string }>(
      'SELECT owner_hash FROM channels WHERE id = $1',
      [scopeId],
    );
    if (ch.rows[0]?.owner_hash.trim() === accountId) {
      return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
    }
    return { allowed: false, statusCode: 403, code: 'forbidden', message: 'Not authorized to upload this avatar' };
  }

  if (scope === 'conversation') {
    const conv = await getConversationAuthInfo(db, scopeId, accountId);
    if (!conv.exists) return { allowed: false, statusCode: 404, code: 'not_found', message: 'Conversation not found' };
    if (!conv.isMember) return { allowed: false, statusCode: 403, code: 'forbidden', message: 'Not a conversation member' };
    if (conv.info.blockedBy.length > 0 && !conv.info.isSelf) {
      return { allowed: false, statusCode: 403, code: 'conversation_blocked', message: 'Conversation is blocked' };
    }
    return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
  }

  if (scope === 'group') {
    const grp = await getGroupAuthInfo(db, scopeId, accountId);
    if (!grp.exists) return { allowed: false, statusCode: 404, code: 'not_found', message: 'Group not found' };
    if (!grp.info.isMember) return { allowed: false, statusCode: 403, code: 'forbidden', message: 'Not a group member' };
    if (grp.info.onlyAdminsSend && !grp.info.isAdmin) {
      return { allowed: false, statusCode: 403, code: 'admin_required', message: 'Only admins can post in this group' };
    }
    return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
  }

  if (scope === 'status') {
    // Allow uploading under account's own phoneHash or an existing status owned by account.
    if (scopeId === accountId) {
      return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
    }
    const status = await db.query<{ author_hash: string }>(
      'SELECT author_hash FROM statuses WHERE id = $1',
      [scopeId],
    );
    if (status.rows[0]?.author_hash.trim() === accountId) {
      return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
    }
    return { allowed: false, statusCode: 403, code: 'forbidden', message: 'Not authorized to upload status media' };
  }

  // channel
  const ch = await db.query<{ owner_hash: string }>(
    'SELECT owner_hash FROM channels WHERE id = $1',
    [scopeId],
  );
  if (!ch.rows[0]) return { allowed: false, statusCode: 404, code: 'not_found', message: 'Channel not found' };
  if (ch.rows[0].owner_hash.trim() !== accountId) {
    return { allowed: false, statusCode: 403, code: 'owner_required', message: 'Only channel owner can upload media' };
  }
  return { allowed: true, statusCode: 200, code: 'ok', message: 'ok' };
}

export async function canReadMediaObject(
  db: Database,
  accountId: string,
  media: {
    id: string;
    owner_hash: string;
    scope: MediaScope;
    scope_id: string;
    expires_at: Date | string | null;
  },
): Promise<boolean> {
  if (media.expires_at && new Date(media.expires_at).getTime() <= Date.now()) {
    return false;
  }
  if (media.owner_hash.trim() === accountId) return true;

  if (media.scope === 'avatar') {
    return true;
  }

  if (media.scope === 'conversation') {
    const conv = await getConversationAuthInfo(db, media.scope_id, accountId);
    return conv.exists && conv.isMember;
  }

  if (media.scope === 'group') {
    const grp = await getGroupAuthInfo(db, media.scope_id, accountId);
    return grp.exists && grp.info.isMember;
  }

  if (media.scope === 'status') {
    const st = await db.query<{
      author_hash: string;
      privacy_mode: string;
      allowed_hashes: string[] | null;
      excluded_hashes: string[] | null;
      expires_at: Date;
    }>(
      `SELECT author_hash, privacy_mode, allowed_hashes, excluded_hashes, expires_at
       FROM statuses
       WHERE media_id = $1 OR id = $2
       LIMIT 1`,
      [media.id, media.scope_id],
    );
    const row = st.rows[0];
    if (!row) return false;
    return canViewStatusRow(row, accountId);
  }

  // channel media: visible to authenticated users (public broadcast channels)
  const ch = await db.query<{ id: string }>('SELECT id FROM channels WHERE id = $1', [media.scope_id]);
  return Boolean(ch.rows[0]);
}

/**
 * Verifies sender authorization for push notification dispatch using PostgreSQL directly
 * (replaces api/_lib/firestoreAuthz.ts).
 */
export async function authorizePushDispatch(
  db: Database,
  params: {
    senderAccountId: string;
    targetKind: 'direct' | 'group' | 'call';
    targetId: string;
    recipientIds: string[];
  },
): Promise<{ ok: true; allowedRecipients: string[] } | { ok: false; statusCode: 403 | 404; code: string; message: string }> {
  const unique = Array.from(new Set(params.recipientIds));

  if (params.targetKind === 'group') {
    const grp = await getGroupAuthInfo(db, params.targetId, params.senderAccountId);
    if (!grp.exists) {
      return { ok: false, statusCode: 404, code: 'group_not_found', message: 'Group not found' };
    }
    if (!grp.info.isMember) {
      return { ok: false, statusCode: 403, code: 'not_group_member', message: 'Sender is not a group member' };
    }
    if (grp.info.onlyAdminsSend && !grp.info.isAdmin) {
      return { ok: false, statusCode: 403, code: 'admin_only_group', message: 'Only admins can send notifications in this group' };
    }
    const membersRes = await db.query<{ phone_hash: string }>(
      'SELECT phone_hash FROM group_members WHERE group_id = $1',
      [params.targetId],
    );
    const memberSet = new Set(membersRes.rows.map((r) => r.phone_hash.trim()));
    const allowedRecipients = unique.filter((id) => memberSet.has(id));
    if (allowedRecipients.length === 0) {
      return { ok: false, statusCode: 403, code: 'no_valid_recipients', message: 'No recipients belong to the group' };
    }
    return { ok: true, allowedRecipients };
  }

  // direct or call
  let convId = params.targetId;
  if (params.targetKind === 'call') {
    const callRes = await db.query<{ conv_id: string }>(
      'SELECT conv_id FROM calls WHERE id = $1 LIMIT 1',
      [params.targetId],
    );
    if (!callRes.rows[0]) {
      return { ok: false, statusCode: 404, code: 'call_not_found', message: 'Call not found' };
    }
    convId = callRes.rows[0].conv_id;
  }

  const conv = await getConversationAuthInfo(db, convId, params.senderAccountId);
  if (!conv.exists) {
    return { ok: false, statusCode: 404, code: 'conversation_not_found', message: 'Conversation not found' };
  }
  if (!conv.isMember) {
    return { ok: false, statusCode: 403, code: 'not_conversation_member', message: 'Sender is not a member of this conversation' };
  }
  if (conv.info.blockedBy.length > 0 && !conv.info.isSelf) {
    return { ok: false, statusCode: 403, code: 'conversation_blocked', message: 'Conversation is blocked' };
  }
  const memberSet = new Set(conv.info.members);
  const allowedRecipients = unique.filter((id) => memberSet.has(id));
  if (allowedRecipients.length === 0) {
    return { ok: false, statusCode: 403, code: 'no_valid_recipients', message: 'No recipients belong to this conversation' };
  }
  return { ok: true, allowedRecipients };
}
