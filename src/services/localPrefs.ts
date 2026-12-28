import type { CSSProperties } from 'react';
import type {
  AppLanguage,
  AppUiSettings,
  CachedLastPreview,
  ChatFontSize,
  ChatWallpaperConfig,
  ContactSource,
  ContactTombstone,
  ContactsSyncMeta,
  LocalCalculatorPrefs,
  LocalStorageStats,
  MathEntry,
  SavedContact,
  StatusPrivacyConfig,
  StatusPrivacyMode,
  ThemeMode,
  UnregisteredPhoneContact,
} from '../types/appTypes';

import firebaseConfig from '../../firebase-applet-config.json';

const PREFS_STORAGE_KEY = 'calc_display_prefs_v1';
const ACTIVE_DB_MARKER_KEY = 'calc_firestore_db_id_v1';
const UI_SETTINGS_KEY = 'calc_ui_prefs_v1';
const HISTORY_STORAGE_KEY = 'calc_math_log_v1';
const CONTACTS_STORAGE_KEY = 'calc_book_cache_v1';
const SAVED_CONTACTS_KEY = 'calc_contacts_list_v1';
const UNREGISTERED_CONTACTS_KEY = 'calc_unregistered_contacts_v1';
const CONTACTS_TOMBSTONES_KEY = 'calc_contacts_tombstones_v1';
const CONTACTS_SYNC_META_KEY = 'calc_contacts_sync_meta_v1';
const LAST_SEEN_KEY = 'calc_seen_map_v1';
const PINNED_CONVS_KEY = 'calc_pinned_convs_v1';
const ARCHIVED_CONVS_KEY = 'calc_archived_convs_v1';
const MUTED_CONVS_KEY = 'calc_muted_convs_v1';
const HIDDEN_CONVS_KEY = 'calc_hidden_convs_v1';
const LAST_PREVIEW_KEY = 'calc_last_previews_v1';
const DEVICE_SESSION_KEY = 'calc_device_session_id_v1';
const STARRED_MSGS_KEY = 'calc_starred_msgs_v1';
const WALLPAPER_GLOBAL_KEY = 'calc_wallpaper_global_v1';
const WALLPAPER_PER_CHAT_KEY = 'calc_wallpaper_chats_v1';
const CUSTOM_STICKERS_KEY = 'calc_custom_stickers_v1';
const SEEN_STATUSES_KEY = 'calc_seen_statuses_v1';
const STATUS_PRIVACY_KEY = 'calc_status_privacy_v1';
const MUTED_STATUS_AUTHORS_KEY = 'calc_muted_status_authors_v1';
const MUTED_UNTIL_KEY = 'calc_muted_until_v1';

const PHONE_HASH_REGEX = /^[a-f0-9]{64}$/;
const ACCOUNT_KEY_PREFIX = 'acct:';

/**
 * Keys that belong to the calculator shell / physical device rather than an individual account.
 */
export const GLOBAL_DEVICE_KEYS = [
  PREFS_STORAGE_KEY,
  HISTORY_STORAGE_KEY,
  DEVICE_SESSION_KEY,
] as const;

/**
 * Keys strictly isolated per account using `acct:<phoneHash>:<baseKey>`.
 * Legacy unscoped keys are intentionally NEVER read or migrated to avoid cross-account leakage.
 */
export const ACCOUNT_SCOPED_KEYS = [
  UI_SETTINGS_KEY,
  CONTACTS_STORAGE_KEY,
  SAVED_CONTACTS_KEY,
  UNREGISTERED_CONTACTS_KEY,
  CONTACTS_TOMBSTONES_KEY,
  CONTACTS_SYNC_META_KEY,
  LAST_SEEN_KEY,
  PINNED_CONVS_KEY,
  ARCHIVED_CONVS_KEY,
  MUTED_CONVS_KEY,
  MUTED_UNTIL_KEY,
  HIDDEN_CONVS_KEY,
  LAST_PREVIEW_KEY,
  STARRED_MSGS_KEY,
  WALLPAPER_GLOBAL_KEY,
  WALLPAPER_PER_CHAT_KEY,
  CUSTOM_STICKERS_KEY,
  SEEN_STATUSES_KEY,
  STATUS_PRIVACY_KEY,
  MUTED_STATUS_AUTHORS_KEY,
] as const;

export function buildAccountStorageKey(baseKey: string, phoneHash: string): string | null {
  const clean = phoneHash.trim().toLowerCase();
  if (!PHONE_HASH_REGEX.test(clean)) return null;
  return `${ACCOUNT_KEY_PREFIX}${clean}:${baseKey}`;
}

function getActivePhoneHash(explicitPhoneHash?: string): string | null {
  const candidate = explicitPhoneHash ?? readLocalPrefs().activePhoneHash;
  if (typeof candidate !== 'string') return null;
  const clean = candidate.trim().toLowerCase();
  return PHONE_HASH_REGEX.test(clean) ? clean : null;
}

function resolveAccountKey(baseKey: string, explicitPhoneHash?: string): string | null {
  const hash = getActivePhoneHash(explicitPhoneHash);
  if (!hash) return null;
  return buildAccountStorageKey(baseKey, hash);
}

function readAccountItem(baseKey: string, explicitPhoneHash?: string): string | null {
  const scopedKey = resolveAccountKey(baseKey, explicitPhoneHash);
  if (!scopedKey) return null;
  try {
    return localStorage.getItem(scopedKey);
  } catch {
    return null;
  }
}

function writeAccountItem(baseKey: string, value: string, explicitPhoneHash?: string): boolean {
  const scopedKey = resolveAccountKey(baseKey, explicitPhoneHash);
  if (!scopedKey) return false;
  try {
    localStorage.setItem(scopedKey, value);
    return true;
  } catch {
    return false;
  }
}

function removeAccountItem(baseKey: string, explicitPhoneHash?: string): void {
  const scopedKey = resolveAccountKey(baseKey, explicitPhoneHash);
  if (!scopedKey) return;
  try {
    localStorage.removeItem(scopedKey);
  } catch {
    // Ignore storage failures
  }
}

const DEFAULT_PREFS: LocalCalculatorPrefs = {
  hasCustomCode: false,
  triggerMode: 'equals',
  autoLockMinutes: 5,
};

export const DEFAULT_UI_SETTINGS: AppUiSettings = {
  lockOnHide: false,
  sendReadReceipts: true,
  hidePhoneInList: false,
  sendOnEnter: true,
  fontSize: 'md',
  showCipherInspectButton: false,
  enableSounds: true,
  showSafetyNumberInCall: true,
  theme: 'dark',
  language: 'ar',
  browserNotifications: false,
  hideNotificationPreview: true,
};

