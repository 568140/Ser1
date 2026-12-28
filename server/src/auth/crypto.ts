import crypto from 'node:crypto';
import { isValidAccountId, isValidDeviceId } from './validation.js';

export const CHALLENGE_TTL_MS = 120_000; // 2 minutes
export const DEFAULT_SESSION_TTL_SEC = 900; // 15 minutes
export const CHALLENGE_ID_RE = /^ch_[a-f0-9]{48}$/;
export const BASE64URL_PROOF_RE = /^[A-Za-z0-9_-]{43}$/;

export interface VerifiedSessionAuth {
  accountId: string;
  deviceId: string;
  tokenExpiresAtSec: number;
}

export type VerifyTokenResult =
  | { ok: true; auth: VerifiedSessionAuth }
  | { ok: false; statusCode: 401 | 503; code: string; message: string };

export function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Url(input: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input + '='.repeat((4 - (input.length % 4)) % 4);
  try {
    return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  } catch {
    return null;
  }
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateChallengeId(): string {
  return `ch_${crypto.randomBytes(24).toString('hex')}`;
}

export function generateNonce(): string {
  return toBase64Url(crypto.randomBytes(24));
}

export function generateEphemeralP256KeyPair(): {
  publicKeySpki: string;
  privateKeyPkcs8: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  return {
    publicKeySpki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    privateKeyPkcs8: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
  };
}

export function importClientP256PublicKey(publicKeySpkiBase64: string): crypto.KeyObject | null {
  try {
    const cleaned = publicKeySpkiBase64.trim();
    if (!cleaned || cleaned.length > 512) return null;
    const der = Buffer.from(cleaned, 'base64');
    if (der.byteLength < 60 || der.byteLength > 256) return null;
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return null;
    }
    return key;
  } catch {
    return null;
  }
}

export function importServerP256PrivateKey(pkcs8Base64: string): crypto.KeyObject | null {
  try {
    const der = Buffer.from(pkcs8Base64, 'base64');
    const key = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      return null;
    }
    return key;
  } catch {
    return null;
  }
}

/**
 * Deterministic ECDH proof computation — byte-for-byte identical to:
 *   - api/_lib/sessionIssuer.ts
 *   - src/services/pushSessionClient.ts
 *
 * proof = base64url(HMAC-SHA256(sharedBits, `${challengeId}:${nonce}:${accountId}:${deviceId}`))
 */
export function computeEcdhChallengeProof(
  sharedBits: Buffer,
  challengeId: string,
  nonce: string,
  accountId: string,
  deviceId: string,
): string {
  const proofInput = `${challengeId}:${nonce}:${accountId}:${deviceId}`;
  const mac = crypto.createHmac('sha256', sharedBits).update(proofInput, 'utf8').digest();
  return toBase64Url(mac);
}

export function verifyEcdhProof(params: {
  serverPrivateKeyPkcs8: string;
  clientPublicKeySpki: string;
  challengeId: string;
  nonce: string;
  accountId: string;
  deviceId: string;
  proof: string;
}): boolean {
  const clientPubKey = importClientP256PublicKey(params.clientPublicKeySpki);
  const serverPrivKey = importServerP256PrivateKey(params.serverPrivateKeyPkcs8);
  if (!clientPubKey || !serverPrivKey) return false;

  const sharedBits = crypto.diffieHellman({
    privateKey: serverPrivKey,
    publicKey: clientPubKey,
  });
  const expectedProof = computeEcdhChallengeProof(
    sharedBits,
    params.challengeId,
    params.nonce,
    params.accountId,
    params.deviceId,
  );
  const expectedBuf = Buffer.from(expectedProof, 'utf8');
  const actualBuf = Buffer.from(params.proof, 'utf8');
  return (
    expectedBuf.byteLength === actualBuf.byteLength &&
    crypto.timingSafeEqual(expectedBuf, actualBuf)
  );
}

/**
 * Signs a short-lived HS256 JWT bound to `sub` (accountId / phoneHash) and `did` (deviceId).
 * Format is identical to existing api/_lib/sessionIssuer.ts.
 */
