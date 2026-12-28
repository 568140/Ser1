import type {
  AppUiSettings,
  ChatFontSize,
  LocalCalculatorPrefs,
  LocalStorageStats,
  MathEntry,
  MessageType,
  SavedContact,
  StarredMessageRecord,
} from '../types/appTypes';

const PREFS_STORAGE_KEY = 'calc_display_prefs_v1';
const UI_SETTINGS_KEY = 'calc_ui_prefs_v1';
const HISTORY_STORAGE_KEY = 'calc_math_log_v1';
const CONTACTS_STORAGE_KEY = 'calc_book_cache_v1';
const SAVED_CONTACTS_KEY = 'calc_contacts_list_v1';
const LAST_SEEN_KEY = 'calc_seen_map_v1';
const PINNED_CHATS_KEY = 'calc_pinned_chats_v1';
const MUTED_CHATS_KEY = 'calc_muted_chats_v1';
const ARCHIVED_CHATS_KEY = 'calc_archived_chats_v1';
const STARRED_MSGS_KEY = 'calc_starred_msgs_v1';
const PREVIEW_CACHE_KEY = 'calc_preview_cache_v1';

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
};

export function readAppUiSettings(): AppUiSettings {
  try {
    const raw = localStorage.getItem(UI_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_UI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppUiSettings>;
    const fontSize: ChatFontSize =
      parsed.fontSize === 'sm' || parsed.fontSize === 'lg' ? parsed.fontSize : 'md';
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
    };
  } catch {
    return { ...DEFAULT_UI_SETTINGS };
  }
}

export function writeAppUiSettings(settings: AppUiSettings): void {
  try {
    localStorage.setItem(UI_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota failures
  }
}

export function readLocalPrefs(): LocalCalculatorPrefs {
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

export function readLocalPhoneMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CONTACTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, string>;
  } catch {
    return {};
  }
}

