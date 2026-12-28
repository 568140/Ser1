import type { PushTargetKind } from '../services/pushContract';
import { getActiveServiceWorkerRegistration } from '../services/offlineWorker';

/**
 * Browser Notification API helper with lock-screen privacy masking by default.
 * Prefers ServiceWorkerRegistration.showNotification (required on Android Chrome)
 * with graceful fallback to the Notification constructor.
 * Never reveals sensitive message plaintext when hidePreview is true.
 */
export function supportsBrowserNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!supportsBrowserNotifications()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!supportsBrowserNotifications()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showPrivateNotification(params: {
  enabled: boolean;
  hidePreview: boolean;
  title: string;
  body: string;
  tag: string;
  forceEvenIfVisible?: boolean;
  silent?: boolean;
  data?: {
    targetKind?: PushTargetKind;
    targetId?: string;
    eventId?: string;
  };
}): void {
  if (!params.enabled || !supportsBrowserNotifications()) return;
  if (Notification.permission !== 'granted') return;
  if (!params.forceEvenIfVisible && typeof document !== 'undefined' && document.visibilityState === 'visible') {
    return;
  }

  const safeTitle = params.hidePreview ? 'آلة حاسبة' : params.title;
  const safeBody = params.hidePreview ? 'لديك تنبيه جديد' : params.body;
  const options: NotificationOptions = {
    body: safeBody,
    tag: params.tag,
    silent: params.silent ?? true,
    ...(params.data ? { data: params.data } : {}),
  };

  const fallbackConstructor = () => {
    try {
      const notif = new Notification(safeTitle, options);
      notif.onclick = () => {
        window.focus();
        notif.close();
      };
    } catch {
      // Gracefully ignore blocked notification constructors (e.g., restricted iframes)
    }
  };

  void getActiveServiceWorkerRegistration(800)
    .then((reg) => {
      if (reg && typeof reg.showNotification === 'function') {
        return reg.showNotification(safeTitle, options).catch(() => {
          fallbackConstructor();
        });
      }
      fallbackConstructor();
      return undefined;
    })
    .catch(() => {
      fallbackConstructor();
    });
}

