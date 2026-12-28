import { Timestamp } from 'firebase/firestore';
import type { CipherMessage, ThreadRecord } from '../types/appTypes';
import type {
  MediaCategory,
  OutboxQueueRecord,
  OutboxStatus,
  SerializedThreadRecord,
  StorageTier,
  StoredConversationRecord,
  StoredMediaEntry,
  StoredMessageRecord,
  StoredMetaRecord,
} from './localStorageTypes';

import firebaseConfig from '../../firebase-applet-config.json';

const DB_NAMESPACE = (firebaseConfig.firestoreDatabaseId || firebaseConfig.projectId || 'default')
  .trim()
  .replace(/[^a-zA-Z0-9_-]/g, '_');
const DB_NAME = `calc_vault_local_v2_${DB_NAMESPACE}`;
const DB_VERSION = 1;

const STORES = {
  conversations: 'conversations',
  messages: 'messages',
  media: 'media',
  outbox: 'outbox',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isIndexedDbSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

export function openLocalDb(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;

        if (!db.objectStoreNames.contains(STORES.conversations)) {
          const convStore = db.createObjectStore(STORES.conversations, { keyPath: 'accountKey' });
          convStore.createIndex('by_phoneHash', 'phoneHash', { unique: false });
          convStore.createIndex('by_updatedAt', 'updatedAtMs', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.messages)) {
          const msgStore = db.createObjectStore(STORES.messages, { keyPath: 'accountKey' });
          msgStore.createIndex('by_accountConv', 'accountConvKey', { unique: false });
          msgStore.createIndex('by_phoneHash', 'phoneHash', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.media)) {
          const mediaStore = db.createObjectStore(STORES.media, { keyPath: 'accountKey' });
          mediaStore.createIndex('by_phoneHash', 'phoneHash', { unique: false });
          mediaStore.createIndex('by_category', 'category', { unique: false });
          mediaStore.createIndex('by_tier', 'tier', { unique: false });
          mediaStore.createIndex('by_convId', 'convId', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.outbox)) {
          const outboxStore = db.createObjectStore(STORES.outbox, { keyPath: 'id' });
          outboxStore.createIndex('by_phoneHash', 'phoneHash', { unique: false });
          outboxStore.createIndex('by_convId', 'convId', { unique: false });
          outboxStore.createIndex('by_status', 'status', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORES.meta)) {
          db.createObjectStore(STORES.meta, { keyPath: 'key' });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      req.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function toMs(ts?: Timestamp | null): number | undefined {
  if (!ts) return undefined;
  try {
    if (typeof ts.toMillis === 'function') return ts.toMillis();
  } catch {
    return undefined;
  }
  return undefined;
}

function fromMs(ms?: number): Timestamp | undefined {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return undefined;
  return Timestamp.fromMillis(ms);
}

export function makeConvKey(phoneHash: string, convId: string): string {
  return `${phoneHash}::${convId}`;
}

export function makeMsgKey(phoneHash: string, convId: string, msgId: string): string {
  return `${phoneHash}::${convId}::${msgId}`;
}

export function makeMediaKey(phoneHash: string, mediaId: string): string {
  return `${phoneHash}::${mediaId}`;
}

export function serializeThreadRecord(conv: ThreadRecord): SerializedThreadRecord {
  return {
    id: conv.id,
    members: Array.isArray(conv.members) ? [...conv.members] : [],
    isSelf: Boolean(conv.isSelf),
    aPhoneHash: conv.aPhoneHash,
    aName: conv.aName,
    aPublicKey: conv.aPublicKey,
    aFingerprint: conv.aFingerprint,
    bPhoneHash: conv.bPhoneHash,
    bName: conv.bName,
    bPublicKey: conv.bPublicKey,
    bFingerprint: conv.bFingerprint,
    lastSenderHash: conv.lastSenderHash,
    lastMessageAtMs: toMs(conv.lastMessageAt),
    aLastDeliveredAtMs: toMs(conv.aLastDeliveredAt),
    bLastDeliveredAtMs: toMs(conv.bLastDeliveredAt),
    aLastReadAtMs: toMs(conv.aLastReadAt),
    bLastReadAtMs: toMs(conv.bLastReadAt),
    aTypingAtMs: toMs(conv.aTypingAt),
    bTypingAtMs: toMs(conv.bTypingAt),
    aRecordingAtMs: toMs(conv.aRecordingAt),
    bRecordingAtMs: toMs(conv.bRecordingAt),
    pinnedMessageIds: conv.pinnedMessageIds ? [...conv.pinnedMessageIds] : undefined,
    blockedBy: conv.blockedBy ? [...conv.blockedBy] : undefined,
    createdAtMs: toMs(conv.createdAt),
    updatedAtMs: toMs(conv.updatedAt),
  };
}

export function deserializeThreadRecord(s: SerializedThreadRecord): ThreadRecord {
  return {
    id: s.id,
    members: s.members,
    isSelf: s.isSelf,
    aPhoneHash: s.aPhoneHash,
    aName: s.aName,
    aPublicKey: s.aPublicKey,
    aFingerprint: s.aFingerprint,
    bPhoneHash: s.bPhoneHash,
    bName: s.bName,
    bPublicKey: s.bPublicKey,
    bFingerprint: s.bFingerprint,
    lastSenderHash: s.lastSenderHash,
    lastMessageAt: fromMs(s.lastMessageAtMs),
    aLastDeliveredAt: fromMs(s.aLastDeliveredAtMs),
    bLastDeliveredAt: fromMs(s.bLastDeliveredAtMs),
    aLastReadAt: fromMs(s.aLastReadAtMs),
    bLastReadAt: fromMs(s.bLastReadAtMs),
    aTypingAt: fromMs(s.aTypingAtMs),
    bTypingAt: fromMs(s.bTypingAtMs),
    aRecordingAt: fromMs(s.aRecordingAtMs),
    bRecordingAt: fromMs(s.bRecordingAtMs),
    pinnedMessageIds: s.pinnedMessageIds,
    blockedBy: s.blockedBy,
    createdAt: fromMs(s.createdAtMs),
    updatedAt: fromMs(s.updatedAtMs),
  };
}

export function serializeCipherMessage(
  phoneHash: string,
  convId: string,
  msg: CipherMessage,
): StoredMessageRecord {
  const now = Date.now();
  const createdAtMs = toMs(msg.createdAt) ?? now;
  return {
    accountKey: makeMsgKey(phoneHash, convId, msg.id),
    accountConvKey: makeConvKey(phoneHash, convId),
    phoneHash,
    convId,
    msgId: msg.id,
    senderHash: msg.senderHash,
    ciphertext: msg.ciphertext,
    iv: msg.iv,
    msgType: msg.msgType ?? 'text',
    reactions: msg.reactions ? { ...msg.reactions } : undefined,
    editedAtMs: toMs(msg.editedAt),
    deletedForEveryone: msg.deletedForEveryone,
    deletedFor: msg.deletedFor ? [...msg.deletedFor] : undefined,
    listenedBy: msg.listenedBy ? [...msg.listenedBy] : undefined,
    createdAtMs,
    updatedAtMs: now,
    pending: Boolean(msg.pending),
  };
}

export function deserializeCipherMessage(rec: StoredMessageRecord): CipherMessage {
  return {
    id: rec.msgId,
    senderHash: rec.senderHash,
    ciphertext: rec.ciphertext,
    iv: rec.iv,
    msgType: rec.msgType ?? 'text',
    reactions: rec.reactions,
    editedAt: fromMs(rec.editedAtMs),
    deletedForEveryone: rec.deletedForEveryone,
    deletedFor: rec.deletedFor,
    listenedBy: rec.listenedBy,
    createdAt: fromMs(rec.createdAtMs),
    pending: rec.pending,
  };
}

export async function saveConversationsLocal(
  phoneHash: string,
  conversations: ThreadRecord[],
): Promise<void> {
  if (!phoneHash || conversations.length === 0) return;
  const db = await openLocalDb();
  if (!db) return;
  try {
    const now = Date.now();
    const tx = db.transaction(STORES.conversations, 'readwrite');
    const store = tx.objectStore(STORES.conversations);
    for (const conv of conversations) {
      const serialized = serializeThreadRecord(conv);
      const record: StoredConversationRecord = {
        accountKey: makeConvKey(phoneHash, conv.id),
        phoneHash,
        convId: conv.id,
        lastMessageAtMs: serialized.lastMessageAtMs ?? 0,
        updatedAtMs: serialized.updatedAtMs ?? now,
        record: serialized,
      };
      store.put(record);
    }
    await txDone(tx);
  } catch {
    // Non-blocking persistence error
  }
}

export async function loadConversationsLocal(phoneHash: string): Promise<ThreadRecord[]> {
  if (!phoneHash) return [];
  const db = await openLocalDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORES.conversations, 'readonly');
    const idx = tx.objectStore(STORES.conversations).index('by_phoneHash');
    const rows = (await requestToPromise(idx.getAll(phoneHash))) as StoredConversationRecord[];
    return rows
      .sort((a, b) => (b.lastMessageAtMs || 0) - (a.lastMessageAtMs || 0))
      .map((row) => deserializeThreadRecord(row.record));
  } catch {
    return [];
  }
}

export async function saveMessagesLocal(
  phoneHash: string,
  convId: string,
  messages: CipherMessage[],
): Promise<void> {
  if (!phoneHash || !convId || messages.length === 0) return;
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORES.messages, 'readwrite');
    const store = tx.objectStore(STORES.messages);
    for (const msg of messages) {
      store.put(serializeCipherMessage(phoneHash, convId, msg));
    }
    await txDone(tx);
  } catch {
    // Non-blocking persistence error
  }
}

