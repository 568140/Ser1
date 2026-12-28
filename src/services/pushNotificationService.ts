/**
 * Platform-independent Push Notification & FCM Device Registration service.
 *
 * Security & Honesty Boundaries:
 * - Reuses the existing Firebase app (`src/firebase.ts`) and existing `/sw.js` Service Worker.
 * - Never embeds service account keys or server secrets in the client bundle.
 * - Never trusts bare `phoneHash` alone as server authorization and never writes FCM tokens
 *   to unauthenticated Firestore collections.
 * - Device registration sends tokens only to a verified server endpoint with a Bearer auth token
 *   provider hook (`getAuthBearerToken`), ready for Firebase Auth + Cloud Functions / backend API
 *   and future native Android APK (`platform: 'android-fcm'`).
 */

import {
  deleteToken,
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type Messaging,
} from 'firebase/messaging';
import { app } from '../firebase';
import { getActiveServiceWorkerRegistration } from './offlineWorker';
import {
  isValidPushEventId,
  isValidPushTargetId,
  sanitizePushPayload,
  type PushDeviceRegistration,
  type PushEventType,
  type PushPlatform,
  type PushTargetKind,
  type SafePushPayload,
} from './pushContract';
import { detectDeviceLabel, getOrCreateDeviceSessionId } from './localPrefs';
import { getLastPushSessionError, type PushSessionErrorInfo } from './pushSessionClient';
import { isCapacitorAndroid } from './nativeAndroidBridge';

function formatSafePushSessionError(err: PushSessionErrorInfo | null): string {
  if (!err) {
    return 'لم يتم ربط رمز الجهاز بالخادم لعدم توفر جلسة Bearer صالحة عبر ECDH — تأكد من فتح الخزنة وضبط متغيرات الخادم (PUSH_AUTH_MODE وPUSH_SESSION_SECRET وبيانات Service Account).';
  }
  const statusPart = err.status ? ` (HTTP ${err.status}, code: ${err.code})` : ` (code: ${err.code})`;
  if (err.step === 'challenge') {
    return `فشل طلب التحدي /api/push/challenge${statusPart}.`;
  }
  if (err.step === 'session') {
    return `فشل إصدار جلسة /api/push/session${statusPart}.`;
  }
  if (err.step === 'network') {
    if (err.code === 'challenge_network_error') {
      return `تعذر الاتصال بالشبكة أثناء طلب /api/push/challenge${statusPart}.`;
    }
    if (err.code === 'session_network_error') {
      return `تعذر الاتصال بالشبكة أثناء طلب /api/push/session${statusPart}.`;
    }
    return `تعذر الاتصال بالخادم أثناء تهيئة جلسة الدفع${statusPart}.`;
  }
  if (err.step === 'invalid_response') {
    return `استجابة غير صالحة من خادم Push API${statusPart}.`;
  }
  if (err.step === 'crypto') {
    return `تعذر حساب إثبات ECDH على الجهاز${statusPart}.`;
  }
  if (err.step === 'context') {
    return `جلسة الخزنة غير جاهزة بعد لإصدار رمز Push${statusPart}.`;
  }
  return `عنوان خادم Push API غير مضبوط${statusPart}.`;
}

export type PushRegistrationFailureReason =
  | 'unsupported'
  | 'permission_denied'
  | 'missing_vapid_key'
  | 'service_worker_unavailable'
  | 'token_error'
  | 'auth_required'
  | 'backend_not_configured'
  | 'network_error';

export interface PushRegistrationResult {
  ok: boolean;
  reason?: PushRegistrationFailureReason;
  message: string;
  tokenObtained?: boolean;
  device?: PushDeviceRegistration;
}

export interface PushCapabilityStatus {
  browserSupported: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  vapidConfigured: boolean;
  backendConfigured: boolean;
  serverAuthAvailable: boolean;
  activeServiceWorker: boolean;
  fcmTokenStoredLocally: boolean;
  platform: PushPlatform;
}