export function readAppUiSettings(phoneHash?: string): AppUiSettings {
  try {
    const raw = readAccountItem(UI_SETTINGS_KEY, phoneHash);
    if (!raw) return { ...DEFAULT_UI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppUiSettings>;
    const fontSize: ChatFontSize =
      parsed.fontSize === 'sm' || parsed.fontSize === 'lg' ? parsed.fontSize : 'md';
    const theme: ThemeMode = parsed.theme === 'light' ? 'light' : 'dark';
    const language: AppLanguage = parsed.language === 'en' ? 'en' : 'ar';
    return {
      lockOnHide: Boolean(parsed.lockOnHide),
      sendReadReceipts:
        typeof parsed.sendReadReceipts === 'boolean'
          ? parsed.sendReadReceipts
          : DEFAULT_UI_SETTINGS.sendReadReceipts,
      hidePhoneInList: Boolean(parsed.hidePhoneInList),
      sendOnEnter:
        typeof parsed.sendOnEnter === 'boolean'
          ? parsed.sendOnEnter
          : DEFAULT_UI_SETTINGS.sendOnEnter,
      fontSize,
      showCipherInspectButton: Boolean(parsed.showCipherInspectButton),
      enableSounds:
        typeof parsed.enableSounds === 'boolean'
          ? parsed.enableSounds
          : DEFAULT_UI_SETTINGS.enableSounds,
      showSafetyNumberInCall:
        typeof parsed.showSafetyNumberInCall === 'boolean'
          ? parsed.showSafetyNumberInCall
          : DEFAULT_UI_SETTINGS.showSafetyNumberInCall,
      theme,
      language,
      browserNotifications: Boolean(parsed.browserNotifications),
      hideNotificationPreview:
        typeof parsed.hideNotificationPreview === 'boolean'
          ? parsed.hideNotificationPreview
          : DEFAULT_UI_SETTINGS.hideNotificationPreview,
    };
  } catch {
    return { ...DEFAULT_UI_SETTINGS };
  }
}

export function writeAppUiSettings(settings: AppUiSettings, phoneHash?: string): void {
  writeAccountItem(UI_SETTINGS_KEY, JSON.stringify(settings), phoneHash);
}

export function getOrCreateDeviceSessionId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_SESSION_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,128}$/.test(existing)) return existing;
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const created = `dev_${hex}`;
    localStorage.setItem(DEVICE_SESSION_KEY, created);
    return created;
  } catch {
    return `dev_${Date.now()}`;
  }
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent;
  const os = /iPhone/i.test(ua)
    ? 'iPhone'
    : /iPad/i.test(ua)
      ? 'iPad'
      : /Android/i.test(ua)
        ? 'Android'
        : /Mac OS X/i.test(ua)
          ? 'macOS'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Device';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua) && !/Edg\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${browser} · ${os}`.slice(0, 100);
}

function readStringArrayKey(baseKey: string, phoneHash?: string): string[] {
  try {
    const raw = readAccountItem(baseKey, phoneHash);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeStringArrayKey(baseKey: string, items: string[], phoneHash?: string): void {
  writeAccountItem(baseKey, JSON.stringify(Array.from(new Set(items)).slice(0, 200)), phoneHash);
}

export function readPinnedConvIds(phoneHash?: string): string[] {
  return readStringArrayKey(PINNED_CONVS_KEY, phoneHash);
}
export function writePinnedConvIds(ids: string[], phoneHash?: string): void {
  writeStringArrayKey(PINNED_CONVS_KEY, ids, phoneHash);
}

export function readArchivedConvIds(phoneHash?: string): string[] {
  return readStringArrayKey(ARCHIVED_CONVS_KEY, phoneHash);
}
export function writeArchivedConvIds(ids: string[], phoneHash?: string): void {
  writeStringArrayKey(ARCHIVED_CONVS_KEY, ids, phoneHash);
}

export function readMutedConvIds(phoneHash?: string): string[] {
  return readStringArrayKey(MUTED_CONVS_KEY, phoneHash);
}
export function writeMutedConvIds(ids: string[], phoneHash?: string): void {
  writeStringArrayKey(MUTED_CONVS_KEY, ids, phoneHash);
}

export type MuteDurationOption = '8h' | '1w' | 'forever' | 'unmute';
export const MUTE_FOREVER_SENTINEL = -1;

export function readMutedUntilMap(phoneHash?: string): Record<string, number> {
  try {
    const raw = readAccountItem(MUTED_UNTIL_KEY, phoneHash);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) clean[k] = v;
    }
    return clean;
  } catch {
    return {};
  }
}

export function setChatMutedUntil(
  chatKey: string,
  duration: MuteDurationOption,
  phoneHash?: string,
  nowMs = Date.now(),
): { mutedIds: string[]; mutedUntilMap: Record<string, number> } {
  const currentIds = new Set(readMutedConvIds(phoneHash));
  const map = readMutedUntilMap(phoneHash);
  if (duration === 'unmute') {
    currentIds.delete(chatKey);
    delete map[chatKey];
  } else if (duration === '8h') {
    currentIds.add(chatKey);
    map[chatKey] = nowMs + 8 * 60 * 60 * 1000;
  } else if (duration === '1w') {
    currentIds.add(chatKey);
    map[chatKey] = nowMs + 7 * 24 * 60 * 60 * 1000;
  } else {
    currentIds.add(chatKey);
    map[chatKey] = MUTE_FOREVER_SENTINEL;
  }
  const nextIds = Array.from(currentIds);
  writeMutedConvIds(nextIds, phoneHash);
  writeAccountItem(MUTED_UNTIL_KEY, JSON.stringify(map), phoneHash);
  return { mutedIds: nextIds, mutedUntilMap: map };
}

export function isChatMutedNow(
  chatKey: string,
  mutedIds: string[],
  mutedUntilMap: Record<string, number>,
  nowMs = Date.now(),
): boolean {
  const until = mutedUntilMap[chatKey];
  if (until !== undefined) {
    if (until === MUTE_FOREVER_SENTINEL) return true;
    return until > nowMs;
  }
  return mutedIds.includes(chatKey);
}

export function formatMuteRemainingAr(
  chatKey: string,
  mutedIds: string[],
  mutedUntilMap: Record<string, number>,
  nowMs = Date.now(),
): string | null {
  if (!isChatMutedNow(chatKey, mutedIds, mutedUntilMap, nowMs)) return null;
  const until = mutedUntilMap[chatKey];
  if (until === undefined || until === MUTE_FOREVER_SENTINEL) return 'مكتوم دائماً';
  const diffMs = Math.max(0, until - nowMs);
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `مكتوم لمدة ${mins} د`;
  const hours = Math.ceil(diffMs / 3600000);
  if (hours < 24) return `مكتوم لمدة ${hours} س`;
  const days = Math.ceil(diffMs / 86400000);
  return `مكتوم لمدة ${days} يوم`;
}

export function readStarredMsgIds(phoneHash?: string): string[] {
  return readStringArrayKey(STARRED_MSGS_KEY, phoneHash);
}
export function toggleStarredMsgId(msgId: string, phoneHash?: string): string[] {
  const current = readStarredMsgIds(phoneHash);
  const next = current.includes(msgId) ? current.filter((id) => id !== msgId) : [msgId, ...current];
  writeStringArrayKey(STARRED_MSGS_KEY, next, phoneHash);
  return next;
}

