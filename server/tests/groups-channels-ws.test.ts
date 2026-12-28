import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import type { QueryResult, QueryResultRow } from 'pg';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createMemoryRateLimiter } from '../src/auth/rateLimit.js';
import { LocalMediaStore } from '../src/storage/localMediaStore.js';
import { signHs256SessionToken } from '../src/auth/crypto.js';
import type { Database, DbExecutor } from '../src/db/pool.js';
import type { WsClientContext, WsSocketLike } from '../src/ws/hub.js';

type Row = Record<string, unknown>;

interface MockStore {
  phones: Map<string, { phone_hash: string; display_name: string; avatar_data_url: string | null }>;
  convs: Map<string, { id: string; a: string; b: string; isSelf: boolean; blockedBy: string[] }>;
  calls: Map<string, Row>;
  groups: Map<string, Row>;
  groupMembers: Map<string, Map<string, { phone_hash: string; display_name: string; is_admin: boolean; last_read_at: Date | null }>>;
  groupMessages: Map<string, Row>;
  joinRequests: Map<string, Row>;
  auditLog: Row[];
  channels: Map<string, Row>;
  channelFollowers: Map<string, Set<string>>;
  channelPosts: Map<string, Row>;
  statuses: Map<string, Row>;
  statusMeta: Map<string, { viewed_map: Record<string, number>; updated_at: Date }>;
  seqCounter: number;
}