export function rememberLocalPhone(phoneHash: string, e164Phone: string): void {
  try {
    const map = readLocalPhoneMap();
    map[phoneHash] = e164Phone;
    localStorage.setItem(CONTACTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota failures
  }
}

export function clearLocalPhoneMap(): void {
  try {
    localStorage.removeItem(CONTACTS_STORAGE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function readSavedContacts(): SavedContact[] {
  try {
    const raw = localStorage.getItem(SAVED_CONTACTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedContact =>
        item &&
        typeof item === 'object' &&
        typeof item.phoneHash === 'string' &&
        typeof item.e164 === 'string' &&
        typeof item.displayName === 'string' &&
        typeof item.publicKeySpki === 'string' &&
        typeof item.keyFingerprint === 'string',
    );
  } catch {
    return [];
  }
}

export function upsertSavedContact(contact: SavedContact): SavedContact[] {
  const existing = readSavedContacts();
  const next = [
    contact,
    ...existing.filter((item) => item.phoneHash !== contact.phoneHash),
  ].slice(0, 200);
  try {
    localStorage.setItem(SAVED_CONTACTS_KEY, JSON.stringify(next));
    rememberLocalPhone(contact.phoneHash, contact.e164);
  } catch {
    // Ignore storage quota failures
  }
  return next;
}

export function removeSavedContact(phoneHash: string): SavedContact[] {
  const next = readSavedContacts().filter((item) => item.phoneHash !== phoneHash);
  try {
    localStorage.setItem(SAVED_CONTACTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures
  }
  return next;
}

export function clearAllSavedContacts(): void {
  try {
    localStorage.removeItem(SAVED_CONTACTS_KEY);
    localStorage.removeItem(CONTACTS_STORAGE_KEY);
  } catch {
    // Ignore storage failures
  }
}

export function readLastSeenMap(): Record<string, number> {
  try {
    const raw = localStorage.getItem(LAST_SEEN_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, number>;
  } catch {
    return {};
  }
}

export function markConversationSeen(convId: string, ms: number): Record<string, number> {
  const map = readLastSeenMap();
  map[convId] = Math.max(map[convId] ?? 0, ms);
  try {
    localStorage.setItem(LAST_SEEN_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota failures
  }
  return map;
}

export function clearLastSeenMap(): void {
  try {
    localStorage.removeItem(LAST_SEEN_KEY);
  } catch {
    // Ignore storage failures
  }
}

function readStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function writeStringArray(key: string, items: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota failures
  }
}

export function readPinnedConvIds(): string[] {
  return readStringArray(PINNED_CHATS_KEY);
}

export function togglePinnedConvId(convId: string): string[] {
  const current = readPinnedConvIds();
  const next = current.includes(convId)
    ? current.filter((id) => id !== convId)
    : [convId, ...current];
  writeStringArray(PINNED_CHATS_KEY, next);
  return next;
}

export function readMutedConvIds(): string[] {
  return readStringArray(MUTED_CHATS_KEY);
}

export function toggleMutedConvId(convId: string): string[] {
  const current = readMutedConvIds();
  const next = current.includes(convId)
    ? current.filter((id) => id !== convId)
    : [...current, convId];
  writeStringArray(MUTED_CHATS_KEY, next);
  return next;
}

export function readArchivedConvIds(): string[] {
  return readStringArray(ARCHIVED_CHATS_KEY);
}

export function toggleArchivedConvId(convId: string): string[] {
  const current = readArchivedConvIds();
  const next = current.includes(convId)
    ? current.filter((id) => id !== convId)
    : [...current, convId];
  writeStringArray(ARCHIVED_CHATS_KEY, next);
  return next;
}

export function readStarredMessages(): StarredMessageRecord[] {
  try {
    const raw = localStorage.getItem(STARRED_MSGS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StarredMessageRecord =>
        item &&
        typeof item === 'object' &&
        typeof item.convId === 'string' &&
        typeof item.msgId === 'string',
    );
  } catch {
    return [];
  }
}

export function toggleStarredMessage(record: StarredMessageRecord): {
  items: StarredMessageRecord[];
  starred: boolean;
} {
  const current = readStarredMessages();
  const exists = current.some(
    (item) => item.convId === record.convId && item.msgId === record.msgId,
  );
  const next = exists
    ? current.filter((item) => !(item.convId === record.convId && item.msgId === record.msgId))
    : [record, ...current].slice(0, 300);
  try {
    localStorage.setItem(STARRED_MSGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures
  }
  return { items: next, starred: !exists };
}

export function removeStarredForMessage(convId: string, msgId: string): StarredMessageRecord[] {
  const next = readStarredMessages().filter(
    (item) => !(item.convId === convId && item.msgId === msgId),
  );
  try {
    localStorage.setItem(STARRED_MSGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures
  }
  return next;
}

export function clearStarredForConversation(convId: string): StarredMessageRecord[] {
  const next = readStarredMessages().filter((item) => item.convId !== convId);
  try {
    localStorage.setItem(STARRED_MSGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures
  }
  return next;
}

export interface LocalPreviewEntry {
  text: string;
  msgType: MessageType;
  senderHash: string;
  at: number;
}

export function readPreviewCache(): Record<string, LocalPreviewEntry> {
  try {
    const raw = localStorage.getItem(PREVIEW_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, LocalPreviewEntry>) : {};
  } catch {
    return {};
  }
}

export function writePreviewCacheEntry(convId: string, entry: LocalPreviewEntry): Record<string, LocalPreviewEntry> {
  const map = readPreviewCache();
  map[convId] = entry;
  try {
    localStorage.setItem(PREVIEW_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota failures
  }
  return map;
}

export function readLocalStorageStats(): LocalStorageStats {
  return {
    savedContactsCount: readSavedContacts().length,
    cachedPhonesCount: Object.keys(readLocalPhoneMap()).length,
    calcHistoryCount: readCalcHistory().length,
    starredMessagesCount: readStarredMessages().length,
  };
}