export async function loadMessagesLocal(
  phoneHash: string,
  convId: string,
): Promise<CipherMessage[]> {
  if (!phoneHash || !convId) return [];
  const db = await openLocalDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORES.messages, 'readonly');
    const idx = tx.objectStore(STORES.messages).index('by_accountConv');
    const rows = (await requestToPromise(
      idx.getAll(makeConvKey(phoneHash, convId)),
    )) as StoredMessageRecord[];
    return rows
      .sort((a, b) => {
        const aMs = a.createdAtMs || (a.pending ? Number.MAX_SAFE_INTEGER : 0);
        const bMs = b.createdAtMs || (b.pending ? Number.MAX_SAFE_INTEGER : 0);
        return aMs - bMs;
      })
      .map(deserializeCipherMessage);
  } catch {
    return [];
  }
}

export async function deleteSingleMessageLocal(
  phoneHash: string,
  convId: string,
  msgId: string,
): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORES.messages, 'readwrite');
    tx.objectStore(STORES.messages).delete(makeMsgKey(phoneHash, convId, msgId));
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function listMessagesByAccountLocal(
  phoneHash: string,
): Promise<StoredMessageRecord[]> {
  const db = await openLocalDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORES.messages, 'readonly');
    const idx = tx.objectStore(STORES.messages).index('by_phoneHash');
    return (await requestToPromise(idx.getAll(phoneHash))) as StoredMessageRecord[];
  } catch {
    return [];
  }
}

export async function putMediaEntryLocal(entry: StoredMediaEntry): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORES.media, 'readwrite');
    tx.objectStore(STORES.media).put(entry);
    await txDone(tx);
  } catch {
    // Non-blocking persistence error
  }
}

export async function getMediaEntryLocal(
  phoneHash: string,
  mediaId: string,
): Promise<StoredMediaEntry | null> {
  const db = await openLocalDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORES.media, 'readonly');
    const row = (await requestToPromise(
      tx.objectStore(STORES.media).get(makeMediaKey(phoneHash, mediaId)),
    )) as StoredMediaEntry | undefined;
    return row ?? null;
  } catch {
    return null;
  }
}

export async function listMediaByAccountLocal(phoneHash: string): Promise<StoredMediaEntry[]> {
  const db = await openLocalDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORES.media, 'readonly');
    const idx = tx.objectStore(STORES.media).index('by_phoneHash');
    return (await requestToPromise(idx.getAll(phoneHash))) as StoredMediaEntry[];
  } catch {
    return [];
  }
}