export interface PushDispatchRequest {
  eventId: string;
  type: PushEventType;
  targetKind: PushTargetKind;
  targetId: string;
  recipientIds: string[];
  createdAtMs?: number;
}

export interface PushDeviceRegistryAdapter {
  registerDevice(params: {
    registration: PushDeviceRegistration;
    authBearerToken: string;
  }): Promise<void>;
  unregisterDevice(params: {
    platform: PushPlatform;
    deviceId: string;
    token?: string;
    authBearerToken: string;
  }): Promise<void>;
  dispatchEvent?(params: {
    event: PushDispatchRequest;
    senderDeviceId: string;
    authBearerToken: string;
  }): Promise<{ ok: boolean; deduplicated?: boolean; sent?: number }>;
}

const LOCAL_FCM_META_PREFIX = 'fcm_device_meta_v1::';

function getConfiguredVapidKey(): string {
  return ((import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined) ?? '').trim();
}

function resolvePushApiBase(): string | null {
  const configured = ((import.meta.env.VITE_PUSH_API_BASE_URL as string | undefined) ?? '').trim();
  if (configured) {
    if (isCapacitorAndroid()) {
      try {
        const parsed = new URL(configured);
        if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
          return null;
        }
      } catch {
        return null;
      }
    }
    return configured;
  }
  // Never fall back to relative "/" inside Capacitor Android (origin is https://localhost).
  if (isCapacitorAndroid()) return null;
  if (import.meta.env.PROD) return '/';
  return null;
}

function normalizePushApiPrefix(baseUrl: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed || trimmed === '/') return '';
  return trimmed.replace(/\/+$/, '');
}

function readLocalRegistrationMeta(phoneHash: string): {
  deviceId: string;
  platform: PushPlatform;
  registeredAtMs: number;
  syncedToServer: boolean;
} | null {
  if (!phoneHash || !/^[a-f0-9]{64}$/.test(phoneHash)) return null;
  try {
    const raw = localStorage.getItem(`${LOCAL_FCM_META_PREFIX}${phoneHash}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      deviceId?: string;
      platform?: PushPlatform;
      registeredAtMs?: number;
      syncedToServer?: boolean;
    };
    if (!parsed.deviceId || !parsed.platform) return null;
    return {
      deviceId: parsed.deviceId,
      platform: parsed.platform,
      registeredAtMs: Number(parsed.registeredAtMs) || 0,
      syncedToServer: Boolean(parsed.syncedToServer),
    };
  } catch {
    return null;
  }
}

function writeLocalRegistrationMeta(
  phoneHash: string,
  meta: {
    deviceId: string;
    platform: PushPlatform;
    registeredAtMs: number;
    syncedToServer: boolean;
  } | null,
): void {
  if (!phoneHash || !/^[a-f0-9]{64}$/.test(phoneHash)) return;
  try {
    const key = `${LOCAL_FCM_META_PREFIX}${phoneHash}`;
    if (!meta) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(meta));
  } catch {
    // Non-fatal storage failure
  }
}

/**
 * Default HTTP adapter for future authenticated backend / Vercel API / Cloud Functions.
 * Requires a verified `Authorization: Bearer <token>` header; never relies on phoneHash alone.
 */
class PushHttpError extends Error {
  status: number;
  constructor(status: number, action: string) {
    super(`push_${action}_http_${status}`);
    this.status = status;
  }
}

function createHttpRegistryAdapter(baseUrl: string): PushDeviceRegistryAdapter {
  const cleanPrefix = normalizePushApiPrefix(baseUrl);
  return {
    async registerDevice({ registration, authBearerToken }) {
      const res = await fetch(`${cleanPrefix}/api/push/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authBearerToken}`,
        },
        body: JSON.stringify({
          platform: registration.platform,
          token: registration.token,
          deviceId: registration.deviceId,
          deviceLabel: registration.deviceLabel,
          ...(registration.appVersion ? { appVersion: registration.appVersion } : {}),
        }),
      });
      if (!res.ok) {
        throw new PushHttpError(res.status, 'register');
      }
    },
    async unregisterDevice({ platform, deviceId, token, authBearerToken }) {
      const res = await fetch(`${cleanPrefix}/api/push/unregister`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authBearerToken}`,
        },
        body: JSON.stringify({
          platform,
          deviceId,
          ...(token ? { token } : {}),
        }),
      });
      if (!res.ok) {
        throw new PushHttpError(res.status, 'unregister');
      }
    },
    async dispatchEvent({ event, senderDeviceId, authBearerToken }) {
      // Strictly metadata-only payload: zero message text, media, phone numbers, or E2EE keys.
      const res = await fetch(`${cleanPrefix}/api/push/dispatch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authBearerToken}`,
        },
        body: JSON.stringify({
          eventId: event.eventId,
          type: event.type,
          targetKind: event.targetKind,
          targetId: event.targetId,
          recipientIds: event.recipientIds,
          senderDeviceId,
          createdAtMs: event.createdAtMs ?? Date.now(),
        }),
      });
      if (!res.ok) {
        throw new PushHttpError(res.status, 'dispatch');
      }
      return (await res.json()) as { ok: boolean; deduplicated?: boolean; sent?: number };
    },
  };
}

