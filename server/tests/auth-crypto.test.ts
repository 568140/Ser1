import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  computeEcdhChallengeProof,
  generateChallengeId,
  generateEphemeralP256KeyPair,
  generateNonce,
  signHs256SessionToken,
  verifyEcdhProof,
  verifyHs256SessionToken,
} from '../src/auth/crypto.js';

const SECRET = 'test-secret-key-with-at-least-thirty-two-characters-12345';
const ISSUER = 'calc-vault-push';
const AUDIENCE = 'calc-vault-push-api';
const ACCOUNT_ID = 'a'.repeat(64);
const DEVICE_ID = 'device_test_001';

test('ECDH P-256 challenge-response proof matches byte-for-byte', () => {
  const client = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const clientPubSpki = client.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const server = generateEphemeralP256KeyPair();
  const challengeId = generateChallengeId();
  const nonce = generateNonce();

  // Client computes shared secret using server ephemeral public key
  const serverPubObj = crypto.createPublicKey({
    key: Buffer.from(server.publicKeySpki, 'base64'),
    format: 'der',
    type: 'spki',
  });
  const clientShared = crypto.diffieHellman({
    privateKey: client.privateKey,
    publicKey: serverPubObj,
  });
  const clientProof = computeEcdhChallengeProof(clientShared, challengeId, nonce, ACCOUNT_ID, DEVICE_ID);

  assert.equal(
    verifyEcdhProof({
      serverPrivateKeyPkcs8: server.privateKeyPkcs8,
      clientPublicKeySpki: clientPubSpki,
      challengeId,
      nonce,
      accountId: ACCOUNT_ID,
      deviceId: DEVICE_ID,
      proof: clientProof,
    }),
    true,
  );

  // Wrong deviceId must fail proof verification
  assert.equal(
    verifyEcdhProof({
      serverPrivateKeyPkcs8: server.privateKeyPkcs8,
      clientPublicKeySpki: clientPubSpki,
      challengeId,
      nonce,
      accountId: ACCOUNT_ID,
      deviceId: 'other_device_002',
      proof: clientProof,
    }),
    false,
  );

  // Tampered proof must fail
  const tampered = (clientProof[0] === 'A' ? 'B' : 'A') + clientProof.slice(1);
  assert.equal(
    verifyEcdhProof({
      serverPrivateKeyPkcs8: server.privateKeyPkcs8,
      clientPublicKeySpki: clientPubSpki,
      challengeId,
      nonce,
      accountId: ACCOUNT_ID,
      deviceId: DEVICE_ID,
      proof: tampered,
    }),
    false,
  );
});

test('HS256 JWT signing, verification, expiry, and tamper rejection', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const signed = signHs256SessionToken({
    accountId: ACCOUNT_ID,
    deviceId: DEVICE_ID,
    secret: SECRET,
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSec,
    ttlSec: 900,
  });

  const ok = verifyHs256SessionToken(signed.token, {
    secret: SECRET,
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSec: nowSec + 10,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.auth.accountId, ACCOUNT_ID);
    assert.equal(ok.auth.deviceId, DEVICE_ID);
  }

  // Expired token rejected
  const expired = verifyHs256SessionToken(signed.token, {
    secret: SECRET,
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSec: nowSec + 1000,
  });
  assert.equal(expired.ok, false);

  // Wrong secret rejected
  const wrongSecret = verifyHs256SessionToken(signed.token, {
    secret: 'different-secret-key-with-more-than-thirty-two-chars-9999',
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSec,
  });
  assert.equal(wrongSecret.ok, false);

  // Bare phoneHash rejected
  const bare = verifyHs256SessionToken(ACCOUNT_ID, {
    secret: SECRET,
    issuer: ISSUER,
    audience: AUDIENCE,
    nowSec,
  });
  assert.equal(bare.ok, false);
});