export async function deleteMediaEntryLocal(phoneHash: string, mediaId: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORES.media, 'readwrite');
    tx.objectStore(STORES.media).delete(makeMediaKey(phoneHash, mediaId));
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function deleteMediaEntriesByTierLocal(
  phoneHash: string,
  tier: StorageTier,
): Promise<StoredMediaEntry[]> {
  const db = await openLocalDb();
  if (!db) return [];
  const removed: StoredMediaEntry[] = [];
  try {
    const rows = await listMediaByAccountLocal(phoneHash);
    const targets = rows.filter((r) => r.tier === tier);
    if (targets.length === 0) return [];
    const tx = db.transaction(STORES.media, 'readwrite');
    const store = tx.objectStore(STORES.media);
    for (const row of targets) {
      store.delete(row.accountKey);
      removed.push(row);
    }
    await txDone(tx);
  } catch {
    // Ignore
  }
  return removed;
}

export async function deleteMediaEntriesByCategoryLocal(
  phoneHash: string,
  category: MediaCategory,
): Promise<StoredMediaEntry[]> {
  const db = await openLocalDb();
  if (!db) return [];
  const removed: StoredMediaEntry[] = [];
  try {
    const rows = await listMediaByAccountLocal(phoneHash);
    const targets = rows.filter((r) => r.category === category);
    if (targets.length === 0) return [];
    const tx = db.transaction(STORES.media, 'readwrite');
    const store = tx.objectStore(STORES.media);
    for (const row of targets) {
      store.delete(row.accountKey);
      removed.push(row);
    }
    await txDone(tx);
  } catch {
    // Ignore
  }
  return removed;
}

export async function putOutboxRecordLocal(record: OutboxQueueRecord): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORES.outbox, 'readwrite');
    tx.objectStore(STORES.outbox).put(record);
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function listOutboxByAccountLocal(
  phoneHash: string,
  convId?: string,
  statuses?: OutboxStatus[],
): Promise<OutboxQueueRecord[]> {
  const db = await openLocalDb();
  if (!db) return [];
  try {
    const tx = db.transaction(STORES.outbox, 'readonly');
    const idx = tx.objectStore(STORES.outbox).index('by_phoneHash');
    const rows = (await requestToPromise(idx.getAll(phoneHash))) as OutboxQueueRecord[];
    return rows
      .filter((r) => (!convId || r.convId === convId) && (!statuses || statuses.includes(r.status)))
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch {
    return [];
  }
}

export async function getOutboxRecordLocal(id: string): Promise<OutboxQueueRecord | null> {
  const db = await openLocalDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORES.outbox, 'readonly');
    const row = (await requestToPromise(
      tx.objectStore(STORES.outbox).get(id),
    )) as OutboxQueueRecord | undefined;
    return row ?? null;
  } catch {
    return null;
  }
}

export async function deleteOutboxRecordLocal(id: string): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORES.outbox, 'readwrite');
    tx.objectStore(STORES.outbox).delete(id);
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function setMetaLocal(key: string, value: unknown): Promise<void> {
  const db = await openLocalDb();
  if (!db) return;
  try {
    const rec: StoredMetaRecord = { key, value, updatedAtMs: Date.now() };
    const tx = db.transaction(STORES.meta, 'readwrite');
    tx.objectStore(STORES.meta).put(rec);
    await txDone(tx);
  } catch {
    // Ignore
  }
}

export async function getMetaLocal<T>(key: string): Promise<T | null> {
  const db = await openLocalDb();
  if (!db) return null;
  try {
    const tx = db.transaction(STORES.meta, 'readonly');
    const row = (await requestToPromise(tx.objectStore(STORES.meta).get(key))) as
      | StoredMetaRecord
      | undefined;
    return row ? (row.value as T) : null;
  } catch {
    return null;
  }
}

interface SerializedPhoneAccountSnapshot {
  phoneHash: string;
  displayName: string;
  publicKeySpki: string;
  keyFingerprint: string;
  pinHash: string;
  pinSalt: string;
  pinIterations: number;
  wrappedPrivateKey: string;
  wrapIv: string;
  wrapSalt: string;
  triggerMode: 'equals' | 'double_equals';
  autoLockMinutes: number;
  bio?: string;
  avatarDataUrl?: string;
  isOnline?: boolean;
  lastActiveAtMs?: number;
  privacySettings?: {
    lastSeen: 'everyone' | 'contacts' | 'nobody';
    avatar: 'everyone' | 'contacts' | 'nobody';
    bio: 'everyone' | 'contacts' | 'nobody';
  };
  createdAtMs?: number;
  updatedAtMs?: number;
}

const ACCOUNT_SNAPSHOT_PREFIX = 'account_snapshot::';

export function serializePhoneAccountSnapshot(
  account: import('../types/appTypes').PhoneAccountDoc,
): SerializedPhoneAccountSnapshot {
  return {
    phoneHash: account.phoneHash,
    displayName: account.displayName,
    publicKeySpki: account.publicKeySpki,
    keyFingerprint: account.keyFingerprint,
    pinHash: account.pinHash,
    pinSalt: account.pinSalt,
    pinIterations: account.pinIterations,
    wrappedPrivateKey: account.wrappedPrivateKey,
    wrapIv: account.wrapIv,
    wrapSalt: account.wrapSalt,
    triggerMode: account.triggerMode,
    autoLockMinutes: account.autoLockMinutes,
    bio: account.bio,
    avatarDataUrl: account.avatarDataUrl,
    isOnline: account.isOnline,
    lastActiveAtMs: toMs(account.lastActiveAt),
    privacySettings: account.privacySettings ? { ...account.privacySettings } : undefined,
    createdAtMs: toMs(account.createdAt),
    updatedAtMs: toMs(account.updatedAt),
  };
}