let cachedMessaging: Messaging | null = null;
let activeRegistryAdapter: PushDeviceRegistryAdapter | null = null;
let activeAuthTokenProvider: (() => Promise<string | null>) | null = null;

/**
 * Plug-in point for future native Android APK bridge or Firebase Auth ID token provider.
 */
export function configurePushIntegration(options: {
  registryAdapter?: PushDeviceRegistryAdapter | null;
  getAuthBearerToken?: (() => Promise<string | null>) | null;
}): void {
  if (options.registryAdapter !== undefined) {
    activeRegistryAdapter = options.registryAdapter;
  }
  if (options.getAuthBearerToken !== undefined) {
    activeAuthTokenProvider = options.getAuthBearerToken;
  }
}

async function getMessagingInstance(): Promise<Messaging | null> {
  if (cachedMessaging) return cachedMessaging;
  try {
    const supported = await isSupported();
    if (!supported) return null;
    cachedMessaging = getMessaging(app);
    return cachedMessaging;
  } catch {
    return null;
  }
}

export async function getPushCapabilityStatus(
  phoneHash?: string,
): Promise<PushCapabilityStatus> {
  let browserSupported = false;
  try {
    browserSupported =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      (await isSupported());
  } catch {
    browserSupported = false;
  }
  const notificationPermission: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';
  const swReg = await getActiveServiceWorkerRegistration();
  const localMeta = phoneHash ? readLocalRegistrationMeta(phoneHash) : null;
  const backendConfigured = Boolean(activeRegistryAdapter || resolvePushApiBase());

  return {
    browserSupported: isCapacitorAndroid() ? true : browserSupported,
    notificationPermission,
    vapidConfigured: Boolean(getConfiguredVapidKey()),
    backendConfigured,
    serverAuthAvailable: Boolean(activeAuthTokenProvider),
    activeServiceWorker: Boolean(swReg),
    fcmTokenStoredLocally: Boolean(localMeta?.syncedToServer),
    platform: isCapacitorAndroid() ? 'android-fcm' : 'web',
  };
}

/**
 * Requests an FCM Web Push token reusing the EXISTING `/sw.js` ServiceWorkerRegistration.
 * Never requests Notification permission automatically — call only from an explicit user action.
 */
