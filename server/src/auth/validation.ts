export type PushPlatform = 'web' | 'android-fcm' | 'ios-apns';
export type PushTargetKind = 'direct' | 'group' | 'call';
export type PushEventType = 'direct_message' | 'group_message' | 'call_invite';

export const PHONE_HASH_RE = /^[a-f0-9]{64}$/;
export const ACCOUNT_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
export const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;
export const DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
export const CONV_ID_RE = /^[a-zA-Z0-9_-]{1,160}$/;
export const EVENT_ID_RE = /^[a-zA-Z0-9_:.-]{1,200}$/;
export const FCM_TOKEN_RE = /^[a-zA-Z0-9_:\-+.=]{32,4096}$/;
export const APP_VERSION_RE = /^[a-zA-Z0-9._+-]{1,32}$/;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const INVITE_CODE_RE = /^[a-zA-Z0-9_-]{8,32}$/;

export const APP_LIMITS = {
  maxNameLength: 64,
  maxBioLength: 180,
  maxDescriptionLength: 240,
  maxAvatarDataUrlLength: 180_000,
  minPbkdf2Rounds: 100_000,
  maxPbkdf2Rounds: 500_000,
  maxCiphertextLength: 750_000,
  maxPlaintextLength: 2_000,
  maxPinnedMessages: 5,
  maxGroupMembers: 50,
  maxDevicesPerAccount: 20,
  maxRecipientsPerDispatch: 50,
  maxStatusViewsMapEntries: 300,
  maxStatusPrivacyHashes: 200,
  editWindowMs: 60 * 60 * 1000,
  deleteForEveryoneWindowMs: 60 * 60 * 1000,
  statusTtlMs: 24 * 60 * 60 * 1000,
} as const;

export const MESSAGE_TYPES = new Set([
  'text',
  'image',
  'audio',
  'video',
  'file',
  'album',
  'contact',
  'location',
  'sticker',
]);

export const GROUP_MESSAGE_TYPES = new Set([...MESSAGE_TYPES, 'system']);
export const CALL_TYPES = new Set(['audio', 'video']);
export const CALL_STATUSES = new Set(['ringing', 'accepted', 'rejected', 'ended', 'missed']);
export const PRIVACY_VISIBILITY = new Set(['everyone', 'contacts', 'nobody']);
export const STATUS_KINDS = new Set(['text', 'image', 'video']);
export const STATUS_PRIVACY_MODES = new Set(['contacts', 'except', 'only']);
export const MEDIA_SCOPES = new Set(['avatar', 'conversation', 'group', 'status', 'channel']);

/**
 * Keys strictly forbidden inside push dispatch requests to enforce masked data-only push invariants.
 */
export const FORBIDDEN_SENSITIVE_KEYS = new Set([
  'text',
  'body',
  'message',
  'content',
  'ciphertext',
  'iv',
  'key',
  'publicKey',
  'privateKey',
  'wrappedPrivateKey',
  'wrapIv',
  'wrapSalt',
  'pinHash',
  'pinSalt',
  'media',
  'mediaData',
  'mediaMeta',
  'imageDataUrl',
  'videoDataUrl',
  'avatarDataUrl',
  'phone',
  'phoneNumber',
  'preview',
  'lastPreview',
  'title',
  'senderName',
  'safeLabel',
  'notification',
]);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: readonly string[]): boolean {
  const allowSet = new Set(allowed);
  return Object.keys(obj).every((k) => allowSet.has(k));
}

export function findForbiddenSensitiveKey(obj: Record<string, unknown>): string | null {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_SENSITIVE_KEYS.has(key)) return key;
    const val = obj[key];
    if (isPlainObject(val)) {
      const nested = findForbiddenSensitiveKey(val);
      if (nested) return nested;
    }
  }
  return null;
}

export function isValidPhoneHash(value: unknown): value is string {
  return typeof value === 'string' && PHONE_HASH_RE.test(value);
}

export function isValidAccountId(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT_ID_RE.test(value);
}

export function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && DEVICE_ID_RE.test(value);
}

export function isValidDocId(value: unknown): value is string {
  return typeof value === 'string' && DOC_ID_RE.test(value);
}

export function isValidConvId(value: unknown): value is string {
  return typeof value === 'string' && CONV_ID_RE.test(value);
}

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

export function isValidFcmToken(value: unknown): value is string {
  return typeof value === 'string' && FCM_TOKEN_RE.test(value) && !/\s/.test(value);
}

export function isValidPlatform(value: unknown): value is PushPlatform {
  return value === 'web' || value === 'android-fcm' || value === 'ios-apns';
}

export function isValidTargetKind(value: unknown): value is PushTargetKind {
  return value === 'direct' || value === 'group' || value === 'call';
}

export function isValidEventType(value: unknown): value is PushEventType {
  return value === 'direct_message' || value === 'group_message' || value === 'call_invite';
}

export function sanitizeDeviceLabel(value: unknown): string {
  if (typeof value !== 'string') return 'Unknown Device';
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 100);
  return cleaned || 'Unknown Device';
}

export function sanitizeText(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  if (cleaned.length > maxLen) return null;
  return cleaned;
}

export function parseSinceParam(raw: unknown): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^\d{10,16}$/.test(trimmed)) {
    const ms = Number(trimmed);
    if (!Number.isFinite(ms) || ms <= 0) return null;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseLimitParam(raw: unknown, fallback: number, max: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.floor(n));
}

export function validatePrivacySettings(value: unknown): value is {
  lastSeen: 'everyone' | 'contacts' | 'nobody';
  avatar: 'everyone' | 'contacts' | 'nobody';
  bio: 'everyone' | 'contacts' | 'nobody';
} {
  if (!isPlainObject(value)) return false;
  if (!hasOnlyAllowedKeys(value, ['lastSeen', 'avatar', 'bio'])) return false;
  return (
    PRIVACY_VISIBILITY.has(String(value.lastSeen)) &&
    PRIVACY_VISIBILITY.has(String(value.avatar)) &&
    PRIVACY_VISIBILITY.has(String(value.bio))
  );
}

export function buildMaskedFcmData(input: {
  eventId: string;
  type: PushEventType;
  targetKind: PushTargetKind;
  targetId: string;
  createdAtMs: number;
}): Record<string, string> {
  return {
    eventId: input.eventId,
    type: input.type,
    targetKind: input.targetKind,
    targetId: input.targetId,
    createdAtMs: String(input.createdAtMs),
    hidePreview: 'true',
  };
}