export function deserializePhoneAccountSnapshot(
  s: SerializedPhoneAccountSnapshot,
): import('../types/appTypes').PhoneAccountDoc {
  return {
    phoneHash: s.phoneHash,
    displayName: s.displayName,
    publicKeySpki: s.publicKeySpki,
    keyFingerprint: s.keyFingerprint,
    pinHash: s.pinHash,
    pinSalt: s.pinSalt,
    pinIterations: s.pinIterations,
    wrappedPrivateKey: s.wrappedPrivateKey,
    wrapIv: s.wrapIv,
    wrapSalt: s.wrapSalt,
    triggerMode: s.triggerMode,
    autoLockMinutes: s.autoLockMinutes,
    bio: s.bio,
    avatarDataUrl: s.avatarDataUrl,
    isOnline: s.isOnline,
    lastActiveAt: fromMs(s.lastActiveAtMs),
    privacySettings: s.privacySettings,
    createdAt: fromMs(s.createdAtMs),
    updatedAt: fromMs(s.updatedAtMs),
  };
}

/**
 * Persists the encrypted PhoneAccountDoc envelope (wrappedPrivateKey remains AES-GCM wrapped).
 * NEVER stores the plaintext secret code or unwrapped CryptoKey.
 */
export async function saveAccountSnapshotLocal(
  account: import('../types/appTypes').PhoneAccountDoc,
): Promise<void> {
  if (!account.phoneHash || !/^[a-f0-9]{64}$/.test(account.phoneHash)) return;
  await setMetaLocal(
    `${ACCOUNT_SNAPSHOT_PREFIX}${account.phoneHash}`,
    serializePhoneAccountSnapshot(account),
  );
}

export async function loadAccountSnapshotLocal(
  phoneHash: string,
): Promise<import('../types/appTypes').PhoneAccountDoc | null> {
  if (!phoneHash || !/^[a-f0-9]{64}$/.test(phoneHash)) return null;
  const raw = await getMetaLocal<SerializedPhoneAccountSnapshot>(
    `${ACCOUNT_SNAPSHOT_PREFIX}${phoneHash}`,
  );
  if (!raw || raw.phoneHash !== phoneHash || !raw.wrappedPrivateKey || !raw.pinHash) {
    return null;
  }
  return deserializePhoneAccountSnapshot(raw);
}

// ---------------------------------------------------------------------------
// Phase 4: Account-isolated local snapshots for Groups, Channels, and Statuses
// Reuses the existing calc_vault_local_v1 `meta` object store (no DB version bump
// and no parallel storage system). Every key is scoped strictly by phoneHash.
// ---------------------------------------------------------------------------

export type LocalSyncState = 'local' | 'syncing' | 'synced' | 'offline';

export interface LocalCollectionResult<T> {
  items: T[];
  lastSyncedAtMs: number;
  hasLocalSnapshot: boolean;
}

interface StoredCollectionEnvelope<T> {
  phoneHash: string;
  items: T[];
  lastSyncedAtMs: number;
}

const GROUPS_SNAPSHOT_PREFIX = 'groups_snapshot::';
const GROUP_MESSAGES_PREFIX = 'group_messages::';
const CHANNELS_SNAPSHOT_PREFIX = 'channels_snapshot::';
const CHANNEL_POSTS_PREFIX = 'channel_posts::';
const STATUSES_SNAPSHOT_PREFIX = 'statuses_snapshot::';
const STATUS_TTL_MS = 24 * 60 * 60 * 1000;

function isValidAccountHash(phoneHash: string): boolean {
  return Boolean(phoneHash && /^[a-f0-9]{64}$/.test(phoneHash));
}

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    if (item && typeof item.id === 'string' && item.id) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