export async function registerWebPushDevice(params: {
  phoneHash: string;
  deviceLabel?: string;
}): Promise<PushRegistrationResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'هذا المتصفح لا يدعم إشعارات الدفع الخارجية (FCM).',
    };
  }
  if (Notification.permission !== 'granted') {
    return {
      ok: false,
      reason: 'permission_denied',
      message: 'يجب منح إذن الإشعارات أولاً قبل تفعيل إشعارات الخلفية.',
    };
  }

  const vapidKey = getConfiguredVapidKey();
  if (!vapidKey) {
    return {
      ok: false,
      reason: 'missing_vapid_key',
      message:
        'مفتاح Web Push العام (VITE_FIREBASE_VAPID_KEY) غير مهيأ بعد — الإشعارات المحلية أثناء فتح التبويب تعمل، وإشعارات إغلاق التطبيق تنتظر إعداده.',
    };
  }

  const messaging = await getMessagingInstance();
  if (!messaging) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'المتصفح الحالي لا يدعم Firebase Cloud Messaging.',
    };
  }

  const swReg = await getActiveServiceWorkerRegistration();
  if (!swReg) {
    return {
      ok: false,
      reason: 'service_worker_unavailable',
      message:
        'تعذر العثور على عامل الخدمة (/sw.js) النشط — يعمل FCM في الخلفية ضمن نسخة الإنتاج (Production Build) عبر HTTPS.',
    };
  }

  let fcmToken = '';
  try {
    fcmToken = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg,
    });
  } catch {
    return {
      ok: false,
      reason: 'token_error',
      message: 'تعذر إصدار رمز الجهاز من Firebase Cloud Messaging.',
    };
  }

  if (!fcmToken) {
    return {
      ok: false,
      reason: 'token_error',
      message: 'لم يرجع Firebase Cloud Messaging رمزاً صالحاً لهذا الجهاز.',
    };
  }

  const registration: PushDeviceRegistration = {
    platform: 'web',
    token: fcmToken,
    deviceId: getOrCreateDeviceSessionId(),
    deviceLabel: (params.deviceLabel || detectDeviceLabel()).slice(0, 100),
    registeredAtMs: Date.now(),
  };

  return registerDeviceWithBackend(params.phoneHash, registration);
}

/**
 * Shared platform-agnostic device registration entry point.
 * Ready for future native Android APK integration (`platform: 'android-fcm'`).
 */
export async function registerDeviceWithBackend(
  phoneHash: string,
  registration: PushDeviceRegistration,
): Promise<PushRegistrationResult> {
  const apiBase = resolvePushApiBase();
  const adapter =
    activeRegistryAdapter ?? (apiBase ? createHttpRegistryAdapter(apiBase) : null);

  if (!adapter) {
    writeLocalRegistrationMeta(phoneHash, {
      deviceId: registration.deviceId,
      platform: registration.platform,
      registeredAtMs: registration.registeredAtMs,
      syncedToServer: false,
    });
    return {
      ok: false,
      reason: 'backend_not_configured',
      tokenObtained: true,
      device: registration,
      message:
        'تم تجهيز رمز الجهاز بنجاح، لكن عنوان خادم Push API (VITE_PUSH_API_BASE_URL) غير مضبوط في بيئة التطوير الحالية.',
    };
  }

  const bearer = activeAuthTokenProvider ? await activeAuthTokenProvider() : null;
  if (!bearer) {
    writeLocalRegistrationMeta(phoneHash, {
      deviceId: registration.deviceId,
      platform: registration.platform,
      registeredAtMs: registration.registeredAtMs,
      syncedToServer: false,
    });
    return {
      ok: false,
      reason: 'auth_required',
      tokenObtained: true,
      device: registration,
      message: formatSafePushSessionError(getLastPushSessionError()),
    };
  }

  try {
    await adapter.registerDevice({ registration, authBearerToken: bearer });
    writeLocalRegistrationMeta(phoneHash, {
      deviceId: registration.deviceId,
      platform: registration.platform,
      registeredAtMs: registration.registeredAtMs,
      syncedToServer: true,
    });
    return {
      ok: true,
      tokenObtained: true,
      device: registration,
      message: 'تم تسجيل الجهاز لاستقبال إشعارات الدفع الخارجية بنجاح.',
    };
  } catch (err) {
    if (err instanceof PushHttpError) {
      if (err.status === 401) {
        return {
          ok: false,
          reason: 'auth_required',
          tokenObtained: true,
          message: 'رفض الخادم رمز المصادقة (401) — يجب تمرير جلسة Bearer موثّقة وصالحة.',
        };
      }
      if (err.status === 403) {
        return {
          ok: false,
          reason: 'auth_required',
          tokenObtained: true,
          message: 'تم رفض ربط رمز الجهاز بهذا الحساب أو من هذا النطاق (403).',
        };
      }
      if (err.status === 429) {
        return {
          ok: false,
          reason: 'network_error',
          tokenObtained: true,
          message: 'تم تجاوز حد الطلبات أو حد الأجهزة المسموح بها لهذا الحساب (429).',
        };
      }
      if (err.status === 503) {
        return {
          ok: false,
          reason: 'backend_not_configured',
          tokenObtained: true,
          message:
            'واجهات API موجودة لكن متغيرات الخادم (المخزن الدائم أو محقق Bearer) غير مكتملة بعد (503).',
        };
      }
    }
    return {
      ok: false,
      reason: 'network_error',
      tokenObtained: true,
      message: 'تعذر تسجيل رمز الجهاز على الخادم حالياً.',
    };
  }
}