export function signHs256SessionToken(params: {
  accountId: string;
  deviceId: string;
  secret: string;
  issuer: string;
  audience: string;
  nowSec?: number;
  ttlSec?: number;
}): { token: string; expiresAtMs: number } {
  if (!params.secret || params.secret.length < 32) {
    throw new Error('Session signing secret must be at least 32 characters');
  }
  const nowSec = Math.floor(params.nowSec ?? Date.now() / 1000);
  const ttlSec = Math.max(60, Math.min(params.ttlSec ?? DEFAULT_SESSION_TTL_SEC, 3600));
  const expSec = nowSec + ttlSec;

  const headerRaw = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadRaw = toBase64Url(
    JSON.stringify({
      iss: params.issuer,
      aud: params.audience,
      sub: params.accountId,
      did: params.deviceId,
      iat: nowSec,
      exp: expSec,
    }),
  );
  const signingInput = `${headerRaw}.${payloadRaw}`;
  const sig = crypto.createHmac('sha256', params.secret).update(signingInput).digest();
  return {
    token: `${signingInput}.${toBase64Url(sig)}`,
    expiresAtMs: expSec * 1000,
  };
}

/**
 * Cryptographic HS256 verifier matching api/_lib/auth.ts.
 * Rejects unsigned tokens, wrong algorithms, tampered signatures, expired claims, and bare phoneHash.
 */
export function verifyHs256SessionToken(
  token: string,
  options: {
    secret: string;
    issuer: string;
    audience: string;
    nowSec?: number;
    clockSkewSec?: number;
  },
): VerifyTokenResult {
  if (!options.secret || options.secret.length < 32) {
    return {
      ok: false,
      statusCode: 503,
      code: 'auth_not_configured',
      message: 'Session signing secret is missing or too short',
    };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, statusCode: 401, code: 'invalid_token', message: 'Malformed Bearer token' };
  }
  const [headerRaw, payloadRaw, sigRaw] = parts;
  const headerBuf = decodeBase64Url(headerRaw);
  const payloadBuf = decodeBase64Url(payloadRaw);
  const sigBuf = decodeBase64Url(sigRaw);
  if (!headerBuf || !payloadBuf || !sigBuf) {
    return { ok: false, statusCode: 401, code: 'invalid_token', message: 'Malformed Bearer token' };
  }

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    const parsedHeader = JSON.parse(headerBuf.toString('utf8')) as unknown;
    const parsedPayload = JSON.parse(payloadBuf.toString('utf8')) as unknown;
    if (
      !parsedHeader ||
      typeof parsedHeader !== 'object' ||
      Array.isArray(parsedHeader) ||
      !parsedPayload ||
      typeof parsedPayload !== 'object' ||
      Array.isArray(parsedPayload)
    ) {
      return { ok: false, statusCode: 401, code: 'invalid_token', message: 'Invalid token structure' };
    }
    header = parsedHeader as Record<string, unknown>;
    payload = parsedPayload as Record<string, unknown>;
  } catch {
    return { ok: false, statusCode: 401, code: 'invalid_token', message: 'Invalid token JSON' };
  }

  if (header.alg !== 'HS256') {
    return { ok: false, statusCode: 401, code: 'invalid_token', message: 'Unsupported token algorithm' };
  }

  const signingInput = `${headerRaw}.${payloadRaw}`;
  const expectedSig = crypto
    .createHmac('sha256', options.secret)
    .update(signingInput)
    .digest();

  if (
    expectedSig.byteLength !== sigBuf.byteLength ||
    !crypto.timingSafeEqual(expectedSig, sigBuf)
  ) {
    return { ok: false, statusCode: 401, code: 'invalid_token', message: 'Invalid token signature' };
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const skew = options.clockSkewSec ?? 30;
  const iss = payload.iss;
  const aud = payload.aud;
  const sub = payload.sub;
  const did = payload.did;
  const exp = Number(payload.exp);
  const iat = Number(payload.iat);

  if (
    iss !== options.issuer ||
    aud !== options.audience ||
    !isValidAccountId(sub) ||
    !isValidDeviceId(did) ||
    !Number.isFinite(exp) ||
    exp <= nowSec - skew ||
    !Number.isFinite(iat) ||
    iat > nowSec + skew ||
    exp <= iat
  ) {
    return {
      ok: false,
      statusCode: 401,
      code: 'invalid_token',
      message: 'Expired or invalid token claims',
    };
  }

  return {
    ok: true,
    auth: {
      accountId: sub,
      deviceId: did,
      tokenExpiresAtSec: Math.floor(exp),
    },
  };
}