function toMsRecord(rec?: Record<string, Timestamp>): Record<string, number> | undefined {
  if (!rec) return undefined;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(rec)) {
    const ms = toMs(v);
    if (ms !== undefined) out[k] = ms;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function fromMsRecord(rec?: Record<string, number>): Record<string, Timestamp> | undefined {
  if (!rec) return undefined;
  const out: Record<string, Timestamp> = {};
  for (const [k, v] of Object.entries(rec)) {
    const ts = fromMs(v);
    if (ts) out[k] = ts;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface SerializedGroupDoc {
  id: string;
  name: string;
  description?: string;
  avatarDataUrl?: string;
  adminHashes: string[];
  memberHashes: string[];
  membersMap: Record<string, string>;
  onlyAdminsSend?: boolean;
  onlyAdminsEditInfo?: boolean;
  onlyAdminsAddMembers?: boolean;
  requireJoinApproval?: boolean;
  onlyAdminsPin?: boolean;
  pinnedMessageIds?: string[];
  inviteCode?: string;
  inviteEnabled?: boolean;
  memberLastReadMapMs?: Record<string, number>;
  lastSenderHash: string;
  lastSenderName?: string;
  lastPreview?: string;
  lastMessageAtMs?: number;
  typingMapMs?: Record<string, number>;
  recordingMapMs?: Record<string, number>;
  createdByHash: string;
  createdAtMs?: number;
  updatedAtMs?: number;
}

interface SerializedGroupMessageDoc {
  id: string;
  senderHash: string;
  senderName: string;
  msgType: import('../types/appTypes').GroupMessageType;
  text: string;
  mediaData?: string;
  mediaMeta?: import('../types/appTypes').GroupMediaMeta;
  mentions?: string[];
  forwarded?: boolean;
  replyTo?: import('../types/appTypes').ReplyQuote;
  reactions?: Record<string, string>;
  editedAtMs?: number;
  deletedForEveryone?: boolean;
  deletedFor?: string[];
  createdAtMs?: number;
  pending?: boolean;
}

interface SerializedChannelDoc {
  id: string;
  name: string;
  description?: string;
  avatarDataUrl?: string;
  ownerHash: string;
  ownerName: string;
  followerHashes: string[];
  followerCount: number;
  lastPostPreview?: string;
  lastPostAtMs?: number;
  createdAtMs?: number;
  updatedAtMs?: number;
}

interface SerializedChannelPostDoc {
  id: string;
  channelId: string;
  authorHash: string;
  authorName: string;
  kind: 'text' | 'image';
  text: string;
  imageDataUrl?: string;
  reactions?: Record<string, string>;
  createdAtMs?: number;
  pending?: boolean;
}

interface SerializedStatusUpdateDoc {
  id: string;
  authorHash: string;
  authorName: string;
  authorAvatar?: string;
  kind: import('../types/appTypes').StatusKind;
  text?: string;
  bgColor?: string;
  imageDataUrl?: string;
  videoDataUrl?: string;
  videoMime?: string;
  videoDurationSec?: number;
  caption?: string;
  privacyMode?: import('../types/appTypes').StatusPrivacyMode;
  allowedHashes?: string[];
  excludedHashes?: string[];
  expiresAtMs?: number;
  createdAtMs?: number;
}

export function serializeGroupDoc(g: import('../types/appTypes').GroupDoc): SerializedGroupDoc {
  return {
    id: g.id,
    name: g.name,
    description: g.description,
    avatarDataUrl: g.avatarDataUrl,
    adminHashes: Array.isArray(g.adminHashes) ? [...g.adminHashes] : [],
    memberHashes: Array.isArray(g.memberHashes) ? [...g.memberHashes] : [],
    membersMap: g.membersMap ? { ...g.membersMap } : {},
    onlyAdminsSend: g.onlyAdminsSend,
    onlyAdminsEditInfo: g.onlyAdminsEditInfo,
    onlyAdminsAddMembers: g.onlyAdminsAddMembers,
    requireJoinApproval: g.requireJoinApproval,
    onlyAdminsPin: g.onlyAdminsPin,
    pinnedMessageIds: Array.isArray(g.pinnedMessageIds) ? [...g.pinnedMessageIds] : undefined,
    inviteCode: g.inviteCode,
    inviteEnabled: g.inviteEnabled,
    memberLastReadMapMs: toMsRecord(g.memberLastReadMap),
    lastSenderHash: g.lastSenderHash,
    lastSenderName: g.lastSenderName,
    lastPreview: g.lastPreview,
    lastMessageAtMs: toMs(g.lastMessageAt),
    typingMapMs: toMsRecord(g.typingMap),
    recordingMapMs: toMsRecord(g.recordingMap),
    createdByHash: g.createdByHash,
    createdAtMs: toMs(g.createdAt),
    updatedAtMs: toMs(g.updatedAt),
  };
}

export function deserializeGroupDoc(s: SerializedGroupDoc): import('../types/appTypes').GroupDoc {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    avatarDataUrl: s.avatarDataUrl,
    adminHashes: s.adminHashes,
    memberHashes: s.memberHashes,
    membersMap: s.membersMap,
    onlyAdminsSend: s.onlyAdminsSend,
    onlyAdminsEditInfo: s.onlyAdminsEditInfo,
    onlyAdminsAddMembers: s.onlyAdminsAddMembers,
    requireJoinApproval: s.requireJoinApproval,
    onlyAdminsPin: s.onlyAdminsPin,
    pinnedMessageIds: s.pinnedMessageIds,
    inviteCode: s.inviteCode,
    inviteEnabled: s.inviteEnabled,
    memberLastReadMap: fromMsRecord(s.memberLastReadMapMs),
    lastSenderHash: s.lastSenderHash,
    lastSenderName: s.lastSenderName,
    lastPreview: s.lastPreview,
    lastMessageAt: fromMs(s.lastMessageAtMs),
    typingMap: fromMsRecord(s.typingMapMs),
    recordingMap: fromMsRecord(s.recordingMapMs),
    createdByHash: s.createdByHash,
    createdAt: fromMs(s.createdAtMs),
    updatedAt: fromMs(s.updatedAtMs),
  };
}

export function serializeGroupMessageDoc(
  m: import('../types/appTypes').GroupMessageDoc,
): SerializedGroupMessageDoc {
  return {
    id: m.id,
    senderHash: m.senderHash,
    senderName: m.senderName,
    msgType: m.msgType,
    text: m.text,
    mediaData: m.mediaData,
    mediaMeta: m.mediaMeta ? { ...m.mediaMeta } : undefined,
    mentions: Array.isArray(m.mentions) ? [...m.mentions] : undefined,
    forwarded: m.forwarded,
    replyTo: m.replyTo ? { ...m.replyTo } : undefined,
    reactions: m.reactions ? { ...m.reactions } : undefined,
    editedAtMs: toMs(m.editedAt),
    deletedForEveryone: m.deletedForEveryone,
    deletedFor: m.deletedFor ? [...m.deletedFor] : undefined,
    createdAtMs: toMs(m.createdAt),
    pending: Boolean(m.pending),
  };
}

export function deserializeGroupMessageDoc(
  s: SerializedGroupMessageDoc,
): import('../types/appTypes').GroupMessageDoc {
  return {
    id: s.id,
    senderHash: s.senderHash,
    senderName: s.senderName,
    msgType: s.msgType,
    text: s.text,
    mediaData: s.mediaData,
    mediaMeta: s.mediaMeta,
    mentions: s.mentions,
    forwarded: s.forwarded,
    replyTo: s.replyTo,
    reactions: s.reactions,
    editedAt: fromMs(s.editedAtMs),
    deletedForEveryone: s.deletedForEveryone,
    deletedFor: s.deletedFor,
    createdAt: fromMs(s.createdAtMs),
    pending: s.pending,
  };
}

export function serializeChannelDoc(c: import('../types/appTypes').ChannelDoc): SerializedChannelDoc {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    avatarDataUrl: c.avatarDataUrl,
    ownerHash: c.ownerHash,
    ownerName: c.ownerName,
    followerHashes: Array.isArray(c.followerHashes) ? [...c.followerHashes] : [],
    followerCount: c.followerCount,
    lastPostPreview: c.lastPostPreview,
    lastPostAtMs: toMs(c.lastPostAt),
    createdAtMs: toMs(c.createdAt),
    updatedAtMs: toMs(c.updatedAt),
  };
}

export function deserializeChannelDoc(s: SerializedChannelDoc): import('../types/appTypes').ChannelDoc {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    avatarDataUrl: s.avatarDataUrl,
    ownerHash: s.ownerHash,
    ownerName: s.ownerName,
    followerHashes: s.followerHashes,
    followerCount: s.followerCount,
    lastPostPreview: s.lastPostPreview,
    lastPostAt: fromMs(s.lastPostAtMs),
    createdAt: fromMs(s.createdAtMs),
    updatedAt: fromMs(s.updatedAtMs),
  };
}

