import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fsp from 'node:fs/promises';
import { Readable } from 'node:stream';
import {
  buildMaskedFcmData,
  findForbiddenSensitiveKey,
  isValidPhoneHash,
  parseSinceParam,
  validatePrivacySettings,
} from '../src/auth/validation.js';
import { canViewStatusRow } from '../src/auth/authz.js';
import { LocalMediaStore, MediaStorageError } from '../src/storage/localMediaStore.js';

test('Validation blocks sensitive push keys and checks privacy/hash formats', () => {
  assert.equal(isValidPhoneHash('f'.repeat(64)), true);
  assert.equal(isValidPhoneHash('not-a-hash'), false);

  assert.equal(findForbiddenSensitiveKey({ eventId: 'ev1', type: 'direct_message' }), null);
  assert.equal(findForbiddenSensitiveKey({ eventId: 'ev1', ciphertext: 'abc' }), 'ciphertext');
  assert.equal(findForbiddenSensitiveKey({ nested: { phoneNumber: '+123456' } }), 'phoneNumber');

  const masked = buildMaskedFcmData({
    eventId: 'ev_123',
    type: 'direct_message',
    targetKind: 'direct',
    targetId: 'conv_1',
    createdAtMs: 1700000000000,
  });
  assert.equal(masked.hidePreview, 'true');
  assert.equal('text' in masked, false);

  assert.equal(validatePrivacySettings({ lastSeen: 'contacts', avatar: 'everyone', bio: 'nobody' }), true);
  assert.equal(validatePrivacySettings({ lastSeen: 'public', avatar: 'everyone', bio: 'nobody' }), false);

  assert.ok(parseSinceParam('1700000000000') instanceof Date);
  assert.ok(parseSinceParam('2026-01-01T00:00:00.000Z') instanceof Date);
  assert.equal(parseSinceParam('invalid'), null);
});

test('Status privacy visibility enforces expiry, only, and except lists', () => {
  const author = '1'.repeat(64);
  const alice = '2'.repeat(64);
  const bob = '3'.repeat(64);
  const future = new Date(Date.now() + 60_000);
  const past = new Date(Date.now() - 60_000);

  assert.equal(
    canViewStatusRow({ author_hash: author, privacy_mode: 'contacts', allowed_hashes: [], excluded_hashes: [], expires_at: past }, alice),
    false,
  );
  assert.equal(
    canViewStatusRow({ author_hash: author, privacy_mode: 'only', allowed_hashes: [alice], excluded_hashes: [], expires_at: future }, alice),
    true,
  );
  assert.equal(
    canViewStatusRow({ author_hash: author, privacy_mode: 'only', allowed_hashes: [alice], excluded_hashes: [], expires_at: future }, bob),
    false,
  );
  assert.equal(
    canViewStatusRow({ author_hash: author, privacy_mode: 'except', allowed_hashes: [], excluded_hashes: [bob], expires_at: future }, bob),
    false,
  );
  assert.equal(
    canViewStatusRow({ author_hash: author, privacy_mode: 'except', allowed_hashes: [], excluded_hashes: [bob], expires_at: future }, author),
    true,
  );
});

test('LocalMediaStore confines paths, streams safely, and rejects traversal and oversize files', async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'calcvault-media-test-'));
  try {
    const store = new LocalMediaStore(tmpDir, 64);
    await store.init();

    // Path traversal attempts must throw
    assert.throws(() => store.resolveSafePath('../etc/passwd'), MediaStorageError);
    assert.throws(() => store.resolveSafePath('conversation/../../secret.bin'), MediaStorageError);
    assert.throws(() => store.resolveSafePath('/etc/passwd'), MediaStorageError);

    // Valid streaming write -> read -> delete
    const saved = await store.saveStream('conversation', 'conv_abc', Readable.from([Buffer.from('encrypted-blob-data')]));
    assert.equal(saved.sizeBytes, 19);
    assert.match(saved.storageKey, /^conversation\/conv_abc\/[0-9a-f-]{36}\.bin$/);

    const readStream = await store.openReadStream(saved.storageKey);
    const chunks: Buffer[] = [];
    for await (const chunk of readStream) chunks.push(chunk as Buffer);
    assert.equal(Buffer.concat(chunks).toString('utf8'), 'encrypted-blob-data');

    assert.equal(await store.delete(saved.storageKey), true);
    assert.equal(await store.delete(saved.storageKey), false);

    // Oversize stream must be rejected and cleaned up
    await assert.rejects(
      () => store.saveStream('conversation', 'conv_abc', Readable.from([Buffer.alloc(128, 1)])),
      (err: unknown) => err instanceof MediaStorageError && err.code === 'file_too_large',
    );
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});