function createFullMockDb(): { db: Database; store: MockStore } {
  const store: MockStore = {
    phones: new Map(),
    convs: new Map(),
    calls: new Map(),
    groups: new Map(),
    groupMembers: new Map(),
    groupMessages: new Map(),
    joinRequests: new Map(),
    auditLog: [],
    channels: new Map(),
    channelFollowers: new Map(),
    channelPosts: new Map(),
    statuses: new Map(),
    statusMeta: new Map(),
    seqCounter: 0,
  };

  function applyDynamicUpdates(target: Row, setClause: string, values: unknown[]) {
    const assignments = setClause.split(/,(?![^(]*\))/).map((s) => s.trim());
    for (const part of assignments) {
      if (part === 'updated_at = NOW()') {
        target.updated_at = new Date();
        continue;
      }
      if (part === 'last_message_at = NOW()') {
        target.last_message_at = new Date();
        continue;
      }
      if (part === 'edited_at = NOW()') {
        target.edited_at = new Date();
        continue;
      }
      if (part === 'media_id = NULL') {
        target.media_id = null;
        continue;
      }
      if (part === 'media_data = NULL') {
        target.media_data = null;
        continue;
      }
      if (part === 'media_meta = NULL') {
        target.media_meta = null;
        continue;
      }
      const typingSet = part.match(/^typing_map = jsonb_set\(COALESCE\(typing_map, '\{\}'::jsonb\), ARRAY\[\$(\d+)::text\], to_jsonb\(\$(\d+)::bigint\), TRUE\)$/);
      if (typingSet) {
        const cur = { ...((target.typing_map as Record<string, number>) ?? {}) };
        cur[String(values[Number(typingSet[1]) - 1])] = Number(values[Number(typingSet[2]) - 1]);
        target.typing_map = cur;
        continue;
      }
      const typingDel = part.match(/^typing_map = COALESCE\(typing_map, '\{\}'::jsonb\) - \$(\d+)::text$/);
      if (typingDel) {
        const cur = { ...((target.typing_map as Record<string, number>) ?? {}) };
        delete cur[String(values[Number(typingDel[1]) - 1])];
        target.typing_map = cur;
        continue;
      }
      const recSet = part.match(/^recording_map = jsonb_set\(COALESCE\(recording_map, '\{\}'::jsonb\), ARRAY\[\$(\d+)::text\], to_jsonb\(\$(\d+)::bigint\), TRUE\)$/);
      if (recSet) {
        const cur = { ...((target.recording_map as Record<string, number>) ?? {}) };
        cur[String(values[Number(recSet[1]) - 1])] = Number(values[Number(recSet[2]) - 1]);
        target.recording_map = cur;
        continue;
      }
      const recDel = part.match(/^recording_map = COALESCE\(recording_map, '\{\}'::jsonb\) - \$(\d+)::text$/);
      if (recDel) {
        const cur = { ...((target.recording_map as Record<string, number>) ?? {}) };
        delete cur[String(values[Number(recDel[1]) - 1])];
        target.recording_map = cur;
        continue;
      }
      const simple = part.match(/^([a-z_]+) = \$(\d+)$/);
      if (simple) {
        const col = simple[1];
        const raw = values[Number(simple[2]) - 1];
        if (
          col === 'pinned_message_ids' ||
          col === 'reactions' ||
          col === 'mentions' ||
          col === 'deleted_for'
        ) {
          target[col] = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } else {
          target[col] = raw;
        }
      }
    }
  }

  const executor: DbExecutor = {
    async query<R extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<QueryResult<R>> {
      const sql = text.replace(/\s+/g, ' ').trim();
      const empty = { rows: [] as R[], rowCount: 0, command: '', oid: 0, fields: [] };
      const res = (rows: unknown[], rowCount = rows.length): QueryResult<R> => ({
        ...empty,
        rows: rows as R[],
        rowCount,
      });

      if (sql === 'SELECT 1 AS ok') return res([{ ok: 1 }]);
      if (sql.startsWith('SELECT revoked FROM phone_sessions')) return res([{ revoked: false }]);

      // Phones
      if (sql.startsWith('SELECT display_name FROM phones WHERE phone_hash = $1')) {
        const p = store.phones.get(String(values[0]));
        return p ? res([{ display_name: p.display_name }]) : empty;
      }
      if (sql.startsWith('SELECT display_name, avatar_data_url FROM phones WHERE phone_hash = $1')) {
        const p = store.phones.get(String(values[0]));
        return p ? res([{ display_name: p.display_name, avatar_data_url: p.avatar_data_url }]) : empty;
      }
      if (sql.startsWith('SELECT phone_hash, display_name FROM phones WHERE phone_hash = ANY')) {
        const hashes = (values[0] as string[]) ?? [];
        const rows = hashes.map((h) => store.phones.get(h)).filter(Boolean);
        return res(rows);
      }

      // Conversations & Calls auth checks
      if (sql.includes('FROM conversations c WHERE c.id = $1')) {
        const [convId, accountId] = values;
        const c = store.convs.get(String(convId));
        if (!c) return empty;
        const isMember = c.a === accountId || c.b === accountId;
        return res([{ id: c.id, is_self: c.isSelf, a_phone_hash: c.a, b_phone_hash: c.b, blocked_by: c.blockedBy, is_member: isMember }]);
      }
      if (sql.startsWith('SELECT caller_hash, callee_hash FROM calls WHERE conv_id = $1 AND id = $2')) {
        const c = store.calls.get(`${values[0]}:${values[1]}`);
        return c ? res([{ caller_hash: c.caller_hash, callee_hash: c.callee_hash }]) : empty;
      }
      if (sql.startsWith('SELECT * FROM calls WHERE conv_id = $1 AND id = $2')) {
        const c = store.calls.get(`${values[0]}:${values[1]}`);
        return c ? res([c]) : empty;
      }

      // Status meta
      if (sql.startsWith('INSERT INTO phone_status_meta')) {
        const now = new Date();
        store.statusMeta.set(String(values[0]), { viewed_map: JSON.parse(String(values[1])), updated_at: now });
        return res([{ updated_at: now }]);
      }

      // Statuses
      if (sql.startsWith('SELECT author_hash, privacy_mode, allowed_hashes, excluded_hashes, expires_at FROM statuses WHERE id = $1')) {
        const st = store.statuses.get(String(values[0]));
        return st ? res([st]) : empty;
      }

      // Group authz
      if (sql.includes('FROM groups g LEFT JOIN group_members gm')) {
        const [groupId, accountId] = values;
        const g = store.groups.get(String(groupId));
        if (!g) return empty;
        const m = store.groupMembers.get(String(groupId))?.get(String(accountId));
        return res([{
          id: g.id,
          created_by_hash: g.created_by_hash,
          only_admins_send: g.only_admins_send,
          only_admins_edit_info: g.only_admins_edit_info,
          only_admins_add_members: g.only_admins_add_members,
          require_join_approval: g.require_join_approval,
          only_admins_pin: g.only_admins_pin,
          is_member: Boolean(m),
          is_admin: Boolean(m?.is_admin),
        }]);
      }

      // Groups CRUD & queries
      if (sql.startsWith('SELECT id, name, description, avatar_data_url, avatar_media_id, require_join_approval, invite_enabled,')) {
        const code = String(values[0]);
        const g = Array.from(store.groups.values()).find((x) => x.invite_code === code && x.invite_enabled === true);
        if (!g) return empty;
        const memberCount = store.groupMembers.get(String(g.id))?.size ?? 0;
        return res([{ ...g, member_count: memberCount }]);
      }
      if (sql.startsWith('SELECT id, name, require_join_approval, invite_enabled FROM groups WHERE invite_code = $1')) {
        const code = String(values[0]);
        const g = Array.from(store.groups.values()).find((x) => x.invite_code === code);
        return g ? res([g]) : empty;
      }
      if (sql.startsWith('SELECT invite_code, invite_enabled FROM groups WHERE id = $1')) {
        const g = store.groups.get(String(values[0]));
        return g ? res([{ invite_code: g.invite_code, invite_enabled: g.invite_enabled }]) : empty;
      }
      if (sql.startsWith('SELECT pinned_message_ids FROM groups WHERE id = $1')) {
        const g = store.groups.get(String(values[0]));
        return g ? res([{ pinned_message_ids: g.pinned_message_ids }]) : empty;
      }
      if (sql.startsWith('SELECT * FROM groups WHERE id = $1')) {
        const g = store.groups.get(String(values[0]));
        return g ? res([g]) : empty;
      }
      if (sql.startsWith('INSERT INTO groups (')) {
        const [id, name, description, avatar_data_url, avatar_media_id, invite_code, owner, ownerName] = values;
        if (store.groups.has(String(id))) return empty;
        const now = new Date();
        store.groups.set(String(id), {
          id,
          name,
          description,
          avatar_data_url,
          avatar_media_id,
          only_admins_send: false,
          only_admins_edit_info: true,
          only_admins_add_members: true,
          require_join_approval: false,
          only_admins_pin: true,
          pinned_message_ids: [],
          invite_code,
          invite_enabled: false,
          last_sender_hash: owner,
          last_sender_name: ownerName,
          last_preview: null,
          last_message_at: now,
          typing_map: {},
          recording_map: {},
          created_by_hash: owner,
          created_at: now,
          updated_at: now,
        });
        store.groupMembers.set(String(id), new Map());
        return res([{ id }]);
      }
      if (sql.startsWith('UPDATE groups SET last_sender_hash = $2')) {
        const g = store.groups.get(String(values[0]));
        if (!g) return empty;
        g.last_sender_hash = values[1];
        g.last_sender_name = values[2];
        g.last_preview = values[3];
        g.last_message_at = new Date();
        g.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith("UPDATE groups SET pinned_message_ids = '[]'::jsonb")) {
        const g = store.groups.get(String(values[0]));
        if (!g) return empty;
        g.pinned_message_ids = [];
        g.last_preview = 'تم مسح الرسائل';
        g.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE groups SET typing_map = jsonb_set') || sql.startsWith('UPDATE groups SET recording_map = jsonb_set')) {
        const col = sql.includes('typing_map') ? 'typing_map' : 'recording_map';
        const g = store.groups.get(String(values[0]));
        if (!g) return empty;
        const cur = { ...((g[col] as Record<string, number>) ?? {}) };
        cur[String(values[1])] = Number(values[2]);
        g[col] = cur;
        g.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE groups SET typing_map = COALESCE') || sql.startsWith('UPDATE groups SET recording_map = COALESCE')) {
        const col = sql.includes('typing_map') ? 'typing_map' : 'recording_map';
        const g = store.groups.get(String(values[0]));
        if (!g) return empty;
        const cur = { ...((g[col] as Record<string, number>) ?? {}) };
        delete cur[String(values[1])];
        g[col] = cur;
        g.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE groups SET ')) {
        const m = sql.match(/^UPDATE groups SET (.+) WHERE id = \$(\d+)$/);
        if (m) {
          const g = store.groups.get(String(values[Number(m[2]) - 1]));
          if (!g) return empty;
          applyDynamicUpdates(g, m[1], values);
          return res([g]);
        }
      }
      if (sql.startsWith('DELETE FROM groups WHERE id = $1')) {
        const id = String(values[0]);
        const ok = store.groups.delete(id);
        store.groupMembers.delete(id);
        return res([], ok ? 1 : 0);
      }

      // Group members
      if (sql.startsWith('SELECT COUNT(*)::int AS cnt FROM group_members WHERE group_id = $1')) {
        return res([{ cnt: store.groupMembers.get(String(values[0]))?.size ?? 0 }]);
      }
      if (sql.startsWith('SELECT 1 FROM group_members WHERE group_id = $1 AND phone_hash = $2')) {
        const exists = store.groupMembers.get(String(values[0]))?.has(String(values[1]));
        return exists ? res([{ '?column?': 1 }]) : empty;
      }
      if (sql.startsWith('SELECT phone_hash FROM group_members WHERE group_id = $1')) {
        const map = store.groupMembers.get(String(values[0]));
        return res(map ? Array.from(map.values()).map((m) => ({ phone_hash: m.phone_hash })) : []);
      }
      if (sql.startsWith('SELECT phone_hash, display_name, is_admin, last_read_at FROM group_members WHERE group_id = $1')) {
        const map = store.groupMembers.get(String(values[0]));
        return res(map ? Array.from(map.values()) : []);
      }
      if (sql.startsWith('SELECT display_name, is_admin FROM group_members WHERE group_id = $1 AND phone_hash = $2')) {
        const m = store.groupMembers.get(String(values[0]))?.get(String(values[1]));
        return m ? res([{ display_name: m.display_name, is_admin: m.is_admin }]) : empty;
      }
      if (sql.startsWith('INSERT INTO group_members')) {
        const [groupId, phoneHash, displayName, isAdmin] = values;
        const map = store.groupMembers.get(String(groupId));
        if (!map || map.has(String(phoneHash))) return empty;
        map.set(String(phoneHash), {
          phone_hash: String(phoneHash),
          display_name: String(displayName),
          is_admin: Boolean(isAdmin),
          last_read_at: null,
        });
        return res([{ phone_hash: phoneHash }]);
      }
      if (sql.startsWith('UPDATE group_members SET is_admin = $3')) {
        const m = store.groupMembers.get(String(values[0]))?.get(String(values[1]));
        if (!m) return empty;
        m.is_admin = Boolean(values[2]);
        return res([], 1);
      }
      if (sql.startsWith('UPDATE group_members SET last_read_at = NOW()')) {
        const m = store.groupMembers.get(String(values[0]))?.get(String(values[1]));
        if (!m) return empty;
        m.last_read_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('DELETE FROM group_members WHERE group_id = $1 AND phone_hash = $2')) {
        const map = store.groupMembers.get(String(values[0]));
        const m = map?.get(String(values[1]));
        if (!m) return empty;
        map!.delete(String(values[1]));
        return res([m], 1);
      }

      // Group audit log
      if (sql.startsWith('INSERT INTO group_audit_log')) {
        const [id, group_id, action, actor_hash, actor_name, target_hash, target_name, summary] = values;
        const entry = {
          id, group_id, action, actor_hash, actor_name, target_hash, target_name, summary,
          created_at: new Date(),
        };
        store.auditLog.push(entry);
        return res([entry]);
      }
      if (sql.startsWith('SELECT * FROM group_audit_log WHERE group_id = $1')) {
        const rows = store.auditLog.filter((e) => e.group_id === values[0]).reverse();
        return res(rows);
      }

      // Group messages
      if (sql.startsWith('INSERT INTO group_messages (id, group_id, sender_hash, sender_name, msg_type, text)')) {
        const [id, group_id, sender_hash, sender_name, msgText] = values;
        store.seqCounter += 1;
        const now = new Date();
        const row: Row = {
          id, group_id, sender_hash, sender_name, msg_type: 'system', text: msgText,
          media_id: null, media_data: null, media_meta: null, mentions: [], forwarded: false,
          reply_to: null, reactions: {}, edited_at: null, deleted_for_everyone: false,
          deleted_for: [], seq: store.seqCounter, created_at: now, updated_at: now,
        };
        store.groupMessages.set(`${group_id}:${id}`, row);
        return res([row]);
      }
      if (sql.startsWith('INSERT INTO group_messages (')) {
        const [id, group_id, sender_hash, sender_name, msg_type, msgText, media_id, media_data, media_meta, mentions, forwarded, reply_to] = values;
        const key = `${group_id}:${id}`;
        if (store.groupMessages.has(key)) return empty;
        store.seqCounter += 1;
        const now = new Date();
        const row: Row = {
          id, group_id, sender_hash, sender_name, msg_type, text: msgText,
          media_id, media_data,
          media_meta: media_meta ? JSON.parse(String(media_meta)) : null,
          mentions: mentions ? JSON.parse(String(mentions)) : [],
          forwarded: Boolean(forwarded),
          reply_to: reply_to ? JSON.parse(String(reply_to)) : null,
          reactions: {}, edited_at: null, deleted_for_everyone: false,
          deleted_for: [], seq: store.seqCounter, created_at: now, updated_at: now,
        };
        store.groupMessages.set(key, row);
        return res([row]);
      }
      if (sql.startsWith('SELECT * FROM group_messages WHERE group_id = $1 AND id = $2')) {
        const row = store.groupMessages.get(`${values[0]}:${values[1]}`);
        return row ? res([row]) : empty;
      }
      if (sql.startsWith('SELECT * FROM group_messages WHERE group_id = $1 ORDER BY created_at DESC')) {
        const rows = Array.from(store.groupMessages.values()).filter((m) => m.group_id === values[0]);
        return res(rows.reverse());
      }
      if (sql.startsWith('UPDATE group_messages SET ')) {
        const m = sql.match(/^UPDATE group_messages SET (.+) WHERE group_id = \$(\d+) AND id = \$(\d+) RETURNING \*$/);
        if (m) {
          const row = store.groupMessages.get(`${values[Number(m[2]) - 1]}:${values[Number(m[3]) - 1]}`);
          if (!row) return empty;
          applyDynamicUpdates(row, m[1], values);
          return res([row]);
        }
      }
      if (sql.startsWith('DELETE FROM group_messages WHERE group_id = $1')) {
        let count = 0;
        for (const [k, m] of Array.from(store.groupMessages.entries())) {
          if (m.group_id === values[0]) {
            store.groupMessages.delete(k);
            count += 1;
          }
        }
        return res([], count);
      }

      // Join requests
      if (sql.startsWith('INSERT INTO group_join_requests')) {
        const [id, group_id, requester_hash, requester_name, invite_code] = values;
        const key = `${group_id}:${id}`;
        if (store.joinRequests.has(key)) return empty;
        const row: Row = {
          id, group_id, requester_hash, requester_name, invite_code, status: 'pending',
          reviewed_by_hash: null, reviewed_by_name: null, created_at: new Date(), reviewed_at: null,
        };
        store.joinRequests.set(key, row);
        return res([row]);
      }
      if (sql.startsWith('SELECT * FROM group_join_requests WHERE group_id = $1 AND id = $2')) {
        const row = store.joinRequests.get(`${values[0]}:${values[1]}`);
        return row ? res([row]) : empty;
      }
      if (sql.startsWith('SELECT * FROM group_join_requests WHERE group_id = $1 ORDER BY created_at DESC')) {
        const rows = Array.from(store.joinRequests.values()).filter((r) => r.group_id === values[0]);
        return res(rows);
      }
      if (sql.startsWith('UPDATE group_join_requests SET status = ')) {
        const status = sql.includes("'approved'") ? 'approved' : 'rejected';
        const row = store.joinRequests.get(`${values[0]}:${values[1]}`);
        if (!row) return empty;
        row.status = status;
        row.reviewed_by_hash = values[2];
        row.reviewed_by_name = values[3];
        row.reviewed_at = new Date();
        return res([row]);
      }

      // Channels
      if (sql.startsWith('SELECT c.*, EXISTS') && sql.includes('WHERE c.id = $1')) {
        const c = store.channels.get(String(values[0]));
        if (!c) return empty;
        const isFollowing = store.channelFollowers.get(String(values[0]))?.has(String(values[1])) ?? false;
        return res([{ ...c, is_following: isFollowing }]);
      }
      if (sql.startsWith('SELECT c.owner_hash, EXISTS')) {
        const c = store.channels.get(String(values[0]));
        if (!c) return empty;
        const isFollowing = store.channelFollowers.get(String(values[0]))?.has(String(values[1])) ?? false;
        return res([{ owner_hash: c.owner_hash, is_following: isFollowing }]);
      }
      if (sql.startsWith('SELECT owner_hash, owner_name FROM channels WHERE id = $1')) {
        const c = store.channels.get(String(values[0]));
        return c ? res([{ owner_hash: c.owner_hash, owner_name: c.owner_name }]) : empty;
      }
      if (sql.startsWith('SELECT owner_hash FROM channels WHERE id = $1')) {
        const c = store.channels.get(String(values[0]));
        return c ? res([{ owner_hash: c.owner_hash }]) : empty;
      }
      if (sql.startsWith('SELECT id FROM channels WHERE id = $1')) {
        const c = store.channels.get(String(values[0]));
        return c ? res([{ id: c.id }]) : empty;
      }
      if (sql.startsWith('INSERT INTO channels (')) {
        const [id, name, description, avatar_data_url, avatar_media_id, owner_hash, owner_name, last_post_preview] = values;
        if (store.channels.has(String(id))) return empty;
        const now = new Date();
        const row: Row = {
          id, name, description, avatar_data_url, avatar_media_id, owner_hash, owner_name,
          follower_count: 1, last_post_preview, last_post_at: now, created_at: now, updated_at: now,
        };
        store.channels.set(String(id), row);
        store.channelFollowers.set(String(id), new Set());
        return res([row]);
      }
      if (sql.startsWith('SELECT * FROM channels WHERE id = $1')) {
        const c = store.channels.get(String(values[0]));
        return c ? res([c]) : empty;
      }
      if (sql.startsWith('UPDATE channels SET follower_count = $2')) {
        const c = store.channels.get(String(values[0]));
        if (!c) return empty;
        c.follower_count = Number(values[1]);
        c.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE channels SET last_post_preview = $2, last_post_at = NOW()')) {
        const c = store.channels.get(String(values[0]));
        if (!c) return empty;
        c.last_post_preview = values[1];
        c.last_post_at = new Date();
        c.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE channels SET last_post_preview = $2, last_post_at = $3')) {
        const c = store.channels.get(String(values[0]));
        if (!c) return empty;
        c.last_post_preview = values[1];
        c.last_post_at = values[2];
        c.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE channels SET last_post_preview = NULL')) {
        const c = store.channels.get(String(values[0]));
        if (!c) return empty;
        c.last_post_preview = null;
        c.updated_at = new Date();
        return res([], 1);
      }
      if (sql.startsWith('UPDATE channels SET ')) {
        const m = sql.match(/^UPDATE channels SET (.+) WHERE id = \$(\d+) RETURNING \*$/);
        if (m) {
          const c = store.channels.get(String(values[Number(m[2]) - 1]));
          if (!c) return empty;
          applyDynamicUpdates(c, m[1], values);
          return res([c]);
        }
      }
      if (sql.startsWith('DELETE FROM channels WHERE id = $1')) {
        const id = String(values[0]);
        const ok = store.channels.delete(id);
        store.channelFollowers.delete(id);
        for (const [k, p] of Array.from(store.channelPosts.entries())) {
          if (p.channel_id === id) store.channelPosts.delete(k);
        }
        return res([], ok ? 1 : 0);
      }

      // Channel followers
      if (sql.startsWith('SELECT 1 FROM channel_followers WHERE channel_id = $1 AND phone_hash = $2')) {
        return store.channelFollowers.get(String(values[0]))?.has(String(values[1]))
          ? res([{ '?column?': 1 }])
          : empty;
      }
      if (sql.startsWith('SELECT COUNT(*)::int AS cnt FROM channel_followers WHERE channel_id = $1')) {
        return res([{ cnt: store.channelFollowers.get(String(values[0]))?.size ?? 0 }]);
      }
      if (sql.startsWith('INSERT INTO channel_followers')) {
        let set = store.channelFollowers.get(String(values[0]));
        if (!set) {
          set = new Set();
          store.channelFollowers.set(String(values[0]), set);
        }
        const had = set.has(String(values[1]));
        set.add(String(values[1]));
        return res([], had ? 0 : 1);
      }
      if (sql.startsWith('DELETE FROM channel_followers WHERE channel_id = $1 AND phone_hash = $2')) {
        const had = store.channelFollowers.get(String(values[0]))?.delete(String(values[1])) ?? false;
        return res([], had ? 1 : 0);
      }

      // Channel posts
      if (sql.startsWith('INSERT INTO channel_posts')) {
        const [id, channel_id, author_hash, author_name, kind, postText, media_id, image_data_url] = values;
        const key = `${channel_id}:${id}`;
        if (store.channelPosts.has(key)) return empty;
        store.seqCounter += 1;
        const row: Row = {
          id, channel_id, author_hash, author_name, kind, text: postText,
          media_id, image_data_url, reactions: {}, seq: store.seqCounter, created_at: new Date(),
        };
        store.channelPosts.set(key, row);
        return res([row]);
      }
      if (sql.startsWith('SELECT * FROM channel_posts WHERE channel_id = $1 AND id = $2')) {
        const row = store.channelPosts.get(`${values[0]}:${values[1]}`);
        return row ? res([row]) : empty;
      }
      if (sql.startsWith('SELECT kind, text, created_at FROM channel_posts WHERE channel_id = $1 ORDER BY created_at DESC')) {
        const rows = Array.from(store.channelPosts.values())
          .filter((p) => p.channel_id === values[0])
          .sort((a, b) => Number(b.seq) - Number(a.seq));
        return rows[0] ? res([rows[0]]) : empty;
      }
      if (sql.startsWith('UPDATE channel_posts SET ')) {
        const m = sql.match(/^UPDATE channel_posts SET (.+) WHERE channel_id = \$(\d+) AND id = \$(\d+) RETURNING \*$/);
        if (m) {
          const row = store.channelPosts.get(`${values[Number(m[2]) - 1]}:${values[Number(m[3]) - 1]}`);
          if (!row) return empty;
          applyDynamicUpdates(row, m[1], values);
          return res([row]);
        }
      }
      if (sql.startsWith('DELETE FROM channel_posts WHERE channel_id = $1 AND id = $2')) {
        const key = `${values[0]}:${values[1]}`;
        const existed = store.channelPosts.delete(key);
        return existed ? res([{ id: values[1] }]) : empty;
      }

      return empty;
    },
  };

  const db: Database = {
    pool: null,
    query: executor.query.bind(executor),
    async withTransaction<T>(fn: (client: DbExecutor) => Promise<T>): Promise<T> {
      return fn(executor);
    },
    async healthCheck() {
      return true;
    },
    async close() {},
  };

  return { db, store };
}