export function readHiddenConvsMap(phoneHash?: string): Record<string, number> {
  try {
    const raw = readAccountItem(HIDDEN_CONVS_KEY, phoneHash);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}
export function writeHiddenConvsMap(map: Record<string, number>, phoneHash?: string): void {
  writeAccountItem(HIDDEN_CONVS_KEY, JSON.stringify(map), phoneHash);
}

export function readLastPreviewsMap(phoneHash?: string): Record<string, CachedLastPreview> {
  try {
    const raw = readAccountItem(LAST_PREVIEW_KEY, phoneHash);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, CachedLastPreview>)
      : {};
  } catch {
    return {};
  }
}

export function saveLastPreview(
  convId: string,
  preview: CachedLastPreview,
  phoneHash?: string,
): Record<string, CachedLastPreview> {
  const map = readLastPreviewsMap(phoneHash);
  const prev = map[convId];
  if (prev && prev.atMs > preview.atMs && !preview.isDeleted) return map;
  map[convId] = preview;
  writeAccountItem(LAST_PREVIEW_KEY, JSON.stringify(map), phoneHash);
  return map;
}

let dbNamespaceChecked = false;

function ensureDatabaseScopedPrefs(): void {
  if (dbNamespaceChecked) return;
  dbNamespaceChecked = true;
  if (typeof localStorage === 'undefined') return;
  const currentDbId = (firebaseConfig.firestoreDatabaseId || firebaseConfig.projectId || 'default').trim();
  try {
    const prevDbId = localStorage.getItem(ACTIVE_DB_MARKER_KEY);
    if (prevDbId === currentDbId) return;

    // Database switched: clear old active account binding & account-scoped keys
    // so cached accounts/chats from a previous Firestore database are never shown.
    const rawPrefs = localStorage.getItem(PREFS_STORAGE_KEY);
    if (rawPrefs) {
      try {
        const parsed = JSON.parse(rawPrefs) as Partial<LocalCalculatorPrefs>;
        delete parsed.activePhoneNumber;
        delete parsed.activePhoneHash;
        delete parsed.activeDisplayName;
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(parsed));
      } catch {
        localStorage.removeItem(PREFS_STORAGE_KEY);
      }
    }

    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(ACCOUNT_KEY_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }

    localStorage.setItem(ACTIVE_DB_MARKER_KEY, currentDbId);
  } catch {
    // Ignore storage access errors
  }
}

export function readLocalPrefs(): LocalCalculatorPrefs {
  ensureDatabaseScopedPrefs();
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<LocalCalculatorPrefs>;
    return {
      hasCustomCode: Boolean(parsed.hasCustomCode),
      pinHash: typeof parsed.pinHash === 'string' ? parsed.pinHash : undefined,
      pinSalt: typeof parsed.pinSalt === 'string' ? parsed.pinSalt : undefined,
      pinIterations: typeof parsed.pinIterations === 'number' ? parsed.pinIterations : undefined,
      triggerMode: parsed.triggerMode === 'double_equals' ? 'double_equals' : 'equals',
      autoLockMinutes:
        typeof parsed.autoLockMinutes === 'number' &&
        parsed.autoLockMinutes >= 0 &&
        parsed.autoLockMinutes <= 60
          ? parsed.autoLockMinutes
          : 5,
      activePhoneNumber:
        typeof parsed.activePhoneNumber === 'string' ? parsed.activePhoneNumber : undefined,
      activePhoneHash:
        typeof parsed.activePhoneHash === 'string' ? parsed.activePhoneHash : undefined,
      activeDisplayName:
        typeof parsed.activeDisplayName === 'string' ? parsed.activeDisplayName : undefined,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writeLocalPrefs(prefs: LocalCalculatorPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota failures
  }
}

export function readCalcHistory(): MathEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 30);
  } catch {
    return [];
  }
}

export function writeCalcHistory(items: MathEntry[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, 30)));
  } catch {
    // Ignore storage quota failures
  }
}

