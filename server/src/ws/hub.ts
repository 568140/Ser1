import type { Database } from '../db/pool.js';
import { getConversationAuthInfo, getGroupAuthInfo } from '../auth/authz.js';
import { isValidConvId, isValidDocId } from '../auth/validation.js';

export interface WsSocketLike {
  readonly readyState: number;
  send(data: string): void;
  ping(): void;
  terminate(): void;
}

export interface WsClientContext {
  socket: WsSocketLike;
  accountId: string;
  deviceId: string;
  rooms: Set<string>;
  isAlive: boolean;
}

export interface WsEventEnvelope {
  type: string;
  room: string;
  atMs: number;
  data: unknown;
}

const MAX_ROOMS_PER_SOCKET = 200;

/**
 * Lightweight, low-memory WebSocket hub for real-time sync across:
 *   - account (`acct:<phoneHash>`)
 *   - direct/self conversations (`conv:<convId>`)
 *   - groups (`group:<groupId>`)
 *   - channels (`channel:<channelId>`)
 *   - status feed (`status:feed`)
 *
 * All room subscriptions verify membership directly against PostgreSQL.
 */
export class WsHub {
  private readonly rooms = new Map<string, Set<WsClientContext>>();
  private readonly accountSockets = new Map<string, Set<WsClientContext>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  startHeartbeat(intervalMs = 30_000): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      for (const sockets of this.accountSockets.values()) {
        for (const ctx of sockets) {
          if (!ctx.isAlive) {
            try {
              ctx.socket.terminate();
            } catch {
              // ignore
            }
            this.removeClient(ctx);
            continue;
          }
          ctx.isAlive = false;
          try {
            ctx.socket.ping();
          } catch {
            this.removeClient(ctx);
          }
        }
      }
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  registerClient(ctx: WsClientContext): void {
    let set = this.accountSockets.get(ctx.accountId);
    if (!set) {
      set = new Set();
      this.accountSockets.set(ctx.accountId, set);
    }
    set.add(ctx);
    this.joinRoom(ctx, `acct:${ctx.accountId}`);
  }

  removeClient(ctx: WsClientContext): void {
    for (const room of ctx.rooms) {
      const members = this.rooms.get(room);
      if (members) {
        members.delete(ctx);
        if (members.size === 0) this.rooms.delete(room);
      }
    }
    ctx.rooms.clear();

    const set = this.accountSockets.get(ctx.accountId);
    if (set) {
      set.delete(ctx);
      if (set.size === 0) this.accountSockets.delete(ctx.accountId);
    }
  }

  private joinRoom(ctx: WsClientContext, room: string): boolean {
    if (ctx.rooms.has(room)) return true;
    if (ctx.rooms.size >= MAX_ROOMS_PER_SOCKET) return false;
    let members = this.rooms.get(room);
    if (!members) {
      members = new Set();
      this.rooms.set(room, members);
    }
    members.add(ctx);
    ctx.rooms.add(room);
    return true;
  }

  private leaveRoom(ctx: WsClientContext, room: string): void {
    if (room === `acct:${ctx.accountId}`) return; // always keep personal account room
    ctx.rooms.delete(room);
    const members = this.rooms.get(room);
    if (members) {
      members.delete(ctx);
      if (members.size === 0) this.rooms.delete(room);
    }
  }

