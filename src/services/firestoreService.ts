import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { dispatchPushEvent } from './pushNotificationService';
import { hashPhoneNumber } from '../utils/phone';
import {
  APP_LIMITS,
  type CipherMessage,
  type DeviceSessionDoc,
  type MessageType,
  type PhoneAccountDoc,
  type ProfilePrivacySettings,
  type ThreadRecord,
  type UnlockTrigger,
} from '../types/appTypes';

export function buildConversationId(hashA: string, hashB: string): string {
  if (hashA === hashB) return `self_${hashA}`;
  const [first, second] = [hashA, hashB].sort();
  return `${first}_${second}`;
}

export function sanitizeDisplayName(raw: string): string {
  const cleaned = raw.trim().slice(0, APP_LIMITS.maxNameLength);
  return cleaned.length > 0 ? cleaned : 'مستخدم';
}

export function generateDocId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${Date.now()}_${hex}`.slice(0, 128);
}

export async function fetchPhoneAccountByHash(phoneHash: string): Promise<PhoneAccountDoc | null> {
  if (!APP_LIMITS.phoneHashRegex.test(phoneHash)) return null;
  const path = `phones/${phoneHash}`;
  try {
    const snap = await getDoc(doc(db, 'phones', phoneHash));
    return snap.exists() ? (snap.data() as PhoneAccountDoc) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribePhoneAccount(
  phoneHash: string,
  onData: (account: PhoneAccountDoc | null) => void,
): Unsubscribe {
  if (!APP_LIMITS.phoneHashRegex.test(phoneHash)) {
    onData(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'phones', phoneHash),
    (snap) => onData(snap.exists() ? (snap.data() as PhoneAccountDoc) : null),
    () => {
      // Non-blocking fallback on presence/profile listener failure
    },
  );
}

export async function lookupPhoneByE164(e164Phone: string): Promise<{
  phoneHash: string;
  account: PhoneAccountDoc | null;
}> {
  if (!APP_LIMITS.phoneE164Regex.test(e164Phone)) {
    throw new Error('صيغة رقم الهاتف غير صحيحة.');
  }
  const phoneHash = await hashPhoneNumber(e164Phone);
  const account = await fetchPhoneAccountByHash(phoneHash);
  return { phoneHash, account };
}

export async function createPhoneAccount(params: {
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
  triggerMode: UnlockTrigger;
  autoLockMinutes: number;
}): Promise<PhoneAccountDoc> {
  const cleanName = sanitizeDisplayName(params.displayName);
  const path = `phones/${params.phoneHash}`;
  const docData = {
    phoneHash: params.phoneHash,
    displayName: cleanName,
    publicKeySpki: params.publicKeySpki,
    keyFingerprint: params.keyFingerprint,
    pinHash: params.pinHash,
    pinSalt: params.pinSalt,
    pinIterations: params.pinIterations,
    wrappedPrivateKey: params.wrappedPrivateKey,
    wrapIv: params.wrapIv,
    wrapSalt: params.wrapSalt,
    triggerMode: params.triggerMode,
    autoLockMinutes: params.autoLockMinutes,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'phones', params.phoneHash), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await ensureSelfConversation({
    phoneHash: params.phoneHash,
    displayName: cleanName,
    publicKeySpki: params.publicKeySpki,
    keyFingerprint: params.keyFingerprint,
  });

  return {
    ...docData,
    createdAt: undefined,
    updatedAt: undefined,
  };
}

export async function updatePhoneProfile(
  phoneHash: string,
  updates: {
    bio?: string;
    avatarDataUrl?: string;
    privacySettings?: ProfilePrivacySettings;
  },
): Promise<void> {
  const path = `phones/${phoneHash}`;
  const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
  if (typeof updates.bio === 'string') payload.bio = updates.bio.trim().slice(0, APP_LIMITS.maxBioLength);
  if (typeof updates.avatarDataUrl === 'string') {
    if (updates.avatarDataUrl.length > APP_LIMITS.maxAvatarDataUrlLength) {
      throw new Error('حجم الصورة الشخصية يتجاوز الحد المسموح.');
    }
    payload.avatarDataUrl = updates.avatarDataUrl;
  }
  if (updates.privacySettings) {
    payload.privacySettings = {
      lastSeen: updates.privacySettings.lastSeen,
      avatar: updates.privacySettings.avatar,
      bio: updates.privacySettings.bio,
    };
  }
  try {
    await updateDoc(doc(db, 'phones', phoneHash), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePhonePresence(phoneHash: string, isOnline: boolean): Promise<void> {
  if (!APP_LIMITS.phoneHashRegex.test(phoneHash)) return;
  try {
    await updateDoc(doc(db, 'phones', phoneHash), {
      isOnline,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Best-effort presence update
  }
}

export async function upsertDeviceSession(
  phoneHash: string,
  sessionId: string,
  deviceLabel: string,
): Promise<void> {
  if (!APP_LIMITS.phoneHashRegex.test(phoneHash) || !APP_LIMITS.idRegex.test(sessionId)) return;
  const ref = doc(db, 'phones', phoneHash, 'sessions', sessionId);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        deviceLabel: deviceLabel.slice(0, 100),
        lastSeenAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: sessionId,
        deviceLabel: deviceLabel.slice(0, 100),
        revoked: false,
        createdAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking session tracking
  }
}

export function subscribeDeviceSessions(
  phoneHash: string,
  onData: (sessions: DeviceSessionDoc[]) => void,
): Unsubscribe {
  if (!APP_LIMITS.phoneHashRegex.test(phoneHash)) {
    onData([]);
    return () => {};
  }
  const q = query(collection(db, 'phones', phoneHash, 'sessions'), limit(20));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as DeviceSessionDoc);
      items.sort((a, b) => (b.lastSeenAt?.toMillis?.() ?? 0) - (a.lastSeenAt?.toMillis?.() ?? 0));
      onData(items);
    },
    () => onData([]),
  );
}

export async function revokeDeviceSession(phoneHash: string, sessionId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'phones', phoneHash, 'sessions', sessionId), {
      revoked: true,
      lastSeenAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `phones/${phoneHash}/sessions/${sessionId}`);
  }
}

export async function deleteDeviceSession(phoneHash: string, sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'phones', phoneHash, 'sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `phones/${phoneHash}/sessions/${sessionId}`);
  }
}

export async function ensureSelfConversation(me: {
  phoneHash: string;
  displayName: string;
  publicKeySpki: string;
  keyFingerprint: string;
}): Promise<ThreadRecord> {
  const convId = buildConversationId(me.phoneHash, me.phoneHash);
  const path = `conversations/${convId}`;
  try {
    const snap = await getDoc(doc(db, 'conversations', convId));
    if (snap.exists()) return snap.data() as ThreadRecord;

    const cleanName = sanitizeDisplayName(me.displayName);
    const record = {
      id: convId,
      members: [me.phoneHash],
      isSelf: true,
      aPhoneHash: me.phoneHash,
      aName: cleanName,
      aPublicKey: me.publicKeySpki,
      aFingerprint: me.keyFingerprint,
      bPhoneHash: me.phoneHash,
      bName: cleanName,
      bPublicKey: me.publicKeySpki,
      bFingerprint: me.keyFingerprint,
      lastSenderHash: me.phoneHash,
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'conversations', convId), record);
    return {
      ...record,
      lastMessageAt: undefined,
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function startOrOpenConversation(
  me: {
    phoneHash: string;
    displayName: string;
    publicKeySpki: string;
    keyFingerprint: string;
  },
  peer: {
    phoneHash: string;
    displayName: string;
    publicKeySpki: string;
    keyFingerprint: string;
  },
): Promise<ThreadRecord> {
  if (me.phoneHash === peer.phoneHash) {
    return ensureSelfConversation(me);
  }
  const convId = buildConversationId(me.phoneHash, peer.phoneHash);
  const path = `conversations/${convId}`;
  try {
    const snap = await getDoc(doc(db, 'conversations', convId));
    if (snap.exists()) return snap.data() as ThreadRecord;

    const [first, second] = [me, peer].sort((x, y) => x.phoneHash.localeCompare(y.phoneHash));
    const record = {
      id: convId,
      members: [first.phoneHash, second.phoneHash],
      isSelf: false,
      aPhoneHash: first.phoneHash,
      aName: sanitizeDisplayName(first.displayName),
      aPublicKey: first.publicKeySpki,
      aFingerprint: first.keyFingerprint,
      bPhoneHash: second.phoneHash,
      bName: sanitizeDisplayName(second.displayName),
      bPublicKey: second.publicKeySpki,
      bFingerprint: second.keyFingerprint,
      lastSenderHash: me.phoneHash,
      lastMessageAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'conversations', convId), record);
    return {
      ...record,
      lastMessageAt: undefined,
      createdAt: undefined,
      updatedAt: undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeConversations(
  myPhoneHash: string,
  onData: (items: ThreadRecord[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = 'conversations';
  const q = query(
    collection(db, path),
    where('members', 'array-contains', myPhoneHash),
    limit(40),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => d.data() as ThreadRecord);
      items.sort((a, b) => {
        const aMs = a.lastMessageAt?.toMillis?.() ?? 0;
        const bMs = b.lastMessageAt?.toMillis?.() ?? 0;
        return bMs - aMs;
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error instanceof Error ? error : new Error(String(error)));
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    },
  );
}

export function subscribeMessages(
  convId: string,
  onData: (items: CipherMessage[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `conversations/${convId}/messages`;
  const q = query(
    collection(db, 'conversations', convId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(150),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => {
        const data = d.data() as CipherMessage;
        return {
          ...data,
          msgType: data.msgType ?? 'text',
          pending: d.metadata.hasPendingWrites,
        };
      });
      items.sort((a, b) => {
        const aMs = a.createdAt?.toMillis?.() ?? (a.pending ? Number.MAX_SAFE_INTEGER : 0);
        const bMs = b.createdAt?.toMillis?.() ?? (b.pending ? Number.MAX_SAFE_INTEGER : 0);
        return aMs - bMs;
      });
      onData(items);
    },
    (error) => {
      if (onError) {
        onError(error instanceof Error ? error : new Error(String(error)));
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    },
  );
}

export async function checkMessageExists(convId: string, msgId: string): Promise<boolean> {
  if (!APP_LIMITS.idRegex.test(convId) || !APP_LIMITS.idRegex.test(msgId)) return false;
  try {
    const snap = await getDoc(doc(db, 'conversations', convId, 'messages', msgId));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function sendEncryptedMessage(params: {
  msgId?: string;
  convId: string;
  senderHash: string;
  ciphertext: string;
  iv: string;
  msgType?: MessageType;
  /** Optional metadata-only push recipients; never stored in Firestore message documents. */
  pushRecipientIds?: string[];
}): Promise<string> {
  if (params.ciphertext.length < 1 || params.ciphertext.length > APP_LIMITS.maxCiphertextLength) {
    throw new Error('حجم الرسالة المشفّرة يتجاوز الحد المسموح.');
  }
  const msgType: MessageType = params.msgType ?? 'text';
  const msgId =
    params.msgId && APP_LIMITS.idRegex.test(params.msgId) && params.msgId.length <= 128
      ? params.msgId
      : generateDocId('m');
  const path = `conversations/${params.convId}/messages/${msgId}`;
  try {
    const batch = writeBatch(db);
    const msgRef = doc(db, 'conversations', params.convId, 'messages', msgId);
    batch.set(msgRef, {
      id: msgId,
      senderHash: params.senderHash,
      ciphertext: params.ciphertext,
      iv: params.iv,
      msgType,
      createdAt: serverTimestamp(),
    });
    const convRef = doc(db, 'conversations', params.convId);
    batch.update(convRef, {
      lastSenderHash: params.senderHash,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    if (params.pushRecipientIds && params.pushRecipientIds.length > 0) {
      void dispatchPushEvent({
        eventId: `${params.convId}_${msgId}`,
        type: 'direct_message',
        targetKind: 'direct',
        targetId: params.convId,
        recipientIds: params.pushRecipientIds,
        createdAtMs: Date.now(),
      });
    }
    return msgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function editEncryptedMessage(params: {
  convId: string;
  msgId: string;
  ciphertext: string;
  iv: string;
}): Promise<void> {
  const path = `conversations/${params.convId}/messages/${params.msgId}`;
  try {
    await updateDoc(doc(db, 'conversations', params.convId, 'messages', params.msgId), {
      ciphertext: params.ciphertext,
      iv: params.iv,
      editedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMessageForEveryone(params: {
  convId: string;
  msgId: string;
  ciphertext: string;
  iv: string;
}): Promise<void> {
  const path = `conversations/${params.convId}/messages/${params.msgId}`;
  try {
    await updateDoc(doc(db, 'conversations', params.convId, 'messages', params.msgId), {
      ciphertext: params.ciphertext,
      iv: params.iv,
      deletedForEveryone: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMessageForMe(
  convId: string,
  msgId: string,
  myPhoneHash: string,
): Promise<void> {
  const path = `conversations/${convId}/messages/${msgId}`;
  try {
    await updateDoc(doc(db, 'conversations', convId, 'messages', msgId), {
      deletedFor: arrayUnion(myPhoneHash),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markAudioListened(
  convId: string,
  msgId: string,
  myPhoneHash: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'conversations', convId, 'messages', msgId), {
      listenedBy: arrayUnion(myPhoneHash),
    });
  } catch {
    // Non-blocking best-effort audio listened receipt
  }
}

export async function markConversationDeliveredRemote(
  conv: ThreadRecord,
  myPhoneHash: string,
): Promise<void> {
  if (conv.isSelf) return;
  const field =
    conv.aPhoneHash === myPhoneHash
      ? 'aLastDeliveredAt'
      : conv.bPhoneHash === myPhoneHash
        ? 'bLastDeliveredAt'
        : null;
  if (!field) return;
  try {
    await updateDoc(doc(db, 'conversations', conv.id), {
      [field]: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Best-effort delivery receipt
  }
}

export async function markConversationReadRemote(
  conv: ThreadRecord,
  myPhoneHash: string,
): Promise<void> {
  if (conv.isSelf) return;
  const field =
    conv.aPhoneHash === myPhoneHash
      ? 'aLastReadAt'
      : conv.bPhoneHash === myPhoneHash
        ? 'bLastReadAt'
        : null;
  if (!field) return;
  try {
    await updateDoc(doc(db, 'conversations', conv.id), {
      [field]: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking best-effort read receipt update
  }
}

export async function setConversationTyping(
  conv: ThreadRecord,
  myPhoneHash: string,
  isTyping: boolean,
): Promise<void> {
  if (conv.isSelf) return;
  const field =
    conv.aPhoneHash === myPhoneHash
      ? 'aTypingAt'
      : conv.bPhoneHash === myPhoneHash
        ? 'bTypingAt'
        : null;
  if (!field) return;
  try {
    await updateDoc(doc(db, 'conversations', conv.id), {
      [field]: isTyping ? serverTimestamp() : deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking typing indicator
  }
}

export async function setConversationRecording(
  conv: ThreadRecord,
  myPhoneHash: string,
  isRecording: boolean,
): Promise<void> {
  if (conv.isSelf) return;
  const field =
    conv.aPhoneHash === myPhoneHash
      ? 'aRecordingAt'
      : conv.bPhoneHash === myPhoneHash
        ? 'bRecordingAt'
        : null;
  if (!field) return;
  try {
    await updateDoc(doc(db, 'conversations', conv.id), {
      [field]: isRecording ? serverTimestamp() : deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking recording indicator
  }
}

export async function updatePinnedMessages(
  convId: string,
  pinnedMessageIds: string[],
): Promise<void> {
  const path = `conversations/${convId}`;
  try {
    await updateDoc(doc(db, 'conversations', convId), {
      pinnedMessageIds: pinnedMessageIds.slice(0, APP_LIMITS.maxPinnedMessages),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setConversationBlocked(
  convId: string,
  myPhoneHash: string,
  block: boolean,
): Promise<void> {
  const path = `conversations/${convId}`;
  try {
    await updateDoc(doc(db, 'conversations', convId), {
      blockedBy: block ? arrayUnion(myPhoneHash) : arrayRemove(myPhoneHash),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSingleMessage(convId: string, msgId: string): Promise<void> {
  const path = `conversations/${convId}/messages/${msgId}`;
  try {
    await deleteDoc(doc(db, 'conversations', convId, 'messages', msgId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function setMessageReactionEncrypted(params: {
  convId: string;
  msgId: string;
  senderHash: string;
  packedReaction: string | null;
}): Promise<void> {
  if (!APP_LIMITS.phoneHashRegex.test(params.senderHash)) {
    throw new Error('مُعرّف التفاعل غير صالح.');
  }
  const path = `conversations/${params.convId}/messages/${params.msgId}`;
  const fieldKey = `reactions.${params.senderHash}`;
  try {
    await updateDoc(doc(db, 'conversations', params.convId, 'messages', params.msgId), {
      [fieldKey]: params.packedReaction ? params.packedReaction : deleteField(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function clearConversationMessages(convId: string): Promise<void> {
  const path = `conversations/${convId}/messages`;
  try {
    const snap = await getDocs(query(collection(db, 'conversations', convId, 'messages'), limit(200)));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updatePhoneAccountSecurity(
  phoneHash: string,
  updates: {
    pinHash: string;
    pinSalt: string;
    pinIterations: number;
    wrappedPrivateKey: string;
    wrapIv: string;
    wrapSalt: string;
    triggerMode: UnlockTrigger;
    autoLockMinutes: number;
  },
): Promise<void> {
  const path = `phones/${phoneHash}`;
  try {
    await updateDoc(doc(db, 'phones', phoneHash), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updatePhoneAccountPrefs(
  phoneHash: string,
  triggerMode: UnlockTrigger,
  autoLockMinutes: number,
): Promise<void> {
  const path = `phones/${phoneHash}`;
  try {
    await updateDoc(doc(db, 'phones', phoneHash), {
      triggerMode,
      autoLockMinutes,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateDisplayNameEverywhere(params: {
  phoneHash: string;
  displayName: string;
  conversations: ThreadRecord[];
}): Promise<string> {
  const cleanName = sanitizeDisplayName(params.displayName);
  const phonePath = `phones/${params.phoneHash}`;
  try {
    await updateDoc(doc(db, 'phones', params.phoneHash), {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, phonePath);
  }

  for (const conv of params.conversations) {
    const convRef = doc(db, 'conversations', conv.id);
    try {
      if (conv.isSelf) {
        await updateDoc(convRef, {
          aName: cleanName,
          bName: cleanName,
          updatedAt: serverTimestamp(),
        });
      } else if (conv.aPhoneHash === params.phoneHash) {
        await updateDoc(convRef, {
          aName: cleanName,
          updatedAt: serverTimestamp(),
        });
      } else if (conv.bPhoneHash === params.phoneHash) {
        await updateDoc(convRef, {
          bName: cleanName,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-blocking best-effort display name sync
    }
  }

  return cleanName;
}