export function serializeChannelPostDoc(
  p: import('../types/appTypes').ChannelPostDoc,
): SerializedChannelPostDoc {
  return {
    id: p.id,
    channelId: p.channelId,
    authorHash: p.authorHash,
    authorName: p.authorName,
    kind: p.kind,
    text: p.text,
    imageDataUrl: p.imageDataUrl,
    reactions: p.reactions ? { ...p.reactions } : undefined,
    createdAtMs: toMs(p.createdAt),
    pending: Boolean(p.pending),
  };
}

export function deserializeChannelPostDoc(
  s: SerializedChannelPostDoc,
): import('../types/appTypes').ChannelPostDoc {
  return {
    id: s.id,
    channelId: s.channelId,
    authorHash: s.authorHash,
    authorName: s.authorName,
    kind: s.kind,
    text: s.text,
    imageDataUrl: s.imageDataUrl,
    reactions: s.reactions,
    createdAt: fromMs(s.createdAtMs),
    pending: s.pending,
  };
}

export function serializeStatusUpdateDoc(
  st: import('../types/appTypes').StatusUpdateDoc,
): SerializedStatusUpdateDoc {
  return {
    id: st.id,
    authorHash: st.authorHash,
    authorName: st.authorName,
    authorAvatar: st.authorAvatar,
    kind: st.kind,
    text: st.text,
    bgColor: st.bgColor,
    imageDataUrl: st.imageDataUrl,
    videoDataUrl: st.videoDataUrl,
    videoMime: st.videoMime,
    videoDurationSec: st.videoDurationSec,
    caption: st.caption,
    privacyMode: st.privacyMode,
    allowedHashes: Array.isArray(st.allowedHashes) ? [...st.allowedHashes] : undefined,
    excludedHashes: Array.isArray(st.excludedHashes) ? [...st.excludedHashes] : undefined,
    expiresAtMs: toMs(st.expiresAt),
    createdAtMs: toMs(st.createdAt) ?? st.localCreatedAtMs,
  };
}

export function deserializeStatusUpdateDoc(
  s: SerializedStatusUpdateDoc,
): import('../types/appTypes').StatusUpdateDoc {
  return {
    id: s.id,
    authorHash: s.authorHash,
    authorName: s.authorName,
    authorAvatar: s.authorAvatar,
    kind: s.kind,
    text: s.text,
    bgColor: s.bgColor,
    imageDataUrl: s.imageDataUrl,
    videoDataUrl: s.videoDataUrl,
    videoMime: s.videoMime,
    videoDurationSec: s.videoDurationSec,
    caption: s.caption,
    privacyMode: s.privacyMode,
    allowedHashes: s.allowedHashes,
    excludedHashes: s.excludedHashes,
    expiresAt: fromMs(s.expiresAtMs),
    createdAt: fromMs(s.createdAtMs),
  };
}

export async function saveGroupsLocal(
  phoneHash: string,
  groups: import('../types/appTypes').GroupDoc[],
  syncedAtMs = Date.now(),
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  const serialized = dedupeById(groups.map(serializeGroupDoc)).sort(
    (a, b) => (b.lastMessageAtMs ?? 0) - (a.lastMessageAtMs ?? 0),
  );
  const envelope: StoredCollectionEnvelope<SerializedGroupDoc> = {
    phoneHash,
    items: serialized,
    lastSyncedAtMs: syncedAtMs,
  };
  await setMetaLocal(`${GROUPS_SNAPSHOT_PREFIX}${phoneHash}`, envelope);
}