function makeFakeSocket(): { socket: WsSocketLike; frames: Array<Record<string, unknown>> } {
  const frames: Array<Record<string, unknown>> = [];
  const socket: WsSocketLike = {
    readyState: 1,
    send(data: string) {
      frames.push(JSON.parse(data) as Record<string, unknown>);
    },
    ping() {},
    terminate() {},
  };
  return { socket, frames };
}

test('groups full lifecycle, RBAC, idempotency, messages, join requests, and audit log', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'calcvault-grp-test-'));
  const { db, store } = createFullMockDb();
  const owner = '1'.repeat(64);
  const member = '2'.repeat(64);
  const outsider = '3'.repeat(64);
  const newbie = '4'.repeat(64);
  store.phones.set(owner, { phone_hash: owner, display_name: 'Owner', avatar_data_url: null });
  store.phones.set(member, { phone_hash: member, display_name: 'Member', avatar_data_url: null });
  store.phones.set(outsider, { phone_hash: outsider, display_name: 'Outsider', avatar_data_url: null });
  store.phones.set(newbie, { phone_hash: newbie, display_name: 'Newbie', avatar_data_url: null });

  const config = loadConfig({
    NODE_ENV: 'test',
    PUSH_SESSION_SECRET: 'super-secret-test-signing-key-at-least-32-chars!',
    UPLOAD_DIR: tmpDir,
    LOG_LEVEL: 'silent',
  });
  const mediaStore = new LocalMediaStore(tmpDir, 1024 * 1024);
  await mediaStore.init();
  const { app, wsHub } = await buildApp({
    config,
    db,
    rateLimiter: createMemoryRateLimiter(),
    mediaStore,
    fcmSender: null,
  });

  const tok = (acct: string) =>
    signHs256SessionToken({
      accountId: acct,
      deviceId: `dev_${acct.slice(0, 8)}`,
      secret: config.sessionSecret,
      issuer: config.sessionIssuer,
      audience: config.sessionAudience,
      ttlSec: 3600,
    }).token;

  const ownerHdr = { Authorization: `Bearer ${tok(owner)}` };
  const memberHdr = { Authorization: `Bearer ${tok(member)}` };
  const outsiderHdr = { Authorization: `Bearer ${tok(outsider)}` };
  const newbieHdr = { Authorization: `Bearer ${tok(newbie)}` };

  try {
    // 1. Create group (idempotent)
    const create1 = await app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: ownerHdr,
      payload: { id: 'grp_main', name: 'Secret Team', description: 'Private room' },
    });
    assert.equal(create1.statusCode, 201);
    assert.equal(create1.json().duplicate, false);
    const inviteCode = create1.json().group.inviteCode as string;
    assert.equal(create1.json().group.onlyAdminsAddMembers, true);
    assert.equal(create1.json().group.inviteEnabled, false);

    const create2 = await app.inject({
      method: 'POST',
      url: '/api/groups',
      headers: ownerHdr,
      payload: { id: 'grp_main', name: 'Secret Team' },
    });
    assert.equal(create2.statusCode, 200);
    assert.equal(create2.json().duplicate, true);

    // 2. Add member (idempotent)
    const add1 = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/members',
      headers: ownerHdr,
      payload: { memberHash: member },
    });
    assert.equal(add1.statusCode, 201);
    assert.equal(add1.json().duplicate, false);

    const add2 = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/members',
      headers: ownerHdr,
      payload: { memberHash: member },
    });
    assert.equal(add2.statusCode, 200);
    assert.equal(add2.json().duplicate, true);

    // 3. Non-admin member cannot add, remove, clear, or update settings
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/groups/grp_main/members', headers: memberHdr, payload: { memberHash: outsider } })).statusCode,
      403,
    );
    assert.equal(
      (await app.inject({ method: 'DELETE', url: `/api/groups/grp_main/members/${owner}`, headers: memberHdr })).statusCode,
      403,
    );
    assert.equal(
      (await app.inject({ method: 'DELETE', url: '/api/groups/grp_main/messages', headers: memberHdr })).statusCode,
      403,
    );
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/groups/grp_main', headers: memberHdr, payload: { inviteEnabled: true } })).statusCode,
      403,
    );
    // Outsider gets 403 on group read & audit log
    assert.equal((await app.inject({ method: 'GET', url: '/api/groups/grp_main', headers: outsiderHdr })).statusCode, 403);
    assert.equal((await app.inject({ method: 'GET', url: '/api/groups/grp_main/audit-log', headers: outsiderHdr })).statusCode, 403);
    // Missing group returns 404 on join-requests & audit-log
    assert.equal((await app.inject({ method: 'GET', url: '/api/groups/grp_missing/join-requests', headers: ownerHdr })).statusCode, 404);
    assert.equal((await app.inject({ method: 'GET', url: '/api/groups/grp_missing/audit-log', headers: ownerHdr })).statusCode, 404);

    // 4. Owner-only promote/demote & guards
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/groups/grp_main/admins', headers: memberHdr, payload: { targetHash: member, makeAdmin: true } })).statusCode,
      403,
    );
    const promote = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/admins',
      headers: ownerHdr,
      payload: { targetHash: member, makeAdmin: true },
    });
    assert.equal(promote.statusCode, 200);
    assert.equal(promote.json().changed, true);
    assert.ok(promote.json().group.adminHashes.includes(member));

    // Repeating promote is idempotent (changed: false)
    const promoteAgain = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/admins',
      headers: ownerHdr,
      payload: { targetHash: member, makeAdmin: true },
    });
    assert.equal(promoteAgain.json().changed, false);

    // Cannot demote or remove owner; owner cannot leave
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/groups/grp_main/admins', headers: ownerHdr, payload: { targetHash: owner, makeAdmin: false } })).statusCode,
      403,
    );
    assert.equal(
      (await app.inject({ method: 'DELETE', url: `/api/groups/grp_main/members/${owner}`, headers: memberHdr })).statusCode,
      403,
    );
    assert.equal(
      (await app.inject({ method: 'POST', url: '/api/groups/grp_main/leave', headers: ownerHdr })).statusCode,
      403,
    );

    // Demote back to regular member
    const demote = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/admins',
      headers: ownerHdr,
      payload: { targetHash: member, makeAdmin: false },
    });
    assert.equal(demote.statusCode, 200);
    assert.equal(demote.json().changed, true);

    // 5. Invite disabled -> 404; enable + requireJoinApproval -> pending request + approve/reject
    assert.equal((await app.inject({ method: 'GET', url: `/api/groups/invite/${inviteCode}`, headers: outsiderHdr })).statusCode, 404);
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/groups/grp_main', headers: ownerHdr, payload: { inviteEnabled: true, requireJoinApproval: true } })).statusCode,
      200,
    );
    assert.equal((await app.inject({ method: 'GET', url: `/api/groups/invite/${inviteCode}`, headers: outsiderHdr })).statusCode, 200);

    const joinReq1 = await app.inject({
      method: 'POST',
      url: '/api/groups/join',
      headers: outsiderHdr,
      payload: { inviteCode },
    });
    assert.equal(joinReq1.statusCode, 201);
    assert.equal(joinReq1.json().status, 'pending_approval');
    const reqId1 = joinReq1.json().request.id as string;

    // Duplicate join request is idempotent
    const joinReq2 = await app.inject({
      method: 'POST',
      url: '/api/groups/join',
      headers: outsiderHdr,
      payload: { inviteCode },
    });
    assert.equal(joinReq2.statusCode, 200);
    assert.equal(joinReq2.json().duplicate, true);

    // Non-admin cannot approve or reject
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/groups/grp_main/join-requests/${reqId1}/approve`, headers: memberHdr })).statusCode,
      403,
    );

    // Owner approves outsider; re-approving returns 409 already_reviewed
    const approve1 = await app.inject({
      method: 'POST',
      url: `/api/groups/grp_main/join-requests/${reqId1}/approve`,
      headers: ownerHdr,
    });
    assert.equal(approve1.statusCode, 200);
    assert.equal(approve1.json().request.status, 'approved');
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/groups/grp_main/join-requests/${reqId1}/approve`, headers: ownerHdr })).statusCode,
      409,
    );

    // Direct join-request creation & reject for newbie
    const directReq = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/join-requests',
      headers: newbieHdr,
      payload: { inviteCode },
    });
    assert.equal(directReq.statusCode, 201);
    const reqId2 = directReq.json().request.id as string;
    const reject1 = await app.inject({
      method: 'POST',
      url: `/api/groups/grp_main/join-requests/${reqId2}/reject`,
      headers: ownerHdr,
    });
    assert.equal(reject1.statusCode, 200);
    assert.equal(reject1.json().request.status, 'rejected');
    assert.equal(
      (await app.inject({ method: 'POST', url: `/api/groups/grp_main/join-requests/${reqId2}/approve`, headers: ownerHdr })).statusCode,
      409,
    );

    // 6. Group messages: block forged system msg, edit (sender-only & 1h window), deleteForMe, reaction, deleteForEveryone
    const forgedSys = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/messages',
      headers: memberHdr,
      payload: { id: 'gm_fake_sys', msgType: 'system', text: 'forged' },
    });
    assert.equal(forgedSys.statusCode, 400);

    const msg1 = await app.inject({
      method: 'POST',
      url: '/api/groups/grp_main/messages',
      headers: memberHdr,
      payload: { id: 'gm_1', msgType: 'text', text: 'hello' },
    });
    assert.equal(msg1.statusCode, 201);

    // Owner (non-sender) cannot edit member's message
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/groups/grp_main/messages/gm_1', headers: ownerHdr, payload: { text: 'hijack' } })).statusCode,
      403,
    );
    // Sender can edit within 1 hour
    const editOk = await app.inject({
      method: 'PATCH',
      url: '/api/groups/grp_main/messages/gm_1',
      headers: memberHdr,
      payload: { text: 'hello edited' },
    });
    assert.equal(editOk.statusCode, 200);
    assert.equal(editOk.json().message.text, 'hello edited');
    assert.ok(editOk.json().message.editedAtMs);

    // React + deleteForMe (idempotent)
    const reactOk = await app.inject({
      method: 'PATCH',
      url: '/api/groups/grp_main/messages/gm_1',
      headers: ownerHdr,
      payload: { reaction: '👍', deleteForMe: true },
    });
    assert.equal(reactOk.statusCode, 200);
    assert.equal(reactOk.json().message.reactions[owner], '👍');
    assert.deepEqual(reactOk.json().message.deletedFor, [owner]);

    // Expired edit window -> 403
    store.groupMessages.get('grp_main:gm_1')!.created_at = new Date(Date.now() - 2 * 60 * 60 * 1000);
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/groups/grp_main/messages/gm_1', headers: memberHdr, payload: { text: 'too late' } })).statusCode,
      403,
    );

    // Outsider (now approved regular member) cannot delete member's message for everyone
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/groups/grp_main/messages/gm_1', headers: outsiderHdr, payload: { deleteForEveryone: true } })).statusCode,
      403,
    );
    // Admin can delete member's message for everyone
    const delEvery = await app.inject({
      method: 'PATCH',
      url: '/api/groups/grp_main/messages/gm_1',
      headers: ownerHdr,
      payload: { deleteForEveryone: true },
    });
    assert.equal(delEvery.statusCode, 200);
    assert.equal(delEvery.json().message.deletedForEveryone, true);

    // 7. Duplicate pin update does not create spurious audit log entry
    const auditBeforePin = store.auditLog.length;
    await app.inject({ method: 'PATCH', url: '/api/groups/grp_main', headers: ownerHdr, payload: { pinnedMessageIds: ['gm_1'] } });
    assert.equal(store.auditLog.length, auditBeforePin + 1);
    await app.inject({ method: 'PATCH', url: '/api/groups/grp_main', headers: ownerHdr, payload: { pinnedMessageIds: ['gm_1'] } });
    assert.equal(store.auditLog.length, auditBeforePin + 1);

    // 8. WebSocket typing/recording authz, onlyAdminsSend enforcement, and eviction on remove/leave
    const ownerWs = makeFakeSocket();
    const memberWs = makeFakeSocket();
    const outsiderWs = makeFakeSocket();
    const ownerCtx: WsClientContext = { socket: ownerWs.socket, accountId: owner, deviceId: 'd1', rooms: new Set(), isAlive: true };
    const memberCtx: WsClientContext = { socket: memberWs.socket, accountId: member, deviceId: 'd2', rooms: new Set(), isAlive: true };
    const outsiderCtx: WsClientContext = { socket: outsiderWs.socket, accountId: newbie, deviceId: 'd3', rooms: new Set(), isAlive: true };
    wsHub.registerClient(ownerCtx);
    wsHub.registerClient(memberCtx);
    wsHub.registerClient(outsiderCtx);

    await wsHub.handleClientMessage(db, ownerCtx, JSON.stringify({ op: 'subscribe', room: 'group:grp_main' }));
    await wsHub.handleClientMessage(db, memberCtx, JSON.stringify({ op: 'subscribe', room: 'group:grp_main' }));
    await wsHub.handleClientMessage(db, outsiderCtx, JSON.stringify({ op: 'subscribe', room: 'group:grp_main' }));
    assert.equal(outsiderWs.frames.at(-1)?.code, 'room_forbidden');

    // Member typing broadcasts to group
    await wsHub.handleClientMessage(db, memberCtx, JSON.stringify({ op: 'typing', room: 'group:grp_main', active: true }));
    assert.equal(ownerWs.frames.at(-1)?.type, 'group.typing');
    assert.equal((ownerWs.frames.at(-1)?.data as { active: boolean }).active, true);

    // Enable onlyAdminsSend -> non-admin typing & recording rejected
    await app.inject({ method: 'PATCH', url: '/api/groups/grp_main', headers: ownerHdr, payload: { onlyAdminsSend: true } });
    await wsHub.handleClientMessage(db, memberCtx, JSON.stringify({ op: 'recording', room: 'group:grp_main', active: true }));
    assert.equal(memberWs.frames.at(-1)?.code, 'admin_only_group');
    // Admin can still send recording indicator
    await wsHub.handleClientMessage(db, ownerCtx, JSON.stringify({ op: 'recording', room: 'group:grp_main', active: true }));
    assert.equal(memberWs.frames.at(-1)?.type, 'group.recording');

    // Removing member evicts them from WS room so future broadcasts do not reach them
    const removeRes = await app.inject({
      method: 'DELETE',
      url: `/api/groups/grp_main/members/${member}`,
      headers: ownerHdr,
    });
    assert.equal(removeRes.statusCode, 200);
    assert.equal(removeRes.json().removed, true);
    const frameCountAfterKick = memberWs.frames.length;
    wsHub.broadcastToRoom('group:grp_main', 'group.typing', { groupId: 'grp_main', active: true });
    assert.equal(memberWs.frames.length, frameCountAfterKick);

    // Approved outsider leaves cleanly
    const leaveRes = await app.inject({ method: 'POST', url: '/api/groups/grp_main/leave', headers: outsiderHdr });
    assert.equal(leaveRes.statusCode, 200);
    assert.equal(leaveRes.json().left, true);

    // Verify all expected administrative actions were recorded in group_audit_log
    const auditRes = await app.inject({ method: 'GET', url: '/api/groups/grp_main/audit-log', headers: ownerHdr });
    assert.equal(auditRes.statusCode, 200);
    const actions = new Set((auditRes.json().entries as Array<{ action: string }>).map((e) => e.action));
    for (const expected of [
      'create',
      'add_member',
      'promote_admin',
      'demote_admin',
      'invite_toggle',
      'update_permissions',
      'join_request_approved',
      'join_request_rejected',
      'pin_message',
      'remove_member',
      'leave',
    ]) {
      assert.ok(actions.has(expected), `Expected audit action "${expected}" to be recorded`);
    }

    // Owner cannot let non-owner delete group; owner can delete group
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/groups/grp_main', headers: memberHdr })).statusCode, 403);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/groups/grp_main', headers: ownerHdr })).statusCode, 200);
  } finally {
    await app.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('channels permissions, post edit/delete preview refresh, and follower-gated reactions', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'calcvault-ch-test-'));
  const { db, store } = createFullMockDb();
  const owner = 'a'.repeat(64);
  const viewer = 'b'.repeat(64);
  store.phones.set(owner, { phone_hash: owner, display_name: 'Creator', avatar_data_url: null });
  store.phones.set(viewer, { phone_hash: viewer, display_name: 'Reader', avatar_data_url: null });

  const config = loadConfig({
    NODE_ENV: 'test',
    PUSH_SESSION_SECRET: 'super-secret-test-signing-key-at-least-32-chars!',
    UPLOAD_DIR: tmpDir,
    LOG_LEVEL: 'silent',
  });
  const mediaStore = new LocalMediaStore(tmpDir, 1024 * 1024);
  await mediaStore.init();
  const { app } = await buildApp({
    config,
    db,
    rateLimiter: createMemoryRateLimiter(),
    mediaStore,
    fcmSender: null,
  });

  const tok = (acct: string) =>
    signHs256SessionToken({
      accountId: acct,
      deviceId: `dev_${acct.slice(0, 8)}`,
      secret: config.sessionSecret,
      issuer: config.sessionIssuer,
      audience: config.sessionAudience,
      ttlSec: 3600,
    }).token;

  const ownerHdr = { Authorization: `Bearer ${tok(owner)}` };
  const viewerHdr = { Authorization: `Bearer ${tok(viewer)}` };

  try {
    // 1. Create channel (idempotent)
    const ch1 = await app.inject({
      method: 'POST',
      url: '/api/channels',
      headers: ownerHdr,
      payload: { id: 'ch_news', name: 'Updates', description: 'Release notes' },
    });
    assert.equal(ch1.statusCode, 201);
    const ch2 = await app.inject({
      method: 'POST',
      url: '/api/channels',
      headers: ownerHdr,
      payload: { id: 'ch_news', name: 'Updates' },
    });
    assert.equal(ch2.statusCode, 200);
    assert.equal(ch2.json().duplicate, true);

    // 2. Non-owner cannot edit/delete channel or create posts
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/channels/ch_news', headers: viewerHdr, payload: { name: 'Hack' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/channels/ch_news', headers: viewerHdr })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url: '/api/channels/ch_news/posts', headers: viewerHdr, payload: { id: 'cp_bad', text: 'spam' } })).statusCode, 403);

    // Owner edits channel
    const chEdit = await app.inject({
      method: 'PATCH',
      url: '/api/channels/ch_news',
      headers: ownerHdr,
      payload: { name: 'Official Updates' },
    });
    assert.equal(chEdit.statusCode, 200);
    assert.equal(chEdit.json().channel.name, 'Official Updates');

    // 3. Publish 2 posts
    assert.equal((await app.inject({ method: 'POST', url: '/api/channels/ch_news/posts', headers: ownerHdr, payload: { id: 'cp_1', text: 'First post' } })).statusCode, 201);
    assert.equal((await app.inject({ method: 'POST', url: '/api/channels/ch_news/posts', headers: ownerHdr, payload: { id: 'cp_2', text: 'Second post' } })).statusCode, 201);

    // 4. Non-follower cannot react or edit post
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/channels/ch_news/posts/cp_2', headers: viewerHdr, payload: { reaction: '❤️' } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/channels/ch_news/posts/cp_2', headers: viewerHdr, payload: { text: 'edited' } })).statusCode, 403);

    // Follow missing channel -> 404
    assert.equal((await app.inject({ method: 'POST', url: '/api/channels/ch_missing/follow', headers: viewerHdr })).statusCode, 404);

    // Follow channel (idempotent) -> follower can react
    const f1 = await app.inject({ method: 'POST', url: '/api/channels/ch_news/follow', headers: viewerHdr });
    assert.equal(f1.statusCode, 200);
    assert.equal(f1.json().followerCount, 2);
    const f2 = await app.inject({ method: 'POST', url: '/api/channels/ch_news/follow', headers: viewerHdr });
    assert.equal(f2.json().followerCount, 2);

    const reactOk = await app.inject({
      method: 'PATCH',
      url: '/api/channels/ch_news/posts/cp_2',
      headers: viewerHdr,
      payload: { reaction: '🔥' },
    });
    assert.equal(reactOk.statusCode, 200);
    assert.equal(reactOk.json().post.reactions[viewer], '🔥');

    // Unfollow revokes reaction permission again
    const unf = await app.inject({ method: 'DELETE', url: '/api/channels/ch_news/follow', headers: viewerHdr });
    assert.equal(unf.statusCode, 200);
    assert.equal(unf.json().followerCount, 1);
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/channels/ch_news/posts/cp_2', headers: viewerHdr, payload: { reaction: '👍' } })).statusCode, 403);

    // 5. Owner edits post and deletes latest post -> preview falls back to cp_1
    const editPost = await app.inject({
      method: 'PATCH',
      url: '/api/channels/ch_news/posts/cp_1',
      headers: ownerHdr,
      payload: { text: 'First post updated' },
    });
    assert.equal(editPost.statusCode, 200);
    assert.equal(editPost.json().post.text, 'First post updated');

    const delPost = await app.inject({ method: 'DELETE', url: '/api/channels/ch_news/posts/cp_2', headers: ownerHdr });
    assert.equal(delPost.statusCode, 200);
    assert.equal(store.channels.get('ch_news')?.last_post_preview, 'First post updated');

    // 6. Owner deletes channel
    assert.equal((await app.inject({ method: 'DELETE', url: '/api/channels/ch_news', headers: ownerHdr })).statusCode, 200);
    assert.equal((await app.inject({ method: 'GET', url: '/api/channels/ch_news', headers: ownerHdr })).statusCode, 404);
  } finally {
    await app.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('route validation audit rejects invalid fields on calls, statuses, conversations, push, and status-meta', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'calcvault-audit-test-'));
  const { db, store } = createFullMockDb();
  const alice = 'a'.repeat(64);
  const bob = 'b'.repeat(64);
  store.phones.set(alice, { phone_hash: alice, display_name: 'Alice', avatar_data_url: null });
  store.convs.set('conv_self', { id: 'conv_self', a: alice, b: alice, isSelf: true, blockedBy: [] });
  store.convs.set('conv_ab', { id: 'conv_ab', a: alice, b: bob, isSelf: false, blockedBy: [] });
  store.calls.set('conv_ab:call_1', { id: 'call_1', conv_id: 'conv_ab', caller_hash: alice, callee_hash: bob, status: 'ringing' });

  const config = loadConfig({
    NODE_ENV: 'test',
    PUSH_SESSION_SECRET: 'super-secret-test-signing-key-at-least-32-chars!',
    UPLOAD_DIR: tmpDir,
    LOG_LEVEL: 'silent',
  });
  const mediaStore = new LocalMediaStore(tmpDir, 1024 * 1024);
  await mediaStore.init();
  const { app } = await buildApp({
    config,
    db,
    rateLimiter: createMemoryRateLimiter(),
    mediaStore,
    fcmSender: null,
  });

  const hdr = {
    Authorization: `Bearer ${
      signHs256SessionToken({
        accountId: alice,
        deviceId: 'alice_dev_001',
        secret: config.sessionSecret,
        issuer: config.sessionIssuer,
        audience: config.sessionAudience,
        ttlSec: 3600,
      }).token
    }`,
  };

  try {
    // Self-conversation cannot be blocked
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/conversations/conv_self', headers: hdr, payload: { blocked: true } })).statusCode,
      400,
    );
    // Unexpected field rejected
    assert.equal(
      (await app.inject({ method: 'PATCH', url: '/api/conversations/conv_ab', headers: hdr, payload: { hacked: true } })).statusCode,
      400,
    );
    // Missing parent call returns 404 on ICE candidate
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/conversations/conv_ab/calls/call_missing/candidates',
          headers: hdr,
          payload: { id: 'cand_1', role: 'caller', ciphertext: 'abc', iv: 'iv_123456789012' },
        })
      ).statusCode,
      404,
    );
    // Role mismatch rejected on ICE candidate (caller cannot claim callee)
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/conversations/conv_ab/calls/call_1/candidates',
          headers: hdr,
          payload: { id: 'cand_2', role: 'callee', ciphertext: 'abc', iv: 'iv_123456789012' },
        })
      ).statusCode,
      403,
    );
    // Oversize status text rejected with 400 (not silently truncated)
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/statuses',
          headers: hdr,
          payload: { kind: 'text', text: 'x'.repeat(401) },
        })
      ).statusCode,
      400,
    );
    // Invalid senderDeviceId rejected in push dispatch
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/api/push/dispatch',
          headers: hdr,
          payload: {
            eventId: 'evt_1',
            type: 'direct_message',
            targetKind: 'direct',
            targetId: 'conv_ab',
            recipientIds: [bob],
            senderDeviceId: 'bad id!',
          },
        })
      ).statusCode,
      400,
    );
    // Invalid status-meta value rejected
    assert.equal(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/phones/me/status-meta',
          headers: hdr,
          payload: { viewedMap: { st_1: -5 } },
        })
      ).statusCode,
      400,
    );
  } finally {
    await app.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