/**
 * Best-effort, metadata-only push dispatch hook invoked after a direct or group message commits.
 * Never throws, never delays message sending, and stays completely silent when push auth/backend
 * are not configured yet.
 */
export async function dispatchPushEvent(event: PushDispatchRequest): Promise<void> {
  const apiBase = resolvePushApiBase();
  const adapter =
    activeRegistryAdapter ?? (apiBase ? createHttpRegistryAdapter(apiBase) : null);
  if (!adapter?.dispatchEvent || !activeAuthTokenProvider) return;
  if (!isValidPushEventId(event.eventId) || !isValidPushTargetId(event.targetId)) return;

  const recipients = Array.from(
    new Set(event.recipientIds.filter((id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(id))),
  ).slice(0, 50);
  if (recipients.length === 0) return;

  try {
    const bearer = await activeAuthTokenProvider();
    if (!bearer) return;
    await adapter.dispatchEvent({
      event: {
        eventId: event.eventId,
        type: event.type,
        targetKind: event.targetKind,
        targetId: event.targetId,
        recipientIds: recipients,
        createdAtMs: event.createdAtMs ?? Date.now(),
      },
      senderDeviceId: getOrCreateDeviceSessionId(),
      authBearerToken: bearer,
    });
  } catch {
    // Non-blocking best-effort dispatch; message delivery in Firestore is unaffected.
  }
}

/**
 * Unregisters this device cleanly from FCM and backend (when configured with verified auth).
 */
export async function unregisterPushDevice(
  phoneHash: string,
  platform: PushPlatform = 'web',
): Promise<void> {
  const deviceId = getOrCreateDeviceSessionId();
  const apiBase = resolvePushApiBase();
  const adapter =
    activeRegistryAdapter ?? (apiBase ? createHttpRegistryAdapter(apiBase) : null);

  if (adapter && activeAuthTokenProvider) {
    try {
      const bearer = await activeAuthTokenProvider();
      if (bearer) {
        await adapter.unregisterDevice({ platform, deviceId, authBearerToken: bearer });
      }
    } catch {
      // Non-fatal teardown
    }
  }

  if (platform === 'web') {
    const messaging = await getMessagingInstance();
    if (messaging) {
      try {
        await deleteToken(messaging);
      } catch {
        // Non-fatal token cleanup
      }
    }
  }

  writeLocalRegistrationMeta(phoneHash, null);
}

/**
 * Listens for foreground FCM messages and strictly sanitizes payloads before handing to UI.
 */
export async function subscribeForegroundPush(
  onPayload: (payload: SafePushPayload) => void,
): Promise<() => void> {
  if (isCapacitorAndroid()) return () => {};
  const messaging = await getMessagingInstance();
  if (!messaging) return () => {};
  try {
    const unsub = onMessage(messaging, (message) => {
      const safe = sanitizePushPayload(message);
      if (safe) onPayload(safe);
    });
    return unsub;
  } catch {
    return () => {};
  }
}