export function clearCalcHistory(): void {
  try {
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function readLocalPhoneMap(phoneHash?: string): Record<string, string> {
  try {
    const raw = readAccountItem(CONTACTS_STORAGE_KEY, phoneHash);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export function rememberLocalPhone(
  contactPhoneHash: string,
  e164Phone: string,
  accountPhoneHash?: string,
): void {
  const map = readLocalPhoneMap(accountPhoneHash);
  map[contactPhoneHash] = e164Phone;
  writeAccountItem(CONTACTS_STORAGE_KEY, JSON.stringify(map), accountPhoneHash);
}

export function clearLocalPhoneMap(phoneHash?: string): void {
  removeAccountItem(CONTACTS_STORAGE_KEY, phoneHash);
}

const MAX_SAVED_CONTACTS = 1000;
const MAX_CONTACT_NAME_LENGTH = 64;

function normalizeContactName(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, MAX_CONTACT_NAME_LENGTH);
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeE164Key(value?: string | null): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, '');
}

/**
 * Resolves the name to display for a contact or chat peer with strict WhatsApp-like priority:
 * 1) localName (private alias saved by this user)
 * 2) publicName (account's current public display name)
 * 3) fallbackPublicName (e.g. conversation peer name or legacy displayName)
 * 4) phoneDisplay (formatted phone number)
 * 5) 'مستخدم'
 */
export function resolveContactDisplayName(options: {
  localName?: string | null;
  publicName?: string | null;
  fallbackPublicName?: string | null;
  phoneDisplay?: string | null;
}): string {
  return (
    normalizeContactName(options.localName) ??
    normalizeContactName(options.publicName) ??
    normalizeContactName(options.fallbackPublicName) ??
    normalizeContactName(options.phoneDisplay) ??
    'مستخدم'
  );
}

function sanitizeStoredContact(raw: unknown): SavedContact | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (
    typeof item.phoneHash !== 'string' ||
    typeof item.e164 !== 'string' ||
    typeof item.displayName !== 'string' ||
    typeof item.publicKeySpki !== 'string' ||
    typeof item.keyFingerprint !== 'string'
  ) {
    return null;
  }
  const cleanHash = item.phoneHash.trim().toLowerCase();
  if (!cleanHash) return null;
  const localName = normalizeContactName(typeof item.localName === 'string' ? item.localName : undefined);
  const publicName = normalizeContactName(typeof item.publicName === 'string' ? item.publicName : undefined);
  const phoneBookName = normalizeContactName(
    typeof item.phoneBookName === 'string' ? item.phoneBookName : undefined,
  );
  const legacyDisplayName = normalizeContactName(item.displayName);
  const resolvedDisplayName = resolveContactDisplayName({
    localName,
    publicName,
    fallbackPublicName: legacyDisplayName,
    phoneDisplay: item.e164,
  });
  const source: ContactSource | undefined =
    item.source === 'manual' || item.source === 'phone_sync' ? item.source : undefined;
  const lastSyncedAt =
    typeof item.lastSyncedAt === 'number' && Number.isFinite(item.lastSyncedAt)
      ? item.lastSyncedAt
      : undefined;
  const savedAt =
    typeof item.savedAt === 'number' && Number.isFinite(item.savedAt) ? item.savedAt : Date.now();
  const updatedAt =
    typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
      ? item.updatedAt
      : savedAt;
  const isFavorite = typeof item.isFavorite === 'boolean' ? item.isFavorite : undefined;

  const normalized: SavedContact = {
    phoneHash: cleanHash,
    e164: item.e164.trim(),
    displayName: resolvedDisplayName,
    publicKeySpki: item.publicKeySpki,
    keyFingerprint: item.keyFingerprint,
    savedAt,
    updatedAt,
  };
  if (localName) normalized.localName = localName;
  if (publicName) normalized.publicName = publicName;
  if (phoneBookName) normalized.phoneBookName = phoneBookName;
  if (isFavorite !== undefined) normalized.isFavorite = isFavorite;
  if (source) normalized.source = source;
  if (lastSyncedAt !== undefined) normalized.lastSyncedAt = lastSyncedAt;
  return normalized;
}

function dedupeContactsList(items: SavedContact[]): SavedContact[] {
  const result: SavedContact[] = [];
  const indexByHash = new Map<string, number>();
  const indexByE164 = new Map<string, number>();

  for (const item of items) {
    const hashKey = item.phoneHash.trim().toLowerCase();
    const e164Key = normalizeE164Key(item.e164);
    const existingIdx =
      indexByHash.get(hashKey) ?? (e164Key ? indexByE164.get(e164Key) : undefined);

    if (existingIdx === undefined) {
      const idx = result.length;
      result.push(item);
      indexByHash.set(hashKey, idx);
      if (e164Key) indexByE164.set(e164Key, idx);
      continue;
    }

    const existing = result[existingIdx];
    const preservedLocalName = existing.localName ?? item.localName;
    const mergedPublicName = existing.publicName ?? item.publicName;
    const mergedPhoneBookName = existing.phoneBookName ?? item.phoneBookName;
    const mergedFavorite = existing.isFavorite || item.isFavorite ? true : undefined;
    const mergedSource: ContactSource | undefined =
      existing.source === 'manual' || item.source === 'manual'
        ? 'manual'
        : (existing.source ?? item.source);
    const mergedLastSyncedAt =
      Math.max(existing.lastSyncedAt ?? 0, item.lastSyncedAt ?? 0) || undefined;
    const mergedUpdatedAt =
      Math.max(existing.updatedAt ?? existing.savedAt ?? 0, item.updatedAt ?? item.savedAt ?? 0) ||
      Date.now();
    const mergedDisplayName = resolveContactDisplayName({
      localName: preservedLocalName,
      publicName: mergedPublicName,
      fallbackPublicName: existing.displayName || item.displayName,
      phoneDisplay: existing.e164 || item.e164,
    });
    result[existingIdx] = {
      ...existing,
      displayName: mergedDisplayName,
      ...(preservedLocalName ? { localName: preservedLocalName } : {}),
      ...(mergedPublicName ? { publicName: mergedPublicName } : {}),
      ...(mergedPhoneBookName ? { phoneBookName: mergedPhoneBookName } : {}),
      ...(mergedFavorite !== undefined ? { isFavorite: mergedFavorite } : {}),
      ...(mergedSource ? { source: mergedSource } : {}),
      ...(mergedLastSyncedAt !== undefined ? { lastSyncedAt: mergedLastSyncedAt } : {}),
      savedAt: Math.max(existing.savedAt || 0, item.savedAt || 0),
      updatedAt: mergedUpdatedAt,
    };
  }

  return result;
}

export function readSavedContacts(phoneHash?: string): SavedContact[] {
  try {
    const raw = readAccountItem(SAVED_CONTACTS_KEY, phoneHash);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: SavedContact[] = [];
    for (const item of parsed) {
      const sanitized = sanitizeStoredContact(item);
      if (sanitized) valid.push(sanitized);
    }
    return dedupeContactsList(valid);
  } catch {
    return [];
  }
}

export function replaceSavedContactsSnapshot(
  contacts: SavedContact[],
  phoneHash?: string,
): SavedContact[] {
  const clean = dedupeContactsList(
    contacts
      .map((c) => sanitizeStoredContact(c))
      .filter((c): c is SavedContact => c !== null),
  ).slice(0, MAX_SAVED_CONTACTS);
  writeAccountItem(SAVED_CONTACTS_KEY, JSON.stringify(clean), phoneHash);
  const map = readLocalPhoneMap(phoneHash);
  let mapDirty = false;
  for (const c of clean) {
    if (c.e164 && map[c.phoneHash] !== c.e164) {
      map[c.phoneHash] = c.e164;
      mapDirty = true;
    }
  }
  if (mapDirty) {
    writeAccountItem(CONTACTS_STORAGE_KEY, JSON.stringify(map), phoneHash);
  }
  return clean;
}

export function readContactTombstones(phoneHash?: string): ContactTombstone[] {
  try {
    const raw = readAccountItem(CONTACTS_TOMBSTONES_KEY, phoneHash);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ContactTombstone =>
          item &&
          typeof item === 'object' &&
          typeof item.phoneHash === 'string' &&
          typeof item.deletedAt === 'number' &&
          Number.isFinite(item.deletedAt),
      )
      .map((item) => ({
        phoneHash: item.phoneHash.trim().toLowerCase(),
        deletedAt: item.deletedAt,
      }))
      .slice(0, 500);
  } catch {
    return [];
  }
}