export async function loadGroupsLocal(
  phoneHash: string,
): Promise<LocalCollectionResult<import('../types/appTypes').GroupDoc>> {
  if (!isValidAccountHash(phoneHash)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const env = await getMetaLocal<StoredCollectionEnvelope<SerializedGroupDoc>>(
    `${GROUPS_SNAPSHOT_PREFIX}${phoneHash}`,
  );
  if (!env || env.phoneHash !== phoneHash || !Array.isArray(env.items)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const items = dedupeById(env.items)
    .sort((a, b) => (b.lastMessageAtMs ?? 0) - (a.lastMessageAtMs ?? 0))
    .map(deserializeGroupDoc);
  return {
    items,
    lastSyncedAtMs: env.lastSyncedAtMs || 0,
    hasLocalSnapshot: true,
  };
}

export async function saveGroupMessagesLocal(
  phoneHash: string,
  groupId: string,
  messages: import('../types/appTypes').GroupMessageDoc[],
  syncedAtMs = Date.now(),
): Promise<void> {
  if (!isValidAccountHash(phoneHash) || !groupId) return;
  const serialized = dedupeById(messages.map(serializeGroupMessageDoc)).sort((a, b) => {
    const aMs = a.createdAtMs ?? (a.pending ? Number.MAX_SAFE_INTEGER : 0);
    const bMs = b.createdAtMs ?? (b.pending ? Number.MAX_SAFE_INTEGER : 0);
    return aMs - bMs;
  });
  const envelope: StoredCollectionEnvelope<SerializedGroupMessageDoc> = {
    phoneHash,
    items: serialized,
    lastSyncedAtMs: syncedAtMs,
  };
  await setMetaLocal(`${GROUP_MESSAGES_PREFIX}${phoneHash}::${groupId}`, envelope);
}

export async function loadGroupMessagesLocal(
  phoneHash: string,
  groupId: string,
): Promise<LocalCollectionResult<import('../types/appTypes').GroupMessageDoc>> {
  if (!isValidAccountHash(phoneHash) || !groupId) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const env = await getMetaLocal<StoredCollectionEnvelope<SerializedGroupMessageDoc>>(
    `${GROUP_MESSAGES_PREFIX}${phoneHash}::${groupId}`,
  );
  if (!env || env.phoneHash !== phoneHash || !Array.isArray(env.items)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const items = dedupeById(env.items)
    .sort((a, b) => {
      const aMs = a.createdAtMs ?? (a.pending ? Number.MAX_SAFE_INTEGER : 0);
      const bMs = b.createdAtMs ?? (b.pending ? Number.MAX_SAFE_INTEGER : 0);
      return aMs - bMs;
    })
    .map(deserializeGroupMessageDoc);
  return {
    items,
    lastSyncedAtMs: env.lastSyncedAtMs || 0,
    hasLocalSnapshot: true,
  };
}

export async function saveChannelsLocal(
  phoneHash: string,
  channels: import('../types/appTypes').ChannelDoc[],
  syncedAtMs = Date.now(),
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  const serialized = dedupeById(channels.map(serializeChannelDoc)).sort(
    (a, b) => (b.lastPostAtMs ?? 0) - (a.lastPostAtMs ?? 0),
  );
  const envelope: StoredCollectionEnvelope<SerializedChannelDoc> = {
    phoneHash,
    items: serialized,
    lastSyncedAtMs: syncedAtMs,
  };
  await setMetaLocal(`${CHANNELS_SNAPSHOT_PREFIX}${phoneHash}`, envelope);
}

export async function loadChannelsLocal(
  phoneHash: string,
): Promise<LocalCollectionResult<import('../types/appTypes').ChannelDoc>> {
  if (!isValidAccountHash(phoneHash)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const env = await getMetaLocal<StoredCollectionEnvelope<SerializedChannelDoc>>(
    `${CHANNELS_SNAPSHOT_PREFIX}${phoneHash}`,
  );
  if (!env || env.phoneHash !== phoneHash || !Array.isArray(env.items)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const items = dedupeById(env.items)
    .sort((a, b) => (b.lastPostAtMs ?? 0) - (a.lastPostAtMs ?? 0))
    .map(deserializeChannelDoc);
  return {
    items,
    lastSyncedAtMs: env.lastSyncedAtMs || 0,
    hasLocalSnapshot: true,
  };
}

export async function saveChannelPostsLocal(
  phoneHash: string,
  channelId: string,
  posts: import('../types/appTypes').ChannelPostDoc[],
  syncedAtMs = Date.now(),
): Promise<void> {
  if (!isValidAccountHash(phoneHash) || !channelId) return;
  const serialized = dedupeById(posts.map(serializeChannelPostDoc)).sort((a, b) => {
    const aMs = a.createdAtMs ?? (a.pending ? Number.MAX_SAFE_INTEGER : 0);
    const bMs = b.createdAtMs ?? (b.pending ? Number.MAX_SAFE_INTEGER : 0);
    return aMs - bMs;
  });
  const envelope: StoredCollectionEnvelope<SerializedChannelPostDoc> = {
    phoneHash,
    items: serialized,
    lastSyncedAtMs: syncedAtMs,
  };
  await setMetaLocal(`${CHANNEL_POSTS_PREFIX}${phoneHash}::${channelId}`, envelope);
}

export async function loadChannelPostsLocal(
  phoneHash: string,
  channelId: string,
): Promise<LocalCollectionResult<import('../types/appTypes').ChannelPostDoc>> {
  if (!isValidAccountHash(phoneHash) || !channelId) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const env = await getMetaLocal<StoredCollectionEnvelope<SerializedChannelPostDoc>>(
    `${CHANNEL_POSTS_PREFIX}${phoneHash}::${channelId}`,
  );
  if (!env || env.phoneHash !== phoneHash || !Array.isArray(env.items)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const items = dedupeById(env.items)
    .sort((a, b) => {
      const aMs = a.createdAtMs ?? (a.pending ? Number.MAX_SAFE_INTEGER : 0);
      const bMs = b.createdAtMs ?? (b.pending ? Number.MAX_SAFE_INTEGER : 0);
      return aMs - bMs;
    })
    .map(deserializeChannelPostDoc);
  return {
    items,
    lastSyncedAtMs: env.lastSyncedAtMs || 0,
    hasLocalSnapshot: true,
  };
}

function isSerializedStatusExpired(st: SerializedStatusUpdateDoc, nowMs: number): boolean {
  if (typeof st.expiresAtMs === 'number' && st.expiresAtMs > 0 && st.expiresAtMs <= nowMs) {
    return true;
  }
  if (typeof st.createdAtMs === 'number' && st.createdAtMs > 0 && nowMs - st.createdAtMs > STATUS_TTL_MS) {
    return true;
  }
  return false;
}

export async function saveStatusesLocal(
  phoneHash: string,
  statuses: import('../types/appTypes').StatusUpdateDoc[],
  syncedAtMs = Date.now(),
  nowMs = Date.now(),
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  const serialized = dedupeById(statuses.map(serializeStatusUpdateDoc))
    .filter((st) => !isSerializedStatusExpired(st, nowMs))
    .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
  const envelope: StoredCollectionEnvelope<SerializedStatusUpdateDoc> = {
    phoneHash,
    items: serialized,
    lastSyncedAtMs: syncedAtMs,
  };
  await setMetaLocal(`${STATUSES_SNAPSHOT_PREFIX}${phoneHash}`, envelope);
}

export async function loadStatusesLocal(
  phoneHash: string,
  allowedAuthorHashes?: string[],
  nowMs = Date.now(),
): Promise<LocalCollectionResult<import('../types/appTypes').StatusUpdateDoc>> {
  if (!isValidAccountHash(phoneHash)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const env = await getMetaLocal<StoredCollectionEnvelope<SerializedStatusUpdateDoc>>(
    `${STATUSES_SNAPSHOT_PREFIX}${phoneHash}`,
  );
  if (!env || env.phoneHash !== phoneHash || !Array.isArray(env.items)) {
    return { items: [], lastSyncedAtMs: 0, hasLocalSnapshot: false };
  }
  const allowedSet = allowedAuthorHashes && allowedAuthorHashes.length > 0
    ? new Set(allowedAuthorHashes)
    : null;
  const items = dedupeById(env.items)
    .filter((st) => {
      if (isSerializedStatusExpired(st, nowMs)) return false;
      if (allowedSet && !allowedSet.has(st.authorHash)) return false;
      return true;
    })
    .sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0))
    .map(deserializeStatusUpdateDoc);
  return {
    items,
    lastSyncedAtMs: env.lastSyncedAtMs || 0,
    hasLocalSnapshot: true,
  };
}

// ---------------------------------------------------------------------------
// Account-isolated Status Outbox, Pending Views, Pending Reactions & Seen Map
// Reuses existing calc_vault_local_v1 `meta` store (no DB_VERSION bump).
// ---------------------------------------------------------------------------

const STATUS_OUTBOX_PREFIX = 'status_outbox::';
const STATUS_PENDING_VIEWS_PREFIX = 'status_pending_views::';
const STATUS_PENDING_REACTIONS_PREFIX = 'status_pending_reactions::';
const STATUS_SEEN_MAP_PREFIX = 'status_seen_map::';

export interface StoredStatusOutboxItem {
  id: string;
  authorHash: string;
  authorName: string;
  authorAvatar?: string;
  kind: import('../types/appTypes').StatusKind;
  text?: string;
  bgColor?: string;
  imageDataUrl?: string;
  videoDataUrl?: string;
  videoMime?: string;
  videoDurationSec?: number;
  caption?: string;
  privacyMode: import('../types/appTypes').StatusPrivacyMode;
  allowedHashes?: string[];
  excludedHashes?: string[];
  status: 'queued' | 'sending' | 'failed';
  attempts: number;
  lastError?: string;
  createdAtMs: number;
}

export interface StoredPendingStatusView {
  statusId: string;
  viewerHash: string;
  viewerName: string;
  viewerAvatar?: string;
  readReceiptsEnabled: boolean;
  viewedAtMs: number;
}

export interface StoredPendingStatusReaction {
  statusId: string;
  reactorHash: string;
  emoji: string;
  createdAtMs: number;
}

export async function saveStatusOutboxLocal(
  phoneHash: string,
  items: StoredStatusOutboxItem[],
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  await setMetaLocal(`${STATUS_OUTBOX_PREFIX}${phoneHash}`, {
    phoneHash,
    items: dedupeById(items).slice(0, 50),
  });
}

export async function loadStatusOutboxLocal(
  phoneHash: string,
): Promise<StoredStatusOutboxItem[]> {
  if (!isValidAccountHash(phoneHash)) return [];
  const raw = await getMetaLocal<{ phoneHash: string; items: StoredStatusOutboxItem[] }>(
    `${STATUS_OUTBOX_PREFIX}${phoneHash}`,
  );
  if (!raw || raw.phoneHash !== phoneHash || !Array.isArray(raw.items)) return [];
  return raw.items.filter((it) => it && typeof it.id === 'string' && it.authorHash === phoneHash);
}

export async function savePendingStatusViewsLocal(
  phoneHash: string,
  items: StoredPendingStatusView[],
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  const deduped = new Map<string, StoredPendingStatusView>();
  for (const it of items) {
    if (it && it.statusId && it.viewerHash === phoneHash) {
      const prev = deduped.get(it.statusId);
      if (!prev) {
        deduped.set(it.statusId, it);
      } else {
        deduped.set(it.statusId, {
          ...prev,
          viewedAtMs: Math.min(prev.viewedAtMs, it.viewedAtMs),
          readReceiptsEnabled: prev.readReceiptsEnabled || it.readReceiptsEnabled,
        });
      }
    }
  }
  await setMetaLocal(`${STATUS_PENDING_VIEWS_PREFIX}${phoneHash}`, {
    phoneHash,
    items: Array.from(deduped.values()).slice(0, 300),
  });
}

export async function loadPendingStatusViewsLocal(
  phoneHash: string,
): Promise<StoredPendingStatusView[]> {
  if (!isValidAccountHash(phoneHash)) return [];
  const raw = await getMetaLocal<{ phoneHash: string; items: StoredPendingStatusView[] }>(
    `${STATUS_PENDING_VIEWS_PREFIX}${phoneHash}`,
  );
  if (!raw || raw.phoneHash !== phoneHash || !Array.isArray(raw.items)) return [];
  return raw.items.filter((it) => it && it.statusId && it.viewerHash === phoneHash);
}

export async function savePendingStatusReactionsLocal(
  phoneHash: string,
  items: StoredPendingStatusReaction[],
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  const deduped = new Map<string, StoredPendingStatusReaction>();
  for (const it of items) {
    if (it && it.statusId && it.reactorHash === phoneHash) {
      deduped.set(it.statusId, it);
    }
  }
  await setMetaLocal(`${STATUS_PENDING_REACTIONS_PREFIX}${phoneHash}`, {
    phoneHash,
    items: Array.from(deduped.values()).slice(0, 200),
  });
}

export async function loadPendingStatusReactionsLocal(
  phoneHash: string,
): Promise<StoredPendingStatusReaction[]> {
  if (!isValidAccountHash(phoneHash)) return [];
  const raw = await getMetaLocal<{ phoneHash: string; items: StoredPendingStatusReaction[] }>(
    `${STATUS_PENDING_REACTIONS_PREFIX}${phoneHash}`,
  );
  if (!raw || raw.phoneHash !== phoneHash || !Array.isArray(raw.items)) return [];
  return raw.items.filter((it) => it && it.statusId && it.reactorHash === phoneHash);
}

export async function saveStatusSeenMapLocal(
  phoneHash: string,
  map: Record<string, number>,
  nowMs = Date.now(),
): Promise<void> {
  if (!isValidAccountHash(phoneHash)) return;
  const clean: Record<string, number> = {};
  const entries = Object.entries(map)
    .filter(([, ts]) => typeof ts === 'number' && Number.isFinite(ts) && nowMs - ts <= STATUS_TTL_MS * 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 300);
  for (const [id, ts] of entries) clean[id] = ts;
  await setMetaLocal(`${STATUS_SEEN_MAP_PREFIX}${phoneHash}`, {
    phoneHash,
    viewedMap: clean,
  });
}

export async function loadStatusSeenMapLocal(
  phoneHash: string,
  nowMs = Date.now(),
): Promise<Record<string, number>> {
  if (!isValidAccountHash(phoneHash)) return {};
  const raw = await getMetaLocal<{ phoneHash: string; viewedMap: Record<string, number> }>(
    `${STATUS_SEEN_MAP_PREFIX}${phoneHash}`,
  );
  if (!raw || raw.phoneHash !== phoneHash || !raw.viewedMap || typeof raw.viewedMap !== 'object') {
    return {};
  }
  const clean: Record<string, number> = {};
  for (const [id, ts] of Object.entries(raw.viewedMap)) {
    if (typeof ts === 'number' && Number.isFinite(ts) && nowMs - ts <= STATUS_TTL_MS * 2) {
      clean[id] = ts;
    }
  }
  return clean;
}



