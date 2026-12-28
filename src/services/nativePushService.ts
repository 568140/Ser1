/**
 * Native Android FCM integration using @capacitor/push-notifications.
 *
 * Strict permission & privacy guarantees:
 * - NEVER requests POST_NOTIFICATIONS or calls register() at app startup.
 * - Channels (`messages_default_v1`, `calls_incoming_v1`) can be created safely without prompting.
 * - Device tokens are sent ONLY through the existing `registerDeviceWithBackend` using
 *   the verified ECDH Challenge–Response Bearer session (`platform: 'android-fcm'`).
 * - Incoming notification taps are validated and queued strictly in memory until the user
 *   enters the calculator secret code and unlocks the vault.
 */

import { PushNotifications, type ActionPerformed, type Token } from '@capacitor/push-notifications';
import {
  checkNativeMediaPermissions,
  consumeNativeLaunchTarget,
  isCapacitorAndroid,
  markNativeNotificationsPrompted,
  type NativePermissionState,
} from './nativeAndroidBridge';
import {
  CALL_NOTIFICATION_CHANNEL,
  isValidPushEventId,
  isValidPushTargetId,
  isValidPushTargetKind,
  MESSAGE_NOTIFICATION_CHANNEL,
  type PushNotificationOpenTarget,
} from './pushContract';
import {
  registerDeviceWithBackend,
  type PushRegistrationResult,
} from './pushNotificationService';
import { detectDeviceLabel, getOrCreateDeviceSessionId } from './localPrefs';

const APP_VERSION = '1.0';
const TOKEN_WAIT_TIMEOUT_MS = 12_000;

export async function ensureNativeNotificationChannels(): Promise<void> {
  if (!isCapacitorAndroid()) return;
  try {
    await PushNotifications.createChannel({
      id: MESSAGE_NOTIFICATION_CHANNEL.id,
      name: MESSAGE_NOTIFICATION_CHANNEL.name,
      description: 'تنبيهات الرسائل الجديدة (بمحتوى مخفي لحماية الخصوصية)',
      importance: 3, // DEFAULT
      visibility: 0, // VISIBILITY_PRIVATE
      vibration: true,
    });
    await PushNotifications.createChannel({
      id: CALL_NOTIFICATION_CHANNEL.id,
      name: CALL_NOTIFICATION_CHANNEL.name,
      description: 'تنبيهات المكالمات الصوتية والمرئية الواردة',
      importance: 4, // HIGH
      visibility: 0, // VISIBILITY_PRIVATE
      vibration: true,
    });
  } catch {
    // Channels are also created natively in MainActivity.onCreate()
  }
}