export function writeContactTombstones(
  tombstones: ContactTombstone[],
  phoneHash?: string,
): ContactTombstone[] {
  const byHash = new Map<string, number>();
  for (const t of tombstones) {
    const h = t.phoneHash.trim().toLowerCase();
    if (!h || !Number.isFinite(t.deletedAt)) continue;
    byHash.set(h, Math.max(byHash.get(h) ?? 0, t.deletedAt));
  }
  const clean = Array.from(byHash.entries())
    .map(([hash, deletedAt]) => ({ phoneHash: hash, deletedAt }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, 500);
  writeAccountItem(CONTACTS_TOMBSTONES_KEY, JSON.stringify(clean), phoneHash);
  return clean;
}

export function clearContactTombstone(contactPhoneHash: string, accountPhoneHash?: string): void {
  const cleanHash = contactPhoneHash.trim().toLowerCase();
  const current = readContactTombstones(accountPhoneHash);
  const next = current.filter((t) => t.phoneHash !== cleanHash);
  if (next.length !== current.length) {
    writeContactTombstones(next, accountPhoneHash);
  }
}

export function upsertSavedContact(
  contact: SavedContact,
  phoneHash?: string,
  options?: { preserveLocalName?: boolean },
): SavedContact[] {
  const preserveLocalName = options?.preserveLocalName ?? true;
  const cleanHash = contact.phoneHash.trim().toLowerCase();
  const cleanE164 = contact.e164.trim();
  const cleanE164Key = normalizeE164Key(cleanE164);

  const existingList = readSavedContacts(phoneHash);
  const matchingEntries = existingList.filter(
    (item) =>
      item.phoneHash === cleanHash ||
      (cleanE164Key.length > 0 && normalizeE164Key(item.e164) === cleanE164Key),
  );
  const existing = matchingEntries[0];
  const existingLocalName =
    normalizeContactName(existing?.localName) ??
    matchingEntries.map((m) => normalizeContactName(m.localName)).find(Boolean);
  const incomingLocalName = normalizeContactName(contact.localName);
  const finalLocalName = preserveLocalName
    ? (existingLocalName ?? incomingLocalName)
    : incomingLocalName;

  const incomingPublicName =
    normalizeContactName(contact.publicName) ??
    (incomingLocalName && contact.displayName === incomingLocalName
      ? undefined
      : normalizeContactName(contact.displayName));
  const existingPublicName =
    normalizeContactName(existing?.publicName) ??
    (existing && !existing.localName ? normalizeContactName(existing.displayName) : undefined);
  const finalPublicName = incomingPublicName ?? existingPublicName;
  const finalPhoneBookName =
    normalizeContactName(contact.phoneBookName) ?? normalizeContactName(existing?.phoneBookName);
  const finalIsFavorite =
    typeof contact.isFavorite === 'boolean' ? contact.isFavorite : existing?.isFavorite;

  const finalSource: ContactSource | undefined =
    existing?.source === 'manual' || contact.source === 'manual'
      ? 'manual'
      : (contact.source ?? existing?.source);
  const finalLastSyncedAt =
    Math.max(existing?.lastSyncedAt ?? 0, contact.lastSyncedAt ?? 0) || undefined;
  const nowMs = Date.now();
  const finalUpdatedAt = Math.max(contact.updatedAt ?? 0, nowMs);

  const mergedDisplayName = resolveContactDisplayName({
    localName: finalLocalName,
    publicName: finalPublicName,
    fallbackPublicName: contact.displayName || existing?.displayName,
    phoneDisplay: cleanE164 || existing?.e164,
  });

  const resolvedHash = existing?.phoneHash || cleanHash;
  const merged: SavedContact = {
    phoneHash: resolvedHash,
    e164: cleanE164 || existing?.e164 || '',
    displayName: mergedDisplayName,
    publicKeySpki: existing?.publicKeySpki || contact.publicKeySpki || '',
    keyFingerprint: existing?.keyFingerprint || contact.keyFingerprint || '',
    savedAt: Math.max(contact.savedAt || nowMs, existing?.savedAt || 0),
    updatedAt: finalUpdatedAt,
  };
  if (finalLocalName) merged.localName = finalLocalName;
  if (finalPublicName) merged.publicName = finalPublicName;
  if (finalPhoneBookName) merged.phoneBookName = finalPhoneBookName;
  if (finalIsFavorite !== undefined) merged.isFavorite = finalIsFavorite;
  if (finalSource) merged.source = finalSource;
  if (finalLastSyncedAt !== undefined) merged.lastSyncedAt = finalLastSyncedAt;

  const rest = existingList.filter(
    (item) =>
      item.phoneHash !== cleanHash &&
      item.phoneHash !== resolvedHash &&
      (!cleanE164Key || normalizeE164Key(item.e164) !== cleanE164Key),
  );
  const next = [merged, ...rest].slice(0, MAX_SAVED_CONTACTS);
  if (writeAccountItem(SAVED_CONTACTS_KEY, JSON.stringify(next), phoneHash)) {
    clearContactTombstone(resolvedHash, phoneHash);
    if (merged.e164) rememberLocalPhone(merged.phoneHash, merged.e164, phoneHash);
  }
  return next;
}

export function updateSavedContactLocalName(
  contactPhoneHash: string,
  localName: string,
  accountPhoneHash?: string,
): SavedContact[] {
  const cleanHash = contactPhoneHash.trim().toLowerCase();
  const nextLocalName = normalizeContactName(localName);
  const existing = readSavedContacts(accountPhoneHash);
  const nowMs = Date.now();
  let found = false;
  const next = existing.map((item) => {
    if (item.phoneHash !== cleanHash) return item;
    found = true;
    const publicName =
      normalizeContactName(item.publicName) ??
      (!item.localName ? normalizeContactName(item.displayName) : undefined);
    const updated: SavedContact = {
      phoneHash: item.phoneHash,
      e164: item.e164,
      displayName: resolveContactDisplayName({
        localName: nextLocalName,
        publicName,
        phoneDisplay: item.e164,
      }),
      publicKeySpki: item.publicKeySpki,
      keyFingerprint: item.keyFingerprint,
      savedAt: item.savedAt,
      updatedAt: nowMs,
      source: 'manual',
    };
    if (nextLocalName) updated.localName = nextLocalName;
    if (publicName) updated.publicName = publicName;
    if (item.phoneBookName) updated.phoneBookName = item.phoneBookName;
    if (item.isFavorite !== undefined) updated.isFavorite = item.isFavorite;
    if (item.lastSyncedAt !== undefined) updated.lastSyncedAt = item.lastSyncedAt;
    return updated;
  });
  if (found) {
    writeAccountItem(SAVED_CONTACTS_KEY, JSON.stringify(next), accountPhoneHash);
  }
  return next;
}

export function toggleSavedContactFavorite(
  contactPhoneHash: string,
  nextValue?: boolean,
  accountPhoneHash?: string,
): SavedContact[] {
  const cleanHash = contactPhoneHash.trim().toLowerCase();
  const existing = readSavedContacts(accountPhoneHash);
  const nowMs = Date.now();
  let found = false;
  const next = existing.map((item) => {
    if (item.phoneHash !== cleanHash) return item;
    found = true;
    const isFavorite = typeof nextValue === 'boolean' ? nextValue : !item.isFavorite;
    return {
      ...item,
      isFavorite,
      updatedAt: nowMs,
    };
  });
  if (found) {
    writeAccountItem(SAVED_CONTACTS_KEY, JSON.stringify(next), accountPhoneHash);
  }
  return next;
}

export function syncSavedContactsPublicProfiles(
  updates: Array<{
    phoneHash: string;
    publicName?: string;
    syncedAt?: number;
  }>,
  accountPhoneHash?: string,
): { contacts: SavedContact[]; changed: boolean } {
  const existing = readSavedContacts(accountPhoneHash);
  if (existing.length === 0 || updates.length === 0) {
    return { contacts: existing, changed: false };
  }
  const updateMap = new Map<string, (typeof updates)[number]>();
  for (const u of updates) {
    const h = u.phoneHash.trim().toLowerCase();
    if (h) updateMap.set(h, u);
  }
  let changed = false;
  const nowMs = Date.now();
  const next = existing.map((item) => {
    const u = updateMap.get(item.phoneHash);
    if (!u) return item;
    const nextPublicName = normalizeContactName(u.publicName) ?? item.publicName;
    const nextDisplayName = resolveContactDisplayName({
      localName: item.localName,
      publicName: nextPublicName,
      fallbackPublicName: !item.localName ? item.displayName : undefined,
      phoneDisplay: item.e164,
    });
    const profileChanged =
      nextPublicName !== item.publicName || nextDisplayName !== item.displayName;
    if (!profileChanged) return item;
    changed = true;
    const updated: SavedContact = {
      phoneHash: item.phoneHash,
      e164: item.e164,
      displayName: nextDisplayName,
      publicKeySpki: item.publicKeySpki,
      keyFingerprint: item.keyFingerprint,
      savedAt: item.savedAt,
      updatedAt: item.updatedAt ?? item.savedAt,
      lastSyncedAt: u.syncedAt ?? nowMs,
    };
    if (item.localName) updated.localName = item.localName;
    if (nextPublicName) updated.publicName = nextPublicName;
    if (item.phoneBookName) updated.phoneBookName = item.phoneBookName;
    if (item.isFavorite !== undefined) updated.isFavorite = item.isFavorite;
    if (item.source) updated.source = item.source;
    return updated;
  });
  if (changed) {
    writeAccountItem(SAVED_CONTACTS_KEY, JSON.stringify(next), accountPhoneHash);
  }
  return { contacts: next, changed };
}

export function removeSavedContact(contactPhoneHash: string, accountPhoneHash?: string): SavedContact[] {
  const cleanHash = contactPhoneHash.trim().toLowerCase();
  const existing = readSavedContacts(accountPhoneHash);
  const next = existing.filter((item) => item.phoneHash !== cleanHash);
  writeAccountItem(SAVED_CONTACTS_KEY, JSON.stringify(next), accountPhoneHash);
  if (next.length !== existing.length) {
    const tombstones = readContactTombstones(accountPhoneHash);
    writeContactTombstones([{ phoneHash: cleanHash, deletedAt: Date.now() }, ...tombstones], accountPhoneHash);
  }
  return next;
}

export function clearAllSavedContacts(phoneHash?: string): void {
  removeAccountItem(SAVED_CONTACTS_KEY, phoneHash);
  removeAccountItem(UNREGISTERED_CONTACTS_KEY, phoneHash);
  removeAccountItem(CONTACTS_TOMBSTONES_KEY, phoneHash);
  removeAccountItem(CONTACTS_SYNC_META_KEY, phoneHash);
  removeAccountItem(CONTACTS_STORAGE_KEY, phoneHash);
}

export function readUnregisteredContacts(phoneHash?: string): UnregisteredPhoneContact[] {
  try {
    const raw = readAccountItem(UNREGISTERED_CONTACTS_KEY, phoneHash);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: UnregisteredPhoneContact[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof item.e164 !== 'string' ||
        typeof item.phoneHash !== 'string' ||
        typeof item.displayName !== 'string'
      ) {
        continue;
      }
      const key = normalizeE164Key(item.e164);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        e164: item.e164.trim(),
        phoneHash: item.phoneHash.trim().toLowerCase(),
        displayName: item.displayName.trim().slice(0, MAX_CONTACT_NAME_LENGTH) || item.e164.trim(),
        source: 'phone_sync',
        lastCheckedAt:
          typeof item.lastCheckedAt === 'number' && Number.isFinite(item.lastCheckedAt)
            ? item.lastCheckedAt
            : 0,
      });
    }
    return out.slice(0, 500);
  } catch {
    return [];
  }
}

