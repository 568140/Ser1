import { APP_LIMITS } from '../types/appTypes';

const FACTORY_DIGEST = 'NABexo9QupcKcN/YTQjWQPfb9dfZSjt73lq6AaWhCHw=';
const FACTORY_PREFIX = 'cv_factory_v1:';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const view = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    view[i] = binary.charCodeAt(i);
  }
  return view;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(length);
  const view = new Uint8Array(buffer);
  crypto.getRandomValues(view);
  return view;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function normalizeSecretExpression(raw: string): string {
  return raw
    .trim()
    .replaceAll('÷', '/')
    .replaceAll('×', '*')
    .replaceAll('−', '-')
    .replaceAll('=', '')
    .replace(/\s+/g, '');
}

export function formatExpressionDisplay(raw: string): string {
  return normalizeSecretExpression(raw)
    .replaceAll('/', '÷')
    .replaceAll('*', '×')
    .replaceAll('-', '−');
}

export function isValidSecretExpression(raw: string): boolean {
  const normalized = normalizeSecretExpression(raw);
  return normalized.length >= 3 && normalized.length <= 32 && /^[0-9+\-*/.%]+$/.test(normalized);
}

export async function matchesFactoryDefaultCode(rawExpr: string): Promise<boolean> {
  const normalized = normalizeSecretExpression(rawExpr);
  if (!normalized) return false;
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(FACTORY_PREFIX + normalized));
  const candidate = bytesToBase64(new Uint8Array(digest));
  return constantTimeEqual(candidate, FACTORY_DIGEST);
}

async function derivePbkdf2Bits(
  secretExpr: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  lengthBits: number,
): Promise<ArrayBuffer> {
  const normalized = normalizeSecretExpression(secretExpr);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  return crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    lengthBits,
  );
}

async function deriveWrappingKey(
  secretExpr: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  const bits = await derivePbkdf2Bits(secretExpr, salt, iterations, 256);
  return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function hashSecretCode(
  secretExpr: string,
  existingSalt?: string,
  iterations: number = APP_LIMITS.pbkdf2Rounds,
): Promise<{ hash: string; salt: string; iterations: number }> {
  const saltBytes = existingSalt ? base64ToBytes(existingSalt) : randomBytes(16);
  const bits = await derivePbkdf2Bits(secretExpr, saltBytes, iterations, 256);
  return {
    hash: bytesToBase64(new Uint8Array(bits)),
    salt: bytesToBase64(saltBytes),
    iterations,
  };
}

export async function verifySecretCode(
  secretExpr: string,
  expectedHash: string,
  salt: string,
  iterations: number,
): Promise<boolean> {
  if (!normalizeSecretExpression(secretExpr)) return false;
  const computed = await hashSecretCode(secretExpr, salt, iterations);
  return constantTimeEqual(computed.hash, expectedHash);
}

function digestToBlocks(bytes: Uint8Array, blockCount: number): string {
  const parts: string[] = [];
  for (let i = 0; i < blockCount; i += 1) {
    const offset = (i * 2) % Math.max(1, bytes.length - 1);
    const num = ((bytes[offset] << 8) | bytes[offset + 1]) % 10000;
    parts.push(String(num).padStart(4, '0'));
  }
  return parts.join(' ');
}

export async function computePublicFingerprint(publicKeySpki: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', base64ToBytes(publicKeySpki));
  return digestToBlocks(new Uint8Array(digest), 4);
}

export async function computeSafetyNumber(myPubSpki: string, peerPubSpki: string): Promise<string> {
  const pair = [myPubSpki, peerPubSpki].sort().join('|');
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(pair));
  return digestToBlocks(new Uint8Array(digest), 6);
}

export async function generateIdentityKeyPair(): Promise<{
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  publicKeySpki: string;
  keyFingerprint: string;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
  const publicKeySpki = bytesToBase64(new Uint8Array(spki));
  const keyFingerprint = await computePublicFingerprint(publicKeySpki);
  return {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    publicKeySpki,
    keyFingerprint,
  };
}

export async function wrapPrivateKey(
  privateKey: CryptoKey,
  secretExpr: string,
  iterations: number = APP_LIMITS.pbkdf2Rounds,
): Promise<{ wrappedPrivateKey: string; wrapIv: string; wrapSalt: string }> {
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrappingKey = await deriveWrappingKey(secretExpr, salt, iterations);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    wrappingKey,
    pkcs8,
  );
  return {
    wrappedPrivateKey: bytesToBase64(new Uint8Array(encrypted)),
    wrapIv: bytesToBase64(iv),
    wrapSalt: bytesToBase64(salt),
  };
}

export async function unwrapPrivateKey(
  wrappedPrivateKey: string,
  wrapIv: string,
  wrapSalt: string,
  secretExpr: string,
  iterations: number = APP_LIMITS.pbkdf2Rounds,
): Promise<CryptoKey> {
  const wrappingKey = await deriveWrappingKey(secretExpr, base64ToBytes(wrapSalt), iterations);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(wrapIv) },
    wrappingKey,
    base64ToBytes(wrappedPrivateKey),
  );
  return crypto.subtle.importKey(
    'pkcs8',
    decrypted,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
}

export async function deriveConversationKey(
  myPrivateKey: CryptoKey,
  peerPublicKeySpki: string,
  conversationId: string,
): Promise<CryptoKey> {
  const peerKey = await crypto.subtle.importKey(
    'spki',
    base64ToBytes(peerPublicKeySpki),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerKey },
    myPrivateKey,
    256,
  );
  const hkdfBaseKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encoder.encode(`calc_e2ee_v1:${conversationId}`),
      info: encoder.encode('message-encryption-key'),
    },
    hkdfBaseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptMessageText(
  aesKey: CryptoKey,
  plaintext: string,
): Promise<{ ciphertext: string; iv: string }> {
  const iv = randomBytes(12);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    encoder.encode(plaintext),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptMessageText(
  aesKey: CryptoKey,
  ciphertext: string,
  iv: string,
): Promise<string> {
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(iv) },
    aesKey,
    base64ToBytes(ciphertext),
  );
  return decoder.decode(decrypted);
}
