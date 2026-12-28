import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  isValidPushEventId,
  isValidPushTargetId,
  isValidPushTargetKind,
  type PushNotificationOpenTarget,
} from './pushContract';

export type NativePermissionState =
  | 'granted'
  | 'denied'
  | 'prompt'
  | 'permanently_denied'
  | 'unsupported';

interface KeystoreEnvelope {
  __ks: 1;
  iv: string;
  ciphertext: string;
}

interface VaultSecurityPluginInterface {
  isKeystoreAvailable(): Promise<{ available: boolean }>;
  encryptSecret(options: { plaintext: string }): Promise<{ v: number; iv: string; ciphertext: string }>;
  decryptSecret(options: { ciphertext: string; iv: string }): Promise<{ plaintext: string }>;
  setScreenProtection(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  consumePendingLaunchTarget(): Promise<{ target?: Record<string, unknown> }>;
  checkMediaPermissions(): Promise<{
    camera: NativePermissionState;
    microphone: NativePermissionState;
    notifications: NativePermissionState;
  }>;
  markNotificationsPrompted(): Promise<void>;
  requestCameraPermission(): Promise<{ status: NativePermissionState }>;
  requestMicrophonePermission(): Promise<{ status: NativePermissionState }>;
  openAppSettings(): Promise<void>;
}

const VaultSecurity = registerPlugin<VaultSecurityPluginInterface>('VaultSecurity');

export function isCapacitorAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function isCapacitorNative(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() !== 'web';
  } catch {
    return false;
  }
}

export async function isNativeKeystoreAvailable(): Promise<boolean> {
  if (!isCapacitorAndroid()) return false;
  try {
    const res = await VaultSecurity.isKeystoreAvailable();
    return Boolean(res?.available);
  } catch {
    return false;
  }
}

/**
 * Encrypts a local sensitive payload string using the hardware/OS-backed Android Keystore key.
 * Returns a versioned JSON envelope marker so legacy unencrypted reads stay 100% compatible.
 * On non-Android platforms returns the input unchanged.
 */
export async function wrapWithNativeKeystore(plaintext: string): Promise<string> {
  if (!isCapacitorAndroid()) return plaintext;
  try {
    const res = await VaultSecurity.encryptSecret({ plaintext });
    if (res?.ciphertext && res?.iv) {
      const envelope: KeystoreEnvelope = {
        __ks: 1,
        iv: res.iv,
        ciphertext: res.ciphertext,
      };
      return JSON.stringify(envelope);
    }
  } catch {
    // Graceful fallback: never lose user data if Keystore is temporarily unavailable
  }
  return plaintext;
}

/**
 * Decrypts a Keystore-wrapped local payload string when present.
 * Transparently returns legacy unwrapped strings intact for backward compatibility.
 */
export async function unwrapWithNativeKeystore(stored: string): Promise<string> {
  if (!stored || stored[0] !== '{') return stored;
  try {
    const parsed = JSON.parse(stored) as Partial<KeystoreEnvelope>;
    if (parsed && parsed.__ks === 1 && typeof parsed.ciphertext === 'string' && typeof parsed.iv === 'string') {
      if (!isCapacitorAndroid()) return stored;
      const res = await VaultSecurity.decryptSecret({
        ciphertext: parsed.ciphertext,
        iv: parsed.iv,
      });
      return typeof res?.plaintext === 'string' ? res.plaintext : stored;
    }
  } catch {
    // Not a Keystore envelope or legacy plain string
  }
  return stored;
}

export async function setNativeScreenProtection(enabled: boolean): Promise<void> {
  if (!isCapacitorAndroid()) return;
  try {
    await VaultSecurity.setScreenProtection({ enabled });
  } catch {
    // Non-fatal
  }
}

export async function checkNativeMediaPermissions(): Promise<{
  camera: NativePermissionState;
  microphone: NativePermissionState;
  notifications: NativePermissionState;
}> {
  if (!isCapacitorAndroid()) {
    return {
      camera: 'unsupported',
      microphone: 'unsupported',
      notifications: 'unsupported',
    };
  }
  try {
    return await VaultSecurity.checkMediaPermissions();
  } catch {
    return {
      camera: 'unsupported',
      microphone: 'unsupported',
      notifications: 'unsupported',
    };
  }
}

export async function markNativeNotificationsPrompted(): Promise<void> {
  if (!isCapacitorAndroid()) return;
  try {
    await VaultSecurity.markNotificationsPrompted();
  } catch {
    // Non-fatal
  }
}

export async function requestNativeCameraPermission(): Promise<NativePermissionState> {
  if (!isCapacitorAndroid()) return 'unsupported';
  try {
    const res = await VaultSecurity.requestCameraPermission();
    return res?.status ?? 'denied';
  } catch {
    return 'denied';
  }
}

export async function requestNativeMicrophonePermission(): Promise<NativePermissionState> {
  if (!isCapacitorAndroid()) return 'unsupported';
  try {
    const res = await VaultSecurity.requestMicrophonePermission();
    return res?.status ?? 'denied';
  } catch {
    return 'denied';
  }
}

export async function openNativeAppSettings(): Promise<boolean> {
  if (!isCapacitorAndroid()) return false;
  try {
    await VaultSecurity.openAppSettings();
    return true;
  } catch {
    return false;
  }
}

export async function consumeNativeLaunchTarget(): Promise<PushNotificationOpenTarget | null> {
  if (!isCapacitorAndroid()) return null;
  try {
    const res = await VaultSecurity.consumePendingLaunchTarget();
    const raw = res?.target;
    if (!raw || typeof raw !== 'object') return null;
    if (!isValidPushTargetKind(raw.targetKind) || !isValidPushTargetId(raw.targetId)) {
      return null;
    }
    const eventId = isValidPushEventId(raw.eventId) ? raw.eventId : undefined;
    return {
      targetKind: raw.targetKind,
      targetId: raw.targetId,
      ...(eventId ? { eventId } : {}),
    };
  } catch {
    return null;
  }
}