export function writeUnregisteredContacts(
  items: UnregisteredPhoneContact[],
  phoneHash?: string,
): UnregisteredPhoneContact[] {
  const seen = new Set<string>();
  const clean: UnregisteredPhoneContact[] = [];
  for (const item of items) {
    const key = normalizeE164Key(item.e164);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    clean.push({
      e164: item.e164.trim(),
      phoneHash: item.phoneHash.trim().toLowerCase(),
      displayName: item.displayName.trim().slice(0, MAX_CONTACT_NAME_LENGTH) || item.e164.trim(),
      source: 'phone_sync',
      lastCheckedAt: item.lastCheckedAt,
    });
    if (clean.length >= 500) break;
  }
  writeAccountItem(UNREGISTERED_CONTACTS_KEY, JSON.stringify(clean), phoneHash);
  return clean;
}

export function readContactsSyncMeta(phoneHash?: string): ContactsSyncMeta {
  try {
    const raw = readAccountItem(CONTACTS_SYNC_META_KEY, phoneHash);
    if (!raw) return { lookupCache: {} };
    const parsed = JSON.parse(raw) as Partial<ContactsSyncMeta>;
    const cache: Record<string, { found: boolean; checkedAt: number }> = {};
    if (parsed.lookupCache && typeof parsed.lookupCache === 'object') {
      const entries = Object.entries(parsed.lookupCache).slice(-1200);
      for (const [hash, entry] of entries) {
        if (
          entry &&
          typeof entry === 'object' &&
          typeof entry.found === 'boolean' &&
          typeof entry.checkedAt === 'number' &&
          Number.isFinite(entry.checkedAt)
        ) {
          cache[hash] = { found: entry.found, checkedAt: entry.checkedAt };
        }
      }
    }
    return {
      lastPhoneSyncAt:
        typeof parsed.lastPhoneSyncAt === 'number' && Number.isFinite(parsed.lastPhoneSyncAt)
          ? parsed.lastPhoneSyncAt
          : undefined,
      lastCloudSyncAt:
        typeof parsed.lastCloudSyncAt === 'number' && Number.isFinite(parsed.lastCloudSyncAt)
          ? parsed.lastCloudSyncAt
          : undefined,
      lastCloudPushAt:
        typeof parsed.lastCloudPushAt === 'number' && Number.isFinite(parsed.lastCloudPushAt)
          ? parsed.lastCloudPushAt
          : undefined,
      phoneSyncConsent: typeof parsed.phoneSyncConsent === 'boolean' ? parsed.phoneSyncConsent : undefined,
      lookupCache: cache,
    };
  } catch {
    return { lookupCache: {} };
  }
}

export function writeContactsSyncMeta(meta: ContactsSyncMeta, phoneHash?: string): void {
  const entries = Object.entries(meta.lookupCache ?? {})
    .sort((a, b) => (b[1]?.checkedAt ?? 0) - (a[1]?.checkedAt ?? 0))
    .slice(0, 1000);
  const prunedCache: Record<string, { found: boolean; checkedAt: number }> = {};
  for (const [k, v] of entries) prunedCache[k] = v;
  writeAccountItem(
    CONTACTS_SYNC_META_KEY,
    JSON.stringify({ ...meta, lookupCache: prunedCache }),
    phoneHash,
  );
}

