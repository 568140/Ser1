/**
 * Shared, UI-independent Push Notification payload & routing contract.
 * Reused across Web FCM, the Service Worker, backend dispatchers,
 * and native Android APK (FCM) integration.
 *
 * PRIVACY INVARIANT:
 * Push payloads MUST NEVER contain message plaintext, media URLs, phone numbers,
 * or encryption keys/ciphertexts.
 */

export type PushEventType = 'direct_message' | 'group_message' | 'call_invite';
export type PushTargetKind = 'direct' | 'group' | 'call';
export type PushPlatform = 'web' | 'android-fcm' | 'ios-apns';

export const PUSH_TARGET_ID_REGEX = /^[a-zA-Z0-9_-]{1,160}$/;
export const PUSH_EVENT_ID_REGEX = /^[a-zA-Z0-9_:.-]{1,200}$/;

export const CALL_NOTIFICATION_CHANNEL = {
  id: 'calls_incoming_v1',
  name: 'المكالمات الواردة',
  importance: 'high' as const,
  type: 'call_invite' as const,
  targetKind: 'call' as const,
} as const;

export const MESSAGE_NOTIFICATION_CHANNEL = {
  id: 'messages_default_v1',
  name: 'الرسائل',
  importance: 'default' as const,
} as const;

export interface SafePushPayload {
  eventId: string;
  type: PushEventType;
  targetKind: PushTargetKind;
  targetId: string;
  createdAtMs: number;
  hidePreview: boolean;
  /** Optional non-sensitive display hint; ignored whenever hidePreview is true. */
  safeLabel?: string;
}

export interface PushNotificationOpenTarget {
  targetKind: PushTargetKind;
  targetId: string;
  eventId?: string;
}

export interface PushDeviceRegistration {
  platform: PushPlatform;
  token: string;
  deviceId: string;
  deviceLabel: string;
  appVersion?: string;
  registeredAtMs: number;
}

export function isValidPushTargetId(value: unknown): value is string {
  return typeof value === 'string' && PUSH_TARGET_ID_REGEX.test(value);
}

export function isValidPushEventId(value: unknown): value is string {
  return typeof value === 'string' && PUSH_EVENT_ID_REGEX.test(value);
}

export function isValidPushTargetKind(value: unknown): value is PushTargetKind {
  return value === 'direct' || value === 'group' || value === 'call';
}

export function isValidPushEventType(value: unknown): value is PushEventType {
  return value === 'direct_message' || value === 'group_message' || value === 'call_invite';
}

/**
 * Strictly strips any unexpected or sensitive fields (e.g. text, body, ciphertext, keys, media, phone).
 * Returns null if the event does not satisfy the minimal safe contract.
 */
export function sanitizePushPayload(raw: unknown): SafePushPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const data =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : obj;

  const rawType = data.type;
  const type: PushEventType = isValidPushEventType(rawType) ? rawType : 'direct_message';
  const defaultKind: PushTargetKind =
    type === 'group_message' ? 'group' : type === 'call_invite' ? 'call' : 'direct';
  const targetKind: PushTargetKind = isValidPushTargetKind(data.targetKind)
    ? data.targetKind
    : defaultKind;

  if (!isValidPushTargetId(data.targetId)) return null;

  const createdRaw = Number(data.createdAtMs);
  const createdAtMs =
    Number.isFinite(createdRaw) && createdRaw > 0 ? Math.floor(createdRaw) : Date.now();

  const fallbackEventId = `${type}_${targetKind}_${data.targetId}_${createdAtMs}`;
  const eventId = isValidPushEventId(data.eventId) ? data.eventId : fallbackEventId;

  // Default to masking content unless explicitly disabled by trusted preference
  const hidePreview =
    data.hidePreview === false || data.hidePreview === 'false' ? false : true;

  // Only allow short, plain labels; drop anything resembling ciphertext, URLs, or long content
  let safeLabel: string | undefined;
  if (!hidePreview && typeof data.safeLabel === 'string') {
    const trimmed = data.safeLabel.trim().slice(0, 48);
    if (trimmed && !/^https?:\/\//i.test(trimmed) && !trimmed.includes(':')) {
      safeLabel = trimmed;
    }
  }

  return {
    eventId,
    type,
    targetKind,
    targetId: data.targetId,
    createdAtMs,
    hidePreview,
    ...(safeLabel ? { safeLabel } : {}),
  };
}

export function buildPushMuteKey(targetKind: PushTargetKind, targetId: string): string {
  if (targetKind === 'group') return `grp:${targetId}`;
  if (targetKind === 'call') return `call:${targetId}`;
  return targetId;
}

export function buildPushEventTag(
  payload: Pick<SafePushPayload, 'targetKind' | 'targetId' | 'eventId'>,
): string {
  return `push:${payload.targetKind}:${payload.targetId}:${payload.eventId}`.slice(0, 128);
}

/**
 * Resolves privacy-safe display title/body. Never exposes message plaintext or encryption data.
 */
export function resolveNotificationDisplay(
  payload: SafePushPayload,
  globalHidePreview = true,
): { title: string; body: string; channelId: string } {
  const mask = globalHidePreview || payload.hidePreview;
  if (payload.type === 'call_invite' || payload.targetKind === 'call') {
    return {
      title: 'آلة حاسبة',
      body: mask ? 'لديك تنبيه وارد' : payload.safeLabel || 'مكالمة واردة',
      channelId: CALL_NOTIFICATION_CHANNEL.id,
    };
  }
  if (payload.type === 'group_message' || payload.targetKind === 'group') {
    return {
      title: mask ? 'آلة حاسبة' : payload.safeLabel || 'مجموعة',
      body: mask ? 'لديك رسالة جديدة' : 'رسالة جديدة في المجموعة',
      channelId: MESSAGE_NOTIFICATION_CHANNEL.id,
    };
  }
  return {
    title: mask ? 'آلة حاسبة' : payload.safeLabel || 'آلة حاسبة',
    body: 'لديك رسالة جديدة',
    channelId: MESSAGE_NOTIFICATION_CHANNEL.id,
  };
}

/**
 * Builds a strictly relative, same-origin URL for notification clicks.
 */
export function buildNotificationOpenUrl(target: PushNotificationOpenTarget): string {
  if (!isValidPushTargetKind(target.targetKind) || !isValidPushTargetId(target.targetId)) {
    return '/';
  }
  const params = new URLSearchParams();
  params.set('openTarget', target.targetKind);
  params.set('targetId', target.targetId);
  if (target.eventId && isValidPushEventId(target.eventId)) {
    params.set('eventId', target.eventId);
  }
  return `/?${params.toString()}`;
}

export function parseNotificationOpenUrl(search: string): PushNotificationOpenTarget | null {
  try {
    const params = new URLSearchParams(search);
    const kind = params.get('openTarget');
    const targetId = params.get('targetId');
    const eventId = params.get('eventId') ?? undefined;
    if (!isValidPushTargetKind(kind) || !isValidPushTargetId(targetId)) {
      return null;
    }
    return {
      targetKind: kind,
      targetId,
      ...(eventId && isValidPushEventId(eventId) ? { eventId } : {}),
    };
  } catch {
    return null;
  }
}

export function buildCallChannelConfig() {
  return { ...CALL_NOTIFICATION_CHANNEL };
}
