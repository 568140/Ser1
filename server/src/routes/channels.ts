import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/pool.js';
import type { WsHub } from '../ws/hub.js';
import {
  APP_LIMITS,
  hasOnlyAllowedKeys,
  isPlainObject,
  isValidDocId,
  isValidUuid,
  parseLimitParam,
  parseSinceParam,
  sanitizeText,
} from '../auth/validation.js';

const MAX_CHANNEL_FOLLOWERS = 500;
const MAX_CHANNEL_REACTIONS = 500;

function mapChannelRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    avatarMediaId: row.avatar_media_id ?? null,
    avatarDataUrl: row.avatar_data_url ?? '',
    ownerHash: String(row.owner_hash).trim(),
    ownerName: row.owner_name,
    followerCount: Number(row.follower_count),
    ...(row.is_following !== undefined ? { isFollowing: Boolean(row.is_following) } : {}),
    lastPostPreview: row.last_post_preview ?? null,
    lastPostAtMs: new Date(String(row.last_post_at)).getTime(),
    createdAtMs: new Date(String(row.created_at)).getTime(),
    updatedAtMs: new Date(String(row.updated_at)).getTime(),
  };
}

function mapPostRow(row: Record<string, unknown>) {
  return {
    id: row.id,
    channelId: row.channel_id,
    authorHash: String(row.author_hash).trim(),
    authorName: row.author_name,
    kind: row.kind,
    text: row.text,
    mediaId: row.media_id ?? null,
    imageDataUrl: row.image_data_url ?? null,
    reactions: isPlainObject(row.reactions) ? row.reactions : {},
    seq: Number(row.seq),
    createdAtMs: new Date(String(row.created_at)).getTime(),
  };
}

/**
 * Public broadcast channels, owner management, followers, posts, and reactions.
 * Permissions:
 *   - Owner only: edit/delete channel, create/edit/delete posts.
 *   - Authenticated users: discover/read channels & posts, follow/unfollow (max 500).
 *   - Owner or active follower: react to posts.
 */