  sendJson(socket: WsSocketLike, payload: unknown): void {
    if (socket.readyState !== 1) return; // OPEN = 1
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // ignore send failures on closing sockets
    }
  }

  broadcastToRoom(room: string, type: string, data: unknown): number {
    const members = this.rooms.get(room);
    if (!members || members.size === 0) return 0;
    const envelope: WsEventEnvelope = {
      type,
      room,
      atMs: Date.now(),
      data,
    };
    const serialized = JSON.stringify(envelope);
    let sent = 0;
    for (const ctx of members) {
      if (ctx.socket.readyState === 1) {
        try {
          ctx.socket.send(serialized);
          sent += 1;
        } catch {
          // ignore
        }
      }
    }
    return sent;
  }

  emitToAccount(accountId: string, type: string, data: unknown): number {
    return this.broadcastToRoom(`acct:${accountId}`, type, data);
  }

  /**
   * Immediately removes all sockets belonging to an account from a room
   * (e.g., after the member is removed from or leaves a group).
   */
  removeAccountFromRoom(room: string, accountId: string): void {
    const members = this.rooms.get(room);
    if (!members) return;
    for (const ctx of Array.from(members)) {
      if (ctx.accountId === accountId) {
        this.leaveRoom(ctx, room);
        this.sendJson(ctx.socket, { type: 'evicted', room });
      }
    }
  }

  /**
   * Clears a room after deletion (e.g., deleted group or channel).
   */
  evictRoom(room: string): void {
    const members = this.rooms.get(room);
    if (!members) return;
    for (const ctx of Array.from(members)) {
      ctx.rooms.delete(room);
      this.sendJson(ctx.socket, { type: 'room_closed', room });
    }
    this.rooms.delete(room);
  }

  async handleClientMessage(
    db: Database,
    ctx: WsClientContext,
    raw: string,
  ): Promise<void> {
    if (raw.length > 8192) {
      this.sendJson(ctx.socket, { type: 'error', code: 'frame_too_large' });
      return;
    }

    let msg: Record<string, unknown>;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        this.sendJson(ctx.socket, { type: 'error', code: 'invalid_json' });
        return;
      }
      msg = parsed as Record<string, unknown>;
    } catch {
      this.sendJson(ctx.socket, { type: 'error', code: 'invalid_json' });
      return;
    }

    const op = msg.op;
    if (op === 'ping') {
      this.sendJson(ctx.socket, { type: 'pong', atMs: Date.now() });
      return;
    }

    if (op === 'unsubscribe') {
      const room = typeof msg.room === 'string' ? msg.room : '';
      if (room) {
        this.leaveRoom(ctx, room);
        this.sendJson(ctx.socket, { type: 'unsubscribed', room });
      }
      return;
    }

    // Group typing / recording live indicator events (verified against PostgreSQL membership & permissions)
    if (op === 'typing' || op === 'recording') {
      const room = typeof msg.room === 'string' ? msg.room : '';
      const active = msg.active === true;
      if (!room.startsWith('group:')) {
        this.sendJson(ctx.socket, { type: 'error', code: 'invalid_room', room });
        return;
      }
      const groupId = room.slice(6);
      if (!isValidDocId(groupId)) {
        this.sendJson(ctx.socket, { type: 'error', code: 'invalid_room', room });
        return;
      }
      const grp = await getGroupAuthInfo(db, groupId, ctx.accountId);
      if (!grp.exists || !grp.info.isMember) {
        this.leaveRoom(ctx, room);
        this.sendJson(ctx.socket, { type: 'error', code: 'room_forbidden', room });
        return;
      }
      if (grp.info.onlyAdminsSend && !grp.info.isAdmin) {
        this.sendJson(ctx.socket, { type: 'error', code: 'admin_only_group', room });
        return;
      }

      const nowMs = Date.now();
      const col = op === 'typing' ? 'typing_map' : 'recording_map';
      if (active) {
        await db.query(
          `UPDATE groups
           SET ${col} = jsonb_set(COALESCE(${col}, '{}'::jsonb), ARRAY[$2::text], to_jsonb($3::bigint), TRUE),
               updated_at = NOW()
           WHERE id = $1`,
          [groupId, ctx.accountId, nowMs],
        );
      } else {
        await db.query(
          `UPDATE groups
           SET ${col} = COALESCE(${col}, '{}'::jsonb) - $2::text,
               updated_at = NOW()
           WHERE id = $1`,
          [groupId, ctx.accountId],
        );
      }

      this.broadcastToRoom(room, op === 'typing' ? 'group.typing' : 'group.recording', {
        groupId,
        phoneHash: ctx.accountId,
        active,
        atMs: active ? nowMs : null,
      });
      return;
    }

    if (op !== 'subscribe') {
      this.sendJson(ctx.socket, { type: 'error', code: 'unsupported_op' });
      return;
    }

    const room = typeof msg.room === 'string' ? msg.room : '';
    if (room === 'status:feed') {
      this.joinRoom(ctx, room);
      this.sendJson(ctx.socket, { type: 'subscribed', room });
      return;
    }

    if (room.startsWith('conv:')) {
      const convId = room.slice(5);
      if (!isValidConvId(convId)) {
        this.sendJson(ctx.socket, { type: 'error', code: 'invalid_room' });
        return;
      }
      const conv = await getConversationAuthInfo(db, convId, ctx.accountId);
      if (!conv.exists || !conv.isMember) {
        this.sendJson(ctx.socket, { type: 'error', code: 'room_forbidden', room });
        return;
      }
      const joined = this.joinRoom(ctx, room);
      this.sendJson(ctx.socket, joined ? { type: 'subscribed', room } : { type: 'error', code: 'too_many_rooms' });
      return;
    }

    if (room.startsWith('group:')) {
      const groupId = room.slice(6);
      if (!isValidDocId(groupId)) {
        this.sendJson(ctx.socket, { type: 'error', code: 'invalid_room' });
        return;
      }
      const grp = await getGroupAuthInfo(db, groupId, ctx.accountId);
      if (!grp.exists || !grp.info.isMember) {
        this.sendJson(ctx.socket, { type: 'error', code: 'room_forbidden', room });
        return;
      }
      const joined = this.joinRoom(ctx, room);
      this.sendJson(ctx.socket, joined ? { type: 'subscribed', room } : { type: 'error', code: 'too_many_rooms' });
      return;
    }

    if (room.startsWith('channel:')) {
      const channelId = room.slice(8);
      if (!isValidDocId(channelId)) {
        this.sendJson(ctx.socket, { type: 'error', code: 'invalid_room' });
        return;
      }
      const ch = await db.query<{ id: string }>('SELECT id FROM channels WHERE id = $1', [channelId]);
      if (!ch.rows[0]) {
        this.sendJson(ctx.socket, { type: 'error', code: 'room_not_found', room });
        return;
      }
      const joined = this.joinRoom(ctx, room);
      this.sendJson(ctx.socket, joined ? { type: 'subscribed', room } : { type: 'error', code: 'too_many_rooms' });
      return;
    }

    this.sendJson(ctx.socket, { type: 'error', code: 'invalid_room' });
  }

  getConnectedCount(): number {
    let total = 0;
    for (const set of this.accountSockets.values()) total += set.size;
    return total;
  }
}