/**
 * Conflict-free LWW merge for cross-device encrypted contacts sync.
 * Tombstones win only if deletedAt > contact.updatedAt so deletions propagate cleanly
 * while explicit re-adds stay active.
 */
export function mergeContactsWithTombstones(params: {
  localContacts: SavedContact[];
  remoteContacts: SavedContact[];
  localTombstones: ContactTombstone[];
  remoteTombstones: ContactTombstone[];
}): {
  contacts: SavedContact[];
  tombstones: ContactTombstone[];
  changed: boolean;
} {
  const tombMap = new Map<string, number>();
  for (const t of [...params.localTombstones, ...params.remoteTombstones]) {
    const h = t.phoneHash.trim().toLowerCase();
    if (!h || !Number.isFinite(t.deletedAt)) continue;
    tombMap.set(h, Math.max(tombMap.get(h) ?? 0, t.deletedAt));
  }

  const localMap = new Map<string, SavedContact>();
  for (const raw of params.localContacts) {
    const c = sanitizeStoredContact(raw);
    if (c) localMap.set(c.phoneHash, c);
  }
  const remoteMap = new Map<string, SavedContact>();
  for (const raw of params.remoteContacts) {
    const c = sanitizeStoredContact(raw);
    if (c) remoteMap.set(c.phoneHash, c);
  }

  const allHashes = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);
  const mergedList: SavedContact[] = [];

  for (const hash of allHashes) {
    const local = localMap.get(hash);
    const remote = remoteMap.get(hash);
    const deletedAt = tombMap.get(hash) ?? 0;

    const latestActiveTs = Math.max(
      local?.updatedAt ?? local?.savedAt ?? 0,
      remote?.updatedAt ?? remote?.savedAt ?? 0,
    );
    if (deletedAt > 0 && deletedAt >= latestActiveTs) {
      continue;
    }

    if (local && !remote) {
      mergedList.push(local);
      continue;
    }
    if (remote && !local) {
      mergedList.push(remote);
      continue;
    }
    if (!local || !remote) continue;

    const localTs = local.updatedAt ?? local.savedAt ?? 0;
    const remoteTs = remote.updatedAt ?? remote.savedAt ?? 0;
    const newer = remoteTs > localTs ? remote : local;
    const older = remoteTs > localTs ? local : remote;

    const finalLocalName =
      newer.localName !== undefined && newer.updatedAt !== older.updatedAt
        ? newer.localName
        : (newer.localName ?? older.localName);
    const finalPublicName =
      (remote.lastSyncedAt ?? 0) > (local.lastSyncedAt ?? 0)
        ? (remote.publicName ?? local.publicName)
        : (local.publicName ?? remote.publicName);
    const finalPhoneBookName = newer.phoneBookName ?? older.phoneBookName;
    const finalFavorite =
      remoteTs > localTs ? (remote.isFavorite ?? local.isFavorite) : (local.isFavorite ?? remote.isFavorite);
    const finalSource: ContactSource | undefined =
      local.source === 'manual' || remote.source === 'manual'
        ? 'manual'
        : (newer.source ?? older.source);
    const mergedUpdatedAt = Math.max(localTs, remoteTs);
    const mergedLastSyncedAt =
      Math.max(local.lastSyncedAt ?? 0, remote.lastSyncedAt ?? 0) || undefined;

    const merged: SavedContact = {
      phoneHash: local.phoneHash,
      e164: local.e164 || remote.e164,
      displayName: resolveContactDisplayName({
        localName: finalLocalName,
        publicName: finalPublicName,
        fallbackPublicName: newer.displayName || older.displayName,
        phoneDisplay: local.e164 || remote.e164,
      }),
      publicKeySpki: local.publicKeySpki || remote.publicKeySpki,
      keyFingerprint: local.keyFingerprint || remote.keyFingerprint,
      savedAt: Math.max(local.savedAt, remote.savedAt),
      updatedAt: mergedUpdatedAt,
    };
    if (finalLocalName) merged.localName = finalLocalName;
    if (finalPublicName) merged.publicName = finalPublicName;
    if (finalPhoneBookName) merged.phoneBookName = finalPhoneBookName;
    if (finalFavorite !== undefined) merged.isFavorite = finalFavorite;
    if (finalSource) merged.source = finalSource;
    if (mergedLastSyncedAt !== undefined) merged.lastSyncedAt = mergedLastSyncedAt;
    mergedList.push(merged);
  }

  const finalContacts = dedupeContactsList(mergedList).slice(0, MAX_SAVED_CONTACTS);
  const finalTombstones = Array.from(tombMap.entries())
    .map(([phoneHash, deletedAt]) => ({ phoneHash, deletedAt }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, 500);

  const localSig = JSON.stringify(
    params.localContacts
      .map((c) => `${c.phoneHash}:${c.localName ?? ''}:${c.publicName ?? ''}:${c.isFavorite ? 1 : 0}:${c.updatedAt ?? 0}`)
      .sort(),
  );
  const mergedSig = JSON.stringify(
    finalContacts
      .map((c) => `${c.phoneHash}:${c.localName ?? ''}:${c.publicName ?? ''}:${c.isFavorite ? 1 : 0}:${c.updatedAt ?? 0}`)
      .sort(),
  );
  const localTombSig = JSON.stringify(
    params.localTombstones.map((t) => `${t.phoneHash}:${t.deletedAt}`).sort(),
  );
  const mergedTombSig = JSON.stringify(
    finalTombstones.map((t) => `${t.phoneHash}:${t.deletedAt}`).sort(),
  );

  return {
    contacts: finalContacts,
    tombstones: finalTombstones,
    changed: localSig !== mergedSig || localTombSig !== mergedTombSig,
  };
}

export function readLastSeenMap(phoneHash?: string): Record<string, number> {
  try {
    const raw = readAccountItem(LAST_SEEN_KEY, phoneHash);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, number>;
  } catch {
    return {};
  }
}

export function markConversationSeen(
  convId: string,
  ms: number,
  phoneHash?: string,
): Record<string, number> {
  const map = readLastSeenMap(phoneHash);
  map[convId] = Math.max(map[convId] ?? 0, ms);
  writeAccountItem(LAST_SEEN_KEY, JSON.stringify(map), phoneHash);
  return map;
}

export function clearLastSeenMap(phoneHash?: string): void {
  removeAccountItem(LAST_SEEN_KEY, phoneHash);
}

export function readLocalStorageStats(phoneHash?: string): LocalStorageStats {
  return {
    savedContactsCount: readSavedContacts(phoneHash).length,
    cachedPhonesCount: Object.keys(readLocalPhoneMap(phoneHash)).length,
    calcHistoryCount: readCalcHistory().length,
  };
}

export interface CustomStickerItem {
  id: string;
  mime: string;
  data: string;
  createdAt: number;
}

export function readCustomStickers(phoneHash?: string): CustomStickerItem[] {
  try {
    const raw = readAccountItem(CUSTOM_STICKERS_KEY, phoneHash);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is CustomStickerItem =>
        x && typeof x.id === 'string' && typeof x.mime === 'string' && typeof x.data === 'string',
    );
  } catch {
    return [];
  }
}