export async function getNativePushPermissionState(): Promise<NativePermissionState> {
  if (!isCapacitorAndroid()) return 'unsupported';
  try {
    const detailed = await checkNativeMediaPermissions();
    if (detailed.notifications !== 'unsupported') {
      return detailed.notifications;
    }
    const status = await PushNotifications.checkPermissions();
    if (status.receive === 'granted') return 'granted';
    if (status.receive === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

/**
 * Explicitly requests POST_NOTIFICATIONS (Android 13+), obtains an FCM token,
 * and registers it with the existing Vercel Push API via ECDH session auth.
 * MUST ONLY be invoked from an explicit user click inside Chat Settings.
 */
export async function registerNativeAndroidPush(params: {
  phoneHash: string;
  deviceLabel?: string;
}): Promise<PushRegistrationResult & { permissionState?: NativePermissionState }> {
  if (!isCapacitorAndroid()) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'إشعارات Android الأصلية متاحة فقط داخل تطبيق APK.',
    };
  }

  await ensureNativeNotificationChannels();

  let current = await getNativePushPermissionState();
  if (current === 'permanently_denied') {
    return {
      ok: false,
      reason: 'permission_denied',
      permissionState: 'permanently_denied',
      message:
        'إذن الإشعارات مرفوض بشكل دائم من إعدادات الهاتف. افتح إعدادات التطبيق لتفعيله يدوياً.',
    };
  }

  if (current !== 'granted') {
    await markNativeNotificationsPrompted();
    try {
      const perm = await PushNotifications.requestPermissions();
      if (perm.receive !== 'granted') {
        const after = await getNativePushPermissionState();
        return {
          ok: false,
          reason: 'permission_denied',
          permissionState: after,
          message:
            after === 'permanently_denied'
              ? 'تم رفض إذن الإشعارات نهائياً. يمكنك تفعيله من إعدادات التطبيق في Android.'
              : 'لم يتم منح إذن الإشعارات. يمكنك متابعة استخدام الحاسبة والمحادثات بشكل طبيعي.',
        };
      }
      current = 'granted';
    } catch {
      return {
        ok: false,
        reason: 'permission_denied',
        permissionState: 'denied',
        message: 'تعذر طلب إذن الإشعارات على هذا الجهاز.',
      };
    }
  }

  let fcmToken = '';
  let regErrorMsg = '';

  try {
    fcmToken = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const cleanup: Array<() => Promise<void>> = [];

      const finish = (err?: Error, value?: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        cleanup.forEach((fn) => {
          void fn().catch(() => {});
        });
        if (err) reject(err);
        else resolve(value ?? '');
      };

      const timer = window.setTimeout(() => {
        finish(
          new Error(
            'انتهت مهلة الحصول على رمز FCM. تأكد من إضافة google-services.json وبناء APK مع اتصال الإنترنت.',
          ),
        );
      }, TOKEN_WAIT_TIMEOUT_MS);

      void Promise.all([
        PushNotifications.addListener('registration', (token: Token) => {
          finish(undefined, token.value);
        }),
        PushNotifications.addListener('registrationError', (err: { error?: string }) => {
          finish(
            new Error(
              err?.error ||
                'تعذر التسجيل في Firebase Cloud Messaging — تحقق من ملف google-services.json.',
            ),
          );
        }),
      ])
        .then(([okHandle, errHandle]) => {
          cleanup.push(() => okHandle.remove(), () => errHandle.remove());
          return PushNotifications.register();
        })
        .catch((err) => {
          finish(err instanceof Error ? err : new Error('فشل بدء تسجيل FCM.'));
        });
    });
  } catch (err) {
    regErrorMsg =
      err instanceof Error ? err.message : 'تعذر إصدار رمز FCM من خدمات Google على هذا الجهاز.';
  }

  if (!fcmToken) {
    return {
      ok: false,
      reason: 'token_error',
      permissionState: current,
      message: regErrorMsg || 'لم يرجع Firebase Cloud Messaging رمزاً صالحاً لهذا الجهاز.',
    };
  }

  const backendResult = await registerDeviceWithBackend(params.phoneHash, {
    platform: 'android-fcm',
    token: fcmToken,
    deviceId: getOrCreateDeviceSessionId(),
    deviceLabel: (params.deviceLabel || detectDeviceLabel()).slice(0, 100),
    appVersion: APP_VERSION,
    registeredAtMs: Date.now(),
  });

  return {
    ...backendResult,
    permissionState: current,
  };
}

/**
 * Listens for native notification taps (warm-start and cold-start).
 * Never auto-opens chats or reveals content — caller holds target until vault is unlocked.
 */
export function subscribeNativePushOpenTarget(
  onTarget: (target: PushNotificationOpenTarget) => void,
): () => void {
  if (!isCapacitorAndroid()) return () => {};
  let disposed = false;
  let removeListener: (() => Promise<void>) | null = null;

  void consumeNativeLaunchTarget().then((target) => {
    if (!disposed && target) onTarget(target);
  });

  void PushNotifications.addListener(
    'pushNotificationActionPerformed',
    (action: ActionPerformed) => {
      const data = (action.notification?.data ?? {}) as Record<string, unknown>;
      if (!isValidPushTargetKind(data.targetKind) || !isValidPushTargetId(data.targetId)) {
        return;
      }
      const eventId = isValidPushEventId(data.eventId) ? data.eventId : undefined;
      onTarget({
        targetKind: data.targetKind,
        targetId: data.targetId,
        ...(eventId ? { eventId } : {}),
      });
    },
  )
    .then((handle) => {
      if (disposed) {
        void handle.remove().catch(() => {});
      } else {
        removeListener = () => handle.remove();
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (removeListener) void removeListener().catch(() => {});
  };
}

export async function unregisterNativeAndroidPush(): Promise<void> {
  if (!isCapacitorAndroid()) return;
  try {
    await PushNotifications.unregister();
  } catch {
    // Non-fatal
  }
}