export function registerChannelRoutes(
  app: FastifyInstance,
  deps: {
    db: Database;
    wsHub: WsHub;
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  },
): void {
  // List channels
  app.get('/api/channels', { preHandler: deps.requireAuth }, async (req, reply) => {
    const limit = parseLimitParam((req.query as { limit?: string }).limit, 50, 200);
    const res = await deps.db.query(
      `SELECT c.*,
              EXISTS (
                SELECT 1 FROM channel_followers cf
                WHERE cf.channel_id = c.id AND cf.phone_hash = $1
              ) AS is_following
       FROM channels c
       ORDER BY c.last_post_at DESC
       LIMIT $2`,
      [req.auth!.accountId, limit],
    );
    return reply.send({ ok: true, channels: res.rows.map(mapChannelRow) });
  });

  // Get single channel
  app.get('/api/channels/:channelId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const res = await deps.db.query(
      `SELECT c.*,
              EXISTS (
                SELECT 1 FROM channel_followers cf
                WHERE cf.channel_id = c.id AND cf.phone_hash = $2
              ) AS is_following
       FROM channels c
       WHERE c.id = $1`,
      [channelId, req.auth!.accountId],
    );
    if (!res.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    return reply.send({ ok: true, channel: mapChannelRow(res.rows[0]) });
  });

  // Create channel (idempotent by id; owner auto-follows)
  app.post('/api/channels', { preHandler: deps.requireAuth, bodyLimit: 256 * 1024 }, async (req, reply) => {
    if (!isPlainObject(req.body)) return reply.code(400).send({ ok: false, code: 'invalid_body', error: 'JSON required' });
    if (!hasOnlyAllowedKeys(req.body, ['id', 'name', 'description', 'avatarDataUrl', 'avatarMediaId'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const id = b.id !== undefined ? b.id : `ch_${crypto.randomBytes(12).toString('hex')}`;
    if (!isValidDocId(id)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channel id' });
    const name = sanitizeText(b.name, APP_LIMITS.maxNameLength);
    const description = b.description !== undefined ? sanitizeText(b.description, 240) : '';
    if (!name || description === null) {
      return reply.code(400).send({ ok: false, code: 'invalid_channel_info', error: 'Invalid name or description' });
    }
    if (b.avatarDataUrl !== undefined && (typeof b.avatarDataUrl !== 'string' || b.avatarDataUrl.length > APP_LIMITS.maxAvatarDataUrlLength)) {
      return reply.code(400).send({ ok: false, code: 'invalid_avatar', error: 'Invalid avatarDataUrl' });
    }
    if (b.avatarMediaId !== undefined && b.avatarMediaId !== null && !isValidUuid(b.avatarMediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid avatarMediaId' });
    }

    const ownerRes = await deps.db.query<{ display_name: string }>(
      'SELECT display_name FROM phones WHERE phone_hash = $1',
      [req.auth!.accountId],
    );
    if (!ownerRes.rows[0]) return reply.code(404).send({ ok: false, code: 'account_not_found', error: 'Owner not found' });

    const row = await deps.db.withTransaction(async (client) => {
      const ins = await client.query(
        `INSERT INTO channels (
           id, name, description, avatar_data_url, avatar_media_id, owner_hash, owner_name, follower_count, last_post_preview
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,$8)
         ON CONFLICT (id) DO NOTHING
         RETURNING *`,
        [
          id,
          name,
          description,
          typeof b.avatarDataUrl === 'string' ? b.avatarDataUrl : null,
          b.avatarMediaId ?? null,
          req.auth!.accountId,
          ownerRes.rows[0].display_name,
          (description || 'قناة جديدة').slice(0, 140),
        ],
      );
      if (ins.rows[0]) {
        await client.query(
          'INSERT INTO channel_followers (channel_id, phone_hash) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [id, req.auth!.accountId],
        );
        return { duplicate: false as const, row: ins.rows[0] };
      }
      const ex = await client.query('SELECT * FROM channels WHERE id = $1', [id]);
      return { duplicate: true as const, row: ex.rows[0] };
    });

    if (String(row.row.owner_hash).trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'forbidden', error: 'Channel ID already in use' });
    }
    const channel = mapChannelRow({ ...row.row, is_following: true });
    return reply.code(row.duplicate ? 200 : 201).send({ ok: true, duplicate: row.duplicate, channel });
  });

  // Update channel metadata (owner only)
  app.patch('/api/channels/:channelId', { preHandler: deps.requireAuth, bodyLimit: 256 * 1024 }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const chRes = await deps.db.query<{ owner_hash: string }>(
      'SELECT owner_hash FROM channels WHERE id = $1',
      [channelId],
    );
    if (!chRes.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    if (chRes.rows[0].owner_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only channel owner can edit channel' });
    }
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['name', 'description', 'avatarDataUrl', 'avatarMediaId'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const sets: string[] = ['updated_at = NOW()'];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };

    if (b.name !== undefined) {
      const name = sanitizeText(b.name, APP_LIMITS.maxNameLength);
      if (!name) return reply.code(400).send({ ok: false, code: 'invalid_name', error: 'Invalid name' });
      pushSet('name', name);
    }
    if (b.description !== undefined) {
      const desc = sanitizeText(b.description, 240);
      if (desc === null) return reply.code(400).send({ ok: false, code: 'invalid_description', error: 'Invalid description' });
      pushSet('description', desc);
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

    values.push(channelId);
    const upd = await deps.db.query(
      `UPDATE channels SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values,
    );
    const channel = mapChannelRow(upd.rows[0]);
    deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.updated', { channel });
    return reply.send({ ok: true, channel });
  });

  // Delete channel (owner only; cascades followers & posts)
  app.delete('/api/channels/:channelId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const chRes = await deps.db.query<{ owner_hash: string }>(
      'SELECT owner_hash FROM channels WHERE id = $1',
      [channelId],
    );
    if (!chRes.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    if (chRes.rows[0].owner_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only channel owner can delete channel' });
    }
    await deps.db.query('DELETE FROM channels WHERE id = $1', [channelId]);
    deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.deleted', { channelId });
    deps.wsHub.evictRoom(`channel:${channelId}`);
    return reply.send({ ok: true });
  });

  // Follow channel (idempotent; enforces max 500 followers matching firestore.rules)
  app.post('/api/channels/:channelId/follow', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const outcome = await deps.db.withTransaction(async (client) => {
      const chRes = await client.query('SELECT id FROM channels WHERE id = $1', [channelId]);
      if (!chRes.rows[0]) return { notFound: true as const };

      const already = await client.query(
        'SELECT 1 FROM channel_followers WHERE channel_id = $1 AND phone_hash = $2',
        [channelId, req.auth!.accountId],
      );
      const cntBefore = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM channel_followers WHERE channel_id = $1',
        [channelId],
      );
      if (!already.rows[0] && (cntBefore.rows[0]?.cnt ?? 0) >= MAX_CHANNEL_FOLLOWERS) {
        return { full: true as const };
      }

      await client.query(
        'INSERT INTO channel_followers (channel_id, phone_hash) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [channelId, req.auth!.accountId],
      );
      const cnt = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM channel_followers WHERE channel_id = $1',
        [channelId],
      );
      const followerCount = Number(cnt.rows[0]?.cnt ?? 0);
      await client.query('UPDATE channels SET follower_count = $2, updated_at = NOW() WHERE id = $1', [channelId, followerCount]);
      return { followerCount, changed: !already.rows[0] };
    });

    if ('notFound' in outcome) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    if ('full' in outcome) return reply.code(409).send({ ok: false, code: 'channel_full', error: 'Channel reached max followers limit' });
    if (outcome.changed) {
      deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.followers.updated', {
        channelId,
        followerCount: outcome.followerCount,
      });
    }
    return reply.send({ ok: true, followerCount: outcome.followerCount, isFollowing: true });
  });

  // Unfollow channel (idempotent; owner cannot accidentally orphan ownership)
  app.delete('/api/channels/:channelId/follow', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const outcome = await deps.db.withTransaction(async (client) => {
      const chRes = await client.query<{ owner_hash: string }>(
        'SELECT owner_hash FROM channels WHERE id = $1',
        [channelId],
      );
      if (!chRes.rows[0]) return { notFound: true as const };

      const del = await client.query(
        'DELETE FROM channel_followers WHERE channel_id = $1 AND phone_hash = $2',
        [channelId, req.auth!.accountId],
      );
      const cnt = await client.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM channel_followers WHERE channel_id = $1',
        [channelId],
      );
      const followerCount = Number(cnt.rows[0]?.cnt ?? 0);
      await client.query('UPDATE channels SET follower_count = $2, updated_at = NOW() WHERE id = $1', [channelId, followerCount]);
      return { followerCount, changed: (del.rowCount ?? 0) > 0 };
    });

    if ('notFound' in outcome) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    if (outcome.changed) {
      deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.followers.updated', {
        channelId,
        followerCount: outcome.followerCount,
      });
    }
    return reply.send({ ok: true, followerCount: outcome.followerCount, isFollowing: false });
  });

  // List channel posts with optional `since` / `afterSeq` cursor
  app.get('/api/channels/:channelId/posts', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const chRes = await deps.db.query('SELECT id FROM channels WHERE id = $1', [channelId]);
    if (!chRes.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });

    const q = req.query as { since?: string; afterSeq?: string; limit?: string };
    const limit = parseLimitParam(q.limit, 100, 200);
    const since = parseSinceParam(q.since);
    const afterSeqRaw = Number(q.afterSeq);
    const afterSeq = Number.isInteger(afterSeqRaw) && afterSeqRaw >= 0 ? afterSeqRaw : null;

    let res;
    if (afterSeq !== null) {
      res = await deps.db.query(
        'SELECT * FROM channel_posts WHERE channel_id = $1 AND seq > $2 ORDER BY seq ASC LIMIT $3',
        [channelId, afterSeq, limit],
      );
    } else if (since) {
      res = await deps.db.query(
        'SELECT * FROM channel_posts WHERE channel_id = $1 AND created_at > $2 ORDER BY created_at ASC LIMIT $3',
        [channelId, since, limit],
      );
    } else {
      res = await deps.db.query(
        'SELECT * FROM channel_posts WHERE channel_id = $1 ORDER BY created_at DESC LIMIT $2',
        [channelId, limit],
      );
    }
    const posts = res.rows.map(mapPostRow);
    const nextCursorSeq = posts.length > 0 ? Math.max(...posts.map((p) => p.seq)) : afterSeq ?? 0;
    return reply.send({ ok: true, posts, nextCursorSeq, serverTimeMs: Date.now() });
  });

  // Publish post (owner only, idempotent by id)
  app.post('/api/channels/:channelId/posts', { preHandler: deps.requireAuth, bodyLimit: 512 * 1024 }, async (req, reply) => {
    const { channelId } = req.params as { channelId: string };
    if (!isValidDocId(channelId)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId' });
    const chRes = await deps.db.query<{ owner_hash: string; owner_name: string }>(
      'SELECT owner_hash, owner_name FROM channels WHERE id = $1',
      [channelId],
    );
    if (!chRes.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    if (chRes.rows[0].owner_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only channel owner can publish posts' });
    }
    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['id', 'kind', 'text', 'mediaId', 'imageDataUrl'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const id = b.id !== undefined ? b.id : `cp_${crypto.randomBytes(12).toString('hex')}`;
    if (!isValidDocId(id)) return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid post id' });
    const kind = b.kind === 'image' ? 'image' : b.kind === 'text' || b.kind === undefined ? 'text' : null;
    if (!kind) return reply.code(400).send({ ok: false, code: 'invalid_kind', error: 'kind must be text or image' });
    if (typeof b.text !== 'string' || b.text.length > APP_LIMITS.maxPlaintextLength) {
      return reply.code(400).send({ ok: false, code: 'invalid_text', error: 'Invalid post text' });
    }
    if (b.mediaId !== undefined && b.mediaId !== null && !isValidUuid(b.mediaId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid mediaId' });
    }
    if (b.imageDataUrl !== undefined && b.imageDataUrl !== null && (typeof b.imageDataUrl !== 'string' || b.imageDataUrl.length > 420_000)) {
      return reply.code(400).send({ ok: false, code: 'invalid_image', error: 'Invalid imageDataUrl' });
    }

    const result = await deps.db.withTransaction(async (client) => {
      const ins = await client.query(
        `INSERT INTO channel_posts (id, channel_id, author_hash, author_name, kind, text, media_id, image_data_url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (channel_id, id) DO NOTHING
         RETURNING *`,
        [
          id,
          channelId,
          req.auth!.accountId,
          chRes.rows[0].owner_name,
          kind,
          b.text,
          b.mediaId ?? null,
          typeof b.imageDataUrl === 'string' ? b.imageDataUrl : null,
        ],
      );
      if (ins.rows[0]) {
        const preview = kind === 'image' ? ((b.text as string).trim() ? `صورة: ${(b.text as string).trim()}` : 'صورة جديدة') : (b.text as string).trim();
        await client.query(
          'UPDATE channels SET last_post_preview = $2, last_post_at = NOW(), updated_at = NOW() WHERE id = $1',
          [channelId, preview.slice(0, 140)],
        );
        return { duplicate: false as const, row: ins.rows[0] };
      }
      const ex = await client.query('SELECT * FROM channel_posts WHERE channel_id = $1 AND id = $2', [channelId, id]);
      return { duplicate: true as const, row: ex.rows[0] };
    });

    const post = mapPostRow(result.row);
    if (!result.duplicate) {
      deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.post.created', { post });
    }
    return reply.code(result.duplicate ? 200 : 201).send({ ok: true, duplicate: result.duplicate, post });
  });

  // Edit post (owner only) or react to post (owner or follower)
  app.patch('/api/channels/:channelId/posts/:postId', { preHandler: deps.requireAuth, bodyLimit: 512 * 1024 }, async (req, reply) => {
    const { channelId, postId } = req.params as { channelId: string; postId: string };
    if (!isValidDocId(channelId) || !isValidDocId(postId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId or postId' });
    }
    const chRes = await deps.db.query<{
      owner_hash: string;
      is_following: boolean;
    }>(
      `SELECT c.owner_hash,
              EXISTS (
                SELECT 1 FROM channel_followers cf
                WHERE cf.channel_id = c.id AND cf.phone_hash = $2
              ) AS is_following
       FROM channels c
       WHERE c.id = $1`,
      [channelId, req.auth!.accountId],
    );
    const ch = chRes.rows[0];
    if (!ch) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    const isOwner = ch.owner_hash.trim() === req.auth!.accountId;

    const exRes = await deps.db.query(
      'SELECT * FROM channel_posts WHERE channel_id = $1 AND id = $2',
      [channelId, postId],
    );
    const existing = exRes.rows[0];
    if (!existing) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Post not found' });

    if (!isPlainObject(req.body) || !hasOnlyAllowedKeys(req.body, ['text', 'imageDataUrl', 'mediaId', 'reaction'])) {
      return reply.code(400).send({ ok: false, code: 'unexpected_fields', error: 'Unexpected fields' });
    }
    const b = req.body;
    const isEditing = b.text !== undefined || b.imageDataUrl !== undefined || b.mediaId !== undefined;
    if (isEditing && !isOwner) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only channel owner can edit posts' });
    }
    if (b.reaction !== undefined && !isOwner && !ch.is_following) {
      return reply.code(403).send({ ok: false, code: 'follower_required', error: 'Follow the channel to react to posts' });
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    const pushSet = (col: string, val: unknown) => {
      values.push(val);
      sets.push(`${col} = $${values.length}`);
    };

    if (b.text !== undefined) {
      if (typeof b.text !== 'string' || b.text.length > APP_LIMITS.maxPlaintextLength) {
        return reply.code(400).send({ ok: false, code: 'invalid_text', error: 'Invalid text' });
      }
      pushSet('text', b.text.trim());
    }
    if (b.imageDataUrl !== undefined) {
      if (b.imageDataUrl !== null && (typeof b.imageDataUrl !== 'string' || b.imageDataUrl.length > 420_000)) {
        return reply.code(400).send({ ok: false, code: 'invalid_image', error: 'Invalid imageDataUrl' });
      }
      pushSet('image_data_url', b.imageDataUrl);
    }
    if (b.mediaId !== undefined) {
      if (b.mediaId !== null && !isValidUuid(b.mediaId)) {
        return reply.code(400).send({ ok: false, code: 'invalid_media_id', error: 'Invalid mediaId' });
      }
      pushSet('media_id', b.mediaId);
    }
    if (b.reaction !== undefined) {
      const reactions = isPlainObject(existing.reactions) ? { ...existing.reactions } : {};
      if (b.reaction === null || b.reaction === '') {
        delete reactions[req.auth!.accountId];
      } else {
        const cleaned = sanitizeText(b.reaction, 16);
        if (!cleaned) return reply.code(400).send({ ok: false, code: 'invalid_reaction', error: 'Invalid reaction' });
        if (!(req.auth!.accountId in reactions) && Object.keys(reactions).length >= MAX_CHANNEL_REACTIONS) {
          return reply.code(409).send({ ok: false, code: 'too_many_reactions', error: 'Reaction limit reached' });
        }
        reactions[req.auth!.accountId] = cleaned;
      }
      pushSet('reactions', JSON.stringify(reactions));
    }

    if (sets.length === 0) {
      return reply.send({ ok: true, post: mapPostRow(existing) });
    }

    values.push(channelId, postId);
    const upd = await deps.db.query(
      `UPDATE channel_posts SET ${sets.join(', ')} WHERE channel_id = $${values.length - 1} AND id = $${values.length} RETURNING *`,
      values,
    );
    const post = mapPostRow(upd.rows[0]);
    deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.post.updated', { post });
    return reply.send({ ok: true, post });
  });

  // Delete post (owner only; refreshes channel preview to latest remaining post)
  app.delete('/api/channels/:channelId/posts/:postId', { preHandler: deps.requireAuth }, async (req, reply) => {
    const { channelId, postId } = req.params as { channelId: string; postId: string };
    if (!isValidDocId(channelId) || !isValidDocId(postId)) {
      return reply.code(400).send({ ok: false, code: 'invalid_id', error: 'Invalid channelId or postId' });
    }
    const chRes = await deps.db.query<{ owner_hash: string }>(
      'SELECT owner_hash FROM channels WHERE id = $1',
      [channelId],
    );
    if (!chRes.rows[0]) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Channel not found' });
    if (chRes.rows[0].owner_hash.trim() !== req.auth!.accountId) {
      return reply.code(403).send({ ok: false, code: 'owner_required', error: 'Only channel owner can delete posts' });
    }

    const deleted = await deps.db.withTransaction(async (client) => {
      const del = await client.query(
        'DELETE FROM channel_posts WHERE channel_id = $1 AND id = $2 RETURNING id',
        [channelId, postId],
      );
      if (!del.rows[0]) return false;
      const latest = await client.query<{ kind: string; text: string; created_at: Date }>(
        'SELECT kind, text, created_at FROM channel_posts WHERE channel_id = $1 ORDER BY created_at DESC, seq DESC LIMIT 1',
        [channelId],
      );
      if (latest.rows[0]) {
        const preview = latest.rows[0].kind === 'image'
          ? (latest.rows[0].text.trim() ? `صورة: ${latest.rows[0].text.trim()}` : 'صورة جديدة')
          : latest.rows[0].text.trim();
        await client.query(
          'UPDATE channels SET last_post_preview = $2, last_post_at = $3, updated_at = NOW() WHERE id = $1',
          [channelId, preview.slice(0, 140), latest.rows[0].created_at],
        );
      } else {
        await client.query(
          'UPDATE channels SET last_post_preview = NULL, updated_at = NOW() WHERE id = $1',
          [channelId],
        );
      }
      return true;
    });

    if (!deleted) return reply.code(404).send({ ok: false, code: 'not_found', error: 'Post not found' });
    deps.wsHub.broadcastToRoom(`channel:${channelId}`, 'channel.post.deleted', { channelId, postId });
    return reply.send({ ok: true });
  });
}