export function saveCustomSticker(item: CustomStickerItem, phoneHash?: string): CustomStickerItem[] {
  const next = [item, ...readCustomStickers(phoneHash).filter((x) => x.id !== item.id)].slice(0, 24);
  writeAccountItem(CUSTOM_STICKERS_KEY, JSON.stringify(next), phoneHash);
  return next;
}

export function deleteCustomSticker(id: string, phoneHash?: string): CustomStickerItem[] {
  const next = readCustomStickers(phoneHash).filter((x) => x.id !== id);
  writeAccountItem(CUSTOM_STICKERS_KEY, JSON.stringify(next), phoneHash);
  return next;
}

export const DEFAULT_WALLPAPER: ChatWallpaperConfig = {
  mode: 'default',
  value: '',
  dim: 0.25,
};

export function readGlobalWallpaper(phoneHash?: string): ChatWallpaperConfig {
  try {
    const raw = readAccountItem(WALLPAPER_GLOBAL_KEY, phoneHash);
    if (!raw) return { ...DEFAULT_WALLPAPER };
    const parsed = JSON.parse(raw) as Partial<ChatWallpaperConfig>;
    if (
      parsed.mode === 'solid' ||
      parsed.mode === 'gradient' ||
      parsed.mode === 'image' ||
      parsed.mode === 'default'
    ) {
      return {
        mode: parsed.mode,
        value: typeof parsed.value === 'string' ? parsed.value : '',
        dim: typeof parsed.dim === 'number' ? Math.max(0, Math.min(0.75, parsed.dim)) : 0.25,
      };
    }
    return { ...DEFAULT_WALLPAPER };
  } catch {
    return { ...DEFAULT_WALLPAPER };
  }
}

export function writeGlobalWallpaper(config: ChatWallpaperConfig, phoneHash?: string): void {
  writeAccountItem(WALLPAPER_GLOBAL_KEY, JSON.stringify(config), phoneHash);
}

export function readChatWallpapersMap(phoneHash?: string): Record<string, ChatWallpaperConfig> {
  try {
    const raw = readAccountItem(WALLPAPER_PER_CHAT_KEY, phoneHash);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ChatWallpaperConfig>) : {};
  } catch {
    return {};
  }
}

export function writeChatWallpaper(
  chatKey: string,
  config: ChatWallpaperConfig | null,
  phoneHash?: string,
): Record<string, ChatWallpaperConfig> {
  const map = readChatWallpapersMap(phoneHash);
  if (!config || config.mode === 'default') {
    delete map[chatKey];
  } else {
    map[chatKey] = config;
  }
  writeAccountItem(WALLPAPER_PER_CHAT_KEY, JSON.stringify(map), phoneHash);
  return map;
}

export function resolveWallpaperStyle(
  config?: ChatWallpaperConfig | null,
): { className: string; style?: CSSProperties; overlayOpacity?: number } {
  if (!config || config.mode === 'default') {
    return { className: 'wa-wallpaper' };
  }
  if (config.mode === 'solid') {
    return {
      className: 'wa-wallpaper-tinted',
      style: { backgroundColor: config.value },
    };
  }
  if (config.mode === 'gradient') {
    return {
      className: 'wa-wallpaper-tinted',
      style: { backgroundImage: config.value },
    };
  }
  if (config.mode === 'image' && config.value) {
    return {
      className: 'bg-cover bg-center bg-no-repeat',
      style: { backgroundImage: `url("${config.value}")` },
      overlayOpacity: config.dim ?? 0.28,
    };
  }
  return { className: 'wa-wallpaper' };
}

export function readSeenStatusIds(phoneHash?: string): string[] {
  return readStringArrayKey(SEEN_STATUSES_KEY, phoneHash);
}

export function markStatusSeen(statusId: string, phoneHash?: string): string[] {
  const current = readSeenStatusIds(phoneHash);
  if (current.includes(statusId)) return current;
  const next = [statusId, ...current].slice(0, 300);
  writeStringArrayKey(SEEN_STATUSES_KEY, next, phoneHash);
  return next;
}

export function mergeSeenStatusIds(ids: string[], phoneHash?: string): string[] {
  const current = readSeenStatusIds(phoneHash);
  const merged = Array.from(new Set([...ids, ...current])).slice(0, 300);
  writeStringArrayKey(SEEN_STATUSES_KEY, merged, phoneHash);
  return merged;
}

export const DEFAULT_STATUS_PRIVACY: StatusPrivacyConfig = {
  mode: 'contacts',
  excludedHashes: [],
  includedHashes: [],
};

function normalizeHashList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return Array.from(
    new Set(
      raw
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.trim().toLowerCase())
        .filter((x) => PHONE_HASH_REGEX.test(x)),
    ),
  ).slice(0, 200);
}

export function readStatusPrivacy(phoneHash?: string): StatusPrivacyConfig {
  try {
    const raw = readAccountItem(STATUS_PRIVACY_KEY, phoneHash);
    if (!raw) return { ...DEFAULT_STATUS_PRIVACY, excludedHashes: [], includedHashes: [] };
    const parsed = JSON.parse(raw) as Partial<StatusPrivacyConfig>;
    const mode: StatusPrivacyMode =
      parsed.mode === 'except' || parsed.mode === 'only' ? parsed.mode : 'contacts';
    return {
      mode,
      excludedHashes: normalizeHashList(parsed.excludedHashes),
      includedHashes: normalizeHashList(parsed.includedHashes),
    };
  } catch {
    return { ...DEFAULT_STATUS_PRIVACY, excludedHashes: [], includedHashes: [] };
  }
}

export function writeStatusPrivacy(
  config: StatusPrivacyConfig,
  phoneHash?: string,
): StatusPrivacyConfig {
  const normalized: StatusPrivacyConfig = {
    mode: config.mode === 'except' || config.mode === 'only' ? config.mode : 'contacts',
    excludedHashes: normalizeHashList(config.excludedHashes),
    includedHashes: normalizeHashList(config.includedHashes),
  };
  writeAccountItem(STATUS_PRIVACY_KEY, JSON.stringify(normalized), phoneHash);
  return normalized;
}

export function readMutedStatusAuthors(phoneHash?: string): string[] {
  return normalizeHashList(readStringArrayKey(MUTED_STATUS_AUTHORS_KEY, phoneHash));
}

export function toggleMutedStatusAuthor(
  authorHash: string,
  mute: boolean,
  phoneHash?: string,
): string[] {
  const clean = authorHash.trim().toLowerCase();
  const current = new Set(readMutedStatusAuthors(phoneHash));
  if (PHONE_HASH_REGEX.test(clean)) {
    if (mute) current.add(clean);
    else current.delete(clean);
  }
  const next = Array.from(current).slice(0, 200);
  writeStringArrayKey(MUTED_STATUS_AUTHORS_KEY, next, phoneHash);
  return next;
}

