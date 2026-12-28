import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import type { QueryResult, QueryResultRow } from 'pg';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createMemoryRateLimiter } from '../src/auth/rateLimit.js';
import { LocalMediaStore } from '../src/storage/localMediaStore.js';
import { computeEcdhChallengeProof } from '../src/auth/crypto.js';
import type { Database, DbExecutor } from '../src/db/pool.js';

interface MockChallenge {
  challenge_id: string;
  account_id: string;
  device_id: string;
  nonce: string;
  server_private_key_pkcs8: string;
  used: boolean;
  expires_at_ms: number;
}

/**
 * Lightweight mock Database strictly for testing Fastify route auth, replay protection,
 * authorization gates, and idempotency logic without requiring a running PostgreSQL server.
 */
function createMockDb(): { db: Database; seedPhone: (hash: string, spki: string) => void; seedRevokedSession: (hash: string, sid: string) => void; seedConv: (convId: string, a: string, b: string) => void } {
  const phones = new Map<string, { phone_hash: string; display_name: string; public_key_spki: string; key_fingerprint: string }>();
  const revokedSessions = new Set<string>();
  const challenges = new Map<string, MockChallenge>();
  const convs = new Map<string, { id: string; a: string; b: string; isSelf: boolean; blockedBy: string[] }>();
  const messages = new Map<string, Record<string, unknown>>();
  let seqCounter = 0;

  const executor: DbExecutor = {
    async query<R extends QueryResultRow = QueryResultRow>(text: string, values: unknown[] = []): Promise<QueryResult<R>> {
      const sql = text.replace(/\s+/g, ' ').trim();
      const empty = { rows: [] as R[], rowCount: 0, command: '', oid: 0, fields: [] };

      if (sql === 'SELECT 1 AS ok') {
        return { ...empty, rows: [{ ok: 1 } as unknown as R], rowCount: 1 };
      }

      if (sql.startsWith('SELECT public_key_spki FROM phones WHERE phone_hash = $1')) {
        const p = phones.get(String(values[0]));
        return p ? { ...empty, rows: [{ public_key_spki: p.public_key_spki } as unknown as R], rowCount: 1 } : empty;
      }

      if (sql.startsWith('INSERT INTO push_challenges')) {
        const [challenge_id, account_id, device_id, nonce, server_private_key_pkcs8, , expires_at_ms] = values;
        challenges.set(String(challenge_id), {
          challenge_id: String(challenge_id),
          account_id: String(account_id),
          device_id: String(device_id),
          nonce: String(nonce),
          server_private_key_pkcs8: String(server_private_key_pkcs8),
          used: false,
          expires_at_ms: Number(expires_at_ms),
        });
        return { ...empty, rowCount: 1 };
      }

      if (sql.startsWith('UPDATE push_challenges SET used = TRUE')) {
        const [challenge_id, account_id, device_id, nowMs] = values;
        const ch = challenges.get(String(challenge_id));
        if (
          !ch ||
          ch.used ||
          ch.account_id !== String(account_id) ||
          ch.device_id !== String(device_id) ||
          ch.expires_at_ms <= Number(nowMs)
        ) {
          return empty;
        }
        ch.used = true;
        return {
          ...empty,
          rows: [{ nonce: ch.nonce, server_private_key_pkcs8: ch.server_private_key_pkcs8 } as unknown as R],
          rowCount: 1,
        };
      }

      if (sql.startsWith('DELETE FROM push_challenges WHERE challenge_id = $1')) {
        const deleted = challenges.delete(String(values[0]));
        return { ...empty, rowCount: deleted ? 1 : 0 };
      }

      if (sql.startsWith('SELECT revoked FROM phone_sessions')) {
        const key = `${values[0]}:${values[1]}`;
        return { ...empty, rows: [{ revoked: revokedSessions.has(key) } as unknown as R], rowCount: 1 };
      }

      if (sql.includes('FROM conversations c WHERE c.id = $1')) {
        const [convId, accountId] = values;
        const c = convs.get(String(convId));
        if (!c) return empty;
        const isMember = c.a === accountId || c.b === accountId;
        return {
          ...empty,
          rows: [{
            id: c.id,
            is_self: c.isSelf,
            a_phone_hash: c.a,
            b_phone_hash: c.b,
            blocked_by: c.blockedBy,
            is_member: isMember,
          } as unknown as R],
          rowCount: 1,
        };
      }

      if (sql.startsWith('INSERT INTO messages')) {
        const [id, conv_id, sender_hash, ciphertext, iv, msg_type, media_id] = values;
        const key = `${conv_id}:${id}`;
        if (messages.has(key)) return empty;
        seqCounter += 1;
        const now = new Date();
        const row = {
          id, conv_id, sender_hash, ciphertext, iv, msg_type, media_id,
          reactions: {}, edited_at: null, deleted_for_everyone: false, deleted_for: [], listened_by: [],
          seq: seqCounter, created_at: now, updated_at: now,
        };
        messages.set(key, row);
        return { ...empty, rows: [row as unknown as R], rowCount: 1 };
      }

      if (sql.startsWith('SELECT * FROM messages WHERE conv_id = $1 AND id = $2')) {
        const row = messages.get(`${values[0]}:${values[1]}`);
        return row ? { ...empty, rows: [row as unknown as R], rowCount: 1 } : empty;
      }

      if (sql.startsWith('UPDATE conversations SET last_sender_hash')) {
        return { ...empty, rowCount: 1 };
      }

      if (sql.startsWith('SELECT * FROM messages WHERE conv_id = $1 AND seq > $2')) {
        const [convId, afterSeq] = values;
        const rows = Array.from(messages.values())
          .filter((m) => m.conv_id === convId && Number(m.seq) > Number(afterSeq))
          .sort((a, b) => Number(a.seq) - Number(b.seq));
        return { ...empty, rows: rows as unknown as R[], rowCount: rows.length };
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

  return {
    db,
    seedPhone(hash, spki) {
      phones.set(hash, { phone_hash: hash, display_name: 'Tester', public_key_spki: spki, key_fingerprint: 'AAAA-BBBB' });
    },
    seedRevokedSession(hash, sid) {
      revokedSessions.add(`${hash}:${sid}`);
    },
    seedConv(convId, a, b) {
      convs.set(convId, { id: convId, a, b, isSelf: a === b, blockedBy: [] });
    },
  };
}

test('Fastify routes enforce health, time, ECDH replay protection, authz, and idempotency', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'calcvault-api-test-'));
  const mock = createMockDb();
  const aliceHash = 'a'.repeat(64);
  const bobHash = 'b'.repeat(64);
  const eveHash = 'e'.repeat(64);
  const aliceDevice = 'alice_dev_001';

  const aliceKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const alicePubSpki = aliceKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  mock.seedPhone(aliceHash, alicePubSpki);
  mock.seedConv('conv_alice_bob', aliceHash, bobHash);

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
    db: mock.db,
    rateLimiter: createMemoryRateLimiter(),
    mediaStore,
    fcmSender: null,
  });

  try {
    // 1. Health & Time
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(health.statusCode, 200);
    assert.equal(health.json().ok, true);

    const time = await app.inject({ method: 'GET', url: '/api/time' });
    assert.equal(time.statusCode, 200);
    assert.ok(time.headers.date);

    // 2. Unauthenticated access must fail with 401
    const unauth = await app.inject({ method: 'GET', url: '/api/conversations/conv_alice_bob/messages' });
    assert.equal(unauth.statusCode, 401);

    // 3. ECDH Challenge–Response flow
    const chRes = await app.inject({
      method: 'POST',
      url: '/api/push/challenge',
      payload: { accountId: aliceHash, deviceId: aliceDevice },
    });
    assert.equal(chRes.statusCode, 200);
    const ch = chRes.json() as { challengeId: string; serverPublicKeySpki: string; nonce: string };

    const serverPub = crypto.createPublicKey({
      key: Buffer.from(ch.serverPublicKeySpki, 'base64'),
      format: 'der',
      type: 'spki',
    });
    const shared = crypto.diffieHellman({ privateKey: aliceKeys.privateKey, publicKey: serverPub });
    const proof = computeEcdhChallengeProof(shared, ch.challengeId, ch.nonce, aliceHash, aliceDevice);

    const sesRes = await app.inject({
      method: 'POST',
      url: '/api/push/session',
      payload: { accountId: aliceHash, deviceId: aliceDevice, challengeId: ch.challengeId, proof },
    });
    assert.equal(sesRes.statusCode, 200);
    const token = sesRes.json().token as string;
    assert.ok(token);

    // 4. Replay of the same challenge must fail with 401
    const replay = await app.inject({
      method: 'POST',
      url: '/api/push/session',
      payload: { accountId: aliceHash, deviceId: aliceDevice, challengeId: ch.challengeId, proof },
    });
    assert.equal(replay.statusCode, 401);

    // 5. Idempotent message write + cursor sync
    const msgPayload = {
      id: 'msg_outbox_001',
      ciphertext: 'encrypted-base64-payload',
      iv: 'random_iv_123456',
      msgType: 'text',
    };
    const send1 = await app.inject({
      method: 'POST',
      url: '/api/conversations/conv_alice_bob/messages',
      headers: { Authorization: `Bearer ${token}` },
      payload: msgPayload,
    });
    assert.equal(send1.statusCode, 201);
    assert.equal(send1.json().duplicate, false);

    const send2 = await app.inject({
      method: 'POST',
      url: '/api/conversations/conv_alice_bob/messages',
      headers: { Authorization: `Bearer ${token}` },
      payload: msgPayload,
    });
    assert.equal(send2.statusCode, 200);
    assert.equal(send2.json().duplicate, true);

    const syncRes = await app.inject({
      method: 'GET',
      url: '/api/conversations/conv_alice_bob/messages?afterSeq=0',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(syncRes.json().messages.length, 1);

    // 6. Unauthorized non-member access must fail with 403
    const eveKeys = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    mock.seedPhone(eveHash, eveKeys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
    const eveCh = (await app.inject({
      method: 'POST',
      url: '/api/auth/challenge',
      payload: { accountId: eveHash, deviceId: 'eve_device_01' },
    })).json();
    const eveShared = crypto.diffieHellman({
      privateKey: eveKeys.privateKey,
      publicKey: crypto.createPublicKey({ key: Buffer.from(eveCh.serverPublicKeySpki, 'base64'), format: 'der', type: 'spki' }),
    });
    const eveProof = computeEcdhChallengeProof(eveShared, eveCh.challengeId, eveCh.nonce, eveHash, 'eve_device_01');
    const eveToken = (await app.inject({
      method: 'POST',
      url: '/api/auth/session',
      payload: { accountId: eveHash, deviceId: 'eve_device_01', challengeId: eveCh.challengeId, proof: eveProof },
    })).json().token;

    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/conversations/conv_alice_bob/messages',
      headers: { Authorization: `Bearer ${eveToken}` },
    });
    assert.equal(forbidden.statusCode, 403);

    // 7. Revoked device session immediately loses access
    mock.seedRevokedSession(aliceHash, aliceDevice);
    const revokedRes = await app.inject({
      method: 'GET',
      url: '/api/conversations/conv_alice_bob/messages',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(revokedRes.statusCode, 401);
    assert.equal(revokedRes.json().code, 'session_revoked');
  } finally {
    await app.close();
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
