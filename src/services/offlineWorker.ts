import {
  isValidPushEventId,
  isValidPushTargetId,
  isValidPushTargetKind,
  type PushNotificationOpenTarget,
} from './pushContract';

export const SW_UPDATE_EVENT = 'app-sw-update-available';

export interface SwPushPrefsPayload {
  enabled: boolean;
  hidePreview: boolean;
  mutedKeys: string[];
}

function isCapacitorAndroid(): boolean {
  if (typeof globalThis === 'undefined') return false;
  const cap = (globalThis as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }).Capacitor;
  if (!cap) return false;
  const isNative = typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform() : false;
  const platform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
  return isNative && platform === 'android';
}

/**
 * Registers the versioned offline app-shell Service Worker safely in production web builds.
 * Disabled strictly inside Capacitor Android native container.
 * Never forces an automatic page reload while a user session is active.
 */
export function registerOfflineShellSW(): void {
  if (isCapacitorAndroid()) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((registration) => {
        const notifyWaiting = (worker: ServiceWorker | null) => {
          if (!worker || !navigator.serviceWorker.controller) return;
          window.dispatchEvent(
            new CustomEvent(SW_UPDATE_EVENT, { detail: { worker } }),
          );
        };

        if (registration.waiting) {
          notifyWaiting(registration.waiting);
        }

        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed') {
              notifyWaiting(installing);
            }
          });
        });

        // Gently check for new shell versions whenever connectivity returns.
        window.addEventListener('online', () => {
          void registration.update().catch(() => {
            // Non-blocking background update check
          });
        });
      })
      .catch(() => {
        // SW registration must never break app startup
      });
  });
}

/**
 * Returns the active existing `/sw.js` ServiceWorkerRegistration without hanging
 * in dev environments or restricted iframes where no Service Worker is installed.
 */
export async function getActiveServiceWorkerRegistration(
  timeoutMs = 2000,
): Promise<ServiceWorkerRegistration | null> {
  if (isCapacitorAndroid()) return null;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing?.active) return existing;
    if (!existing) return null;

    const readyPromise = navigator.serviceWorker.ready;
    const timeoutPromise = new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), timeoutMs);
    });
    const resolved = await Promise.race([readyPromise, timeoutPromise]);
    return resolved ?? existing;
  } catch {
    return null;
  }
}

/**
 * Syncs non-sensitive notification preferences (enabled flag, privacy masking, active mute keys)
 * to the Service Worker's in-memory state so background push events respect user mutes.
 */
export async function syncPushPrefsToSW(prefs: SwPushPrefsPayload): Promise<void> {
  if (isCapacitorAndroid()) return;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const safeMuted = Array.isArray(prefs.mutedKeys)
      ? prefs.mutedKeys.filter((k) => typeof k === 'string' && k.length > 0 && k.length <= 200).slice(0, 500)
      : [];
    const message = {
      type: 'SYNC_PUSH_PREFS',
      enabled: Boolean(prefs.enabled),
      hidePreview: Boolean(prefs.hidePreview),
      mutedKeys: safeMuted,
    };
    const controller = navigator.serviceWorker.controller;
    if (controller) {
      controller.postMessage(message);
      return;
    }
    const reg = await getActiveServiceWorkerRegistration(1200);
    reg?.active?.postMessage(message);
  } catch {
    // Non-fatal sync
  }
}

/**
 * Subscribes to validated notification-click open targets forwarded by `/sw.js`.
 */
export function subscribePushOpenTarget(
  handler: (target: PushNotificationOpenTarget) => void,
): () => void {
  if (isCapacitorAndroid()) return () => {};
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {};
  }
  const onMessage = (event: MessageEvent) => {
    const data = event.data as Record<string, unknown> | null;
    if (!data || data.type !== 'OPEN_NOTIFICATION_TARGET') return;
    if (!isValidPushTargetKind(data.targetKind) || !isValidPushTargetId(data.targetId)) return;
    const eventId = isValidPushEventId(data.eventId) ? data.eventId : undefined;
    handler({
      targetKind: data.targetKind,
      targetId: data.targetId,
      ...(eventId ? { eventId } : {}),
    });
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  return () => navigator.serviceWorker.removeEventListener('message', onMessage);
}
