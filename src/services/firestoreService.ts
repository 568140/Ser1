import {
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
import { hashPhoneNumber } from '../utils/phone';
import {
  APP_LIMITS,
  type CipherMessage,
  type MessageChunkDoc,
  type MessageType,
  type PhoneAccountDoc,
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

export function sanitizeAboutText(raw: string): string {
  return raw.trim().slice(0, APP_LIMITS.maxAboutLength);
}

export async function createPhoneAccount(params: {
  phoneHash: string;
  displayName: string;
  about?: string;
  avatarDataUrl?: string;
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
  const cleanAbout = params.about ? sanitizeAboutText(params.about) : 'متاح على المراسلة المشفّرة';
  const path = `phones/${params.phoneHash}`;
  const docData: Record<string, unknown> = {
    phoneHash: params.phoneHash,
    displayName: cleanName,
    about: cleanAbout,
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
    lastSeenAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.avatarDataUrl && params.avatarDataUrl.length <= APP_LIMITS.maxAvatarDataUrlLength) {
    docData.avatarDataUrl = params.avatarDataUrl;
  }

  try {
    await setDoc(doc(db, 'phones', params.phoneHash), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  await ensureSelfConversation({
    phoneHash: params.phoneHash,
    displayName: cleanName,
    about: cleanAbout,
    avatarDataUrl: params.avatarDataUrl,
    publicKeySpki: params.publicKeySpki,
    keyFingerprint: params.keyFingerprint,
  });

  return {
    phoneHash: params.phoneHash,
    displayName: cleanName,
    about: cleanAbout,
    avatarDataUrl: params.avatarDataUrl,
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
    createdAt: undefined,
    updatedAt: undefined,
  };
}

export async function ensureSelfConversation(me: {
  phoneHash: string;
  displayName: string;
  about?: string;
  avatarDataUrl?: string;
  publicKeySpki: string;
  keyFingerprint: string;
}): Promise<ThreadRecord> {
  const convId = buildConversationId(me.phoneHash, me.phoneHash);
  const path = `conversations/${convId}`;
  try {
    const snap = await getDoc(doc(db, 'conversations', convId));
    if (snap.exists()) return snap.data() as ThreadRecord;

    const cleanName = sanitizeDisplayName(me.displayName);
    const record: Record<string, unknown> = {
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
    if (me.avatarDataUrl) {
      record.aAvatar = me.avatarDataUrl;
      record.bAvatar = me.avatarDataUrl;
    }
    if (me.about) {
      record.aAbout = sanitizeAboutText(me.about);
      record.bAbout = sanitizeAboutText(me.about);
    }
    await setDoc(doc(db, 'conversations', convId), record);
    return {
      ...(record as unknown as ThreadRecord),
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
    about?: string;
    avatarDataUrl?: string;
    publicKeySpki: string;
    keyFingerprint: string;
  },
  peer: {
    phoneHash: string;
    displayName: string;
    about?: string;
    avatarDataUrl?: string;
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
    const record: Record<string, unknown> = {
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
    if (first.avatarDataUrl) record.aAvatar = first.avatarDataUrl;
    if (first.about) record.aAbout = sanitizeAboutText(first.about);
    if (second.avatarDataUrl) record.bAvatar = second.avatarDataUrl;
    if (second.about) record.bAbout = sanitizeAboutText(second.about);
    await setDoc(doc(db, 'conversations', convId), record);
    return {
      ...(record as unknown as ThreadRecord),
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
  // Query newest 100 messages descending, then reverse so conversations >100 msgs never stall
  const q = query(
    collection(db, 'conversations', convId, 'messages'),
    orderBy('createdAt', 'desc'),
    limit(100),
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

export async function sendEncryptedMessage(params: {
  convId: string;
  senderHash: string;
  ciphertext: string;
  iv: string;
  msgType?: MessageType;
  lastPreviewCipher?: string;
  lastPreviewIv?: string;
}): Promise<void> {
  if (params.ciphertext.length < 1 || params.ciphertext.length > APP_LIMITS.maxCiphertextLength) {
    throw new Error('حجم الرسالة المشفّرة يتجاوز الحد المسموح.');
  }
  const msgType: MessageType = params.msgType ?? 'text';
  const msgId = generateDocId('m');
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
    const convUpdate: Record<string, unknown> = {
      lastSenderHash: params.senderHash,
      lastMessageAt: serverTimestamp(),
      lastMsgType: msgType,
      updatedAt: serverTimestamp(),
    };
    if (params.lastPreviewCipher && params.lastPreviewCipher.length <= 1024 && params.lastPreviewIv) {
      convUpdate.lastPreviewCipher = params.lastPreviewCipher;
      convUpdate.lastPreviewIv = params.lastPreviewIv;
    }
    batch.update(convRef, convUpdate);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function sendChunkedFileMessage(params: {
  convId: string;
  senderHash: string;
  metaCiphertext: string;
  metaIv: string;
  chunks: Array<{ ciphertext: string; iv: string }>;
  lastPreviewCipher?: string;
  lastPreviewIv?: string;
  onProgress?: (done: number, total: number) => void;
}): Promise<string> {
  if (params.metaCiphertext.length < 1 || params.metaCiphertext.length > APP_LIMITS.maxCiphertextLength) {
    throw new Error('حجم بيانات الملف يتجاوز الحد المسموح.');
  }
  if (params.chunks.length < 1 || params.chunks.length > APP_LIMITS.maxFileChunks) {
    throw new Error('عدد أجزاء الملف يتجاوز الحد المسموح.');
  }
  const msgId = generateDocId('m');
  const uploadedRefs: ReturnType<typeof doc>[] = [];
  const total = params.chunks.length;

  try {
    for (let i = 0; i < total; i += 1) {
      const chunk = params.chunks[i];
      if (chunk.ciphertext.length < 1 || chunk.ciphertext.length > APP_LIMITS.maxCiphertextLength) {
        throw new Error('أحد أجزاء الملف المشفّر يتجاوز الحد المسموح.');
      }
      const chunkId = `k_${String(i).padStart(3, '0')}`;
      const chunkRef = doc(db, 'conversations', params.convId, 'messages', msgId, 'chunks', chunkId);
      await setDoc(chunkRef, {
        id: chunkId,
        index: i,
        senderHash: params.senderHash,
        ciphertext: chunk.ciphertext,
        iv: chunk.iv,
        createdAt: serverTimestamp(),
      });
      uploadedRefs.push(chunkRef);
      params.onProgress?.(i + 1, total);
    }

    const batch = writeBatch(db);
    const msgRef = doc(db, 'conversations', params.convId, 'messages', msgId);
    batch.set(msgRef, {
      id: msgId,
      senderHash: params.senderHash,
      ciphertext: params.metaCiphertext,
      iv: params.metaIv,
      msgType: 'file' as MessageType,
      createdAt: serverTimestamp(),
    });
    const convRef = doc(db, 'conversations', params.convId);
    const convUpdate: Record<string, unknown> = {
      lastSenderHash: params.senderHash,
      lastMessageAt: serverTimestamp(),
      lastMsgType: 'file' as MessageType,
      updatedAt: serverTimestamp(),
    };
    if (params.lastPreviewCipher && params.lastPreviewCipher.length <= 1024 && params.lastPreviewIv) {
      convUpdate.lastPreviewCipher = params.lastPreviewCipher;
      convUpdate.lastPreviewIv = params.lastPreviewIv;
    }
    batch.update(convRef, convUpdate);
    await batch.commit();
    return msgId;
  } catch (error) {
    // Best-effort cleanup so failed uploads leave no orphaned chunk documents
    if (uploadedRefs.length > 0) {
      try {
        const cleanupBatch = writeBatch(db);
        uploadedRefs.forEach((r) => cleanupBatch.delete(r));
        await cleanupBatch.commit();
      } catch {
        // Ignore cleanup failure
      }
    }
    handleFirestoreError(error, OperationType.WRITE, `conversations/${params.convId}/messages/${msgId}`);
  }
}

export async function fetchFileChunks(convId: string, msgId: string): Promise<MessageChunkDoc[]> {
  const path = `conversations/${convId}/messages/${msgId}/chunks`;
  try {
    const q = query(
      collection(db, 'conversations', convId, 'messages', msgId, 'chunks'),
      orderBy('index', 'asc'),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as MessageChunkDoc).sort((a, b) => a.index - b.index);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

async function deleteMessageChunksBestEffort(convId: string, msgId: string): Promise<void> {
  try {
    const snap = await getDocs(
      query(collection(db, 'conversations', convId, 'messages', msgId, 'chunks'), limit(20)),
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch {
    // Non-blocking cleanup
  }
}

export async function editEncryptedMessage(params: {
  convId: string;
  msgId: string;
  ciphertext: string;
  iv: string;
}): Promise<void> {
  if (params.ciphertext.length < 1 || params.ciphertext.length > APP_LIMITS.maxCiphertextLength) {
    throw new Error('حجم الرسالة المعدّلة يتجاوز الحد المسموح.');
  }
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

export async function updateTypingStatus(conv: ThreadRecord, myPhoneHash: string): Promise<void> {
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
      [field]: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking typing heartbeat
  }
}

export async function updatePresenceLastSeen(phoneHash: string): Promise<void> {
  if (!APP_LIMITS.phoneHashRegex.test(phoneHash)) return;
  try {
    await updateDoc(doc(db, 'phones', phoneHash), {
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking presence update
  }
}

export async function deleteSingleMessage(
  convId: string,
  msgId: string,
  hasChunks = false,
): Promise<void> {
  const path = `conversations/${convId}/messages/${msgId}`;
  try {
    if (hasChunks) {
      await deleteMessageChunksBestEffort(convId, msgId);
    }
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
    const fileDocs = snap.docs.filter((d) => (d.data() as CipherMessage).msgType === 'file');
    for (const fd of fileDocs) {
      await deleteMessageChunksBestEffort(convId, fd.id);
    }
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

export async function updateProfileEverywhere(params: {
  phoneHash: string;
  displayName?: string;
  about?: string;
  avatarDataUrl?: string | null; // null removes avatar, undefined keeps unchanged
  conversations: ThreadRecord[];
}): Promise<{ displayName?: string; about?: string; avatarDataUrl?: string }> {
  const phonePath = `phones/${params.phoneHash}`;
  const phonePatch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  const convPatchA: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const convPatchB: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const convPatchSelf: Record<string, unknown> = { updatedAt: serverTimestamp() };
  const result: { displayName?: string; about?: string; avatarDataUrl?: string } = {};

  if (params.displayName !== undefined) {
    const cleanName = sanitizeDisplayName(params.displayName);
    phonePatch.displayName = cleanName;
    convPatchA.aName = cleanName;
    convPatchB.bName = cleanName;
    convPatchSelf.aName = cleanName;
    convPatchSelf.bName = cleanName;
    result.displayName = cleanName;
  }
  if (params.about !== undefined) {
    const cleanAbout = sanitizeAboutText(params.about);
    phonePatch.about = cleanAbout;
    convPatchA.aAbout = cleanAbout;
    convPatchB.bAbout = cleanAbout;
    convPatchSelf.aAbout = cleanAbout;
    convPatchSelf.bAbout = cleanAbout;
    result.about = cleanAbout;
  }
  if (params.avatarDataUrl !== undefined) {
    const cleanAvatar =
      params.avatarDataUrl === null
        ? ''
        : params.avatarDataUrl.slice(0, APP_LIMITS.maxAvatarDataUrlLength);
    phonePatch.avatarDataUrl = cleanAvatar;
    convPatchA.aAvatar = cleanAvatar;
    convPatchB.bAvatar = cleanAvatar;
    convPatchSelf.aAvatar = cleanAvatar;
    convPatchSelf.bAvatar = cleanAvatar;
    result.avatarDataUrl = cleanAvatar;
  }

  try {
    await updateDoc(doc(db, 'phones', params.phoneHash), phonePatch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, phonePath);
  }

  for (const conv of params.conversations) {
    const convRef = doc(db, 'conversations', conv.id);
    try {
      if (conv.isSelf) {
        await updateDoc(convRef, convPatchSelf);
      } else if (conv.aPhoneHash === params.phoneHash) {
        await updateDoc(convRef, convPatchA);
      } else if (conv.bPhoneHash === params.phoneHash) {
        await updateDoc(convRef, convPatchB);
      }
    } catch {
      // Non-blocking best-effort profile sync
    }
  }

  return result;
}

export async function updateDisplayNameEverywhere(params: {
  phoneHash: string;
  displayName: string;
  conversations: ThreadRecord[];
}): Promise<string> {
  const res = await updateProfileEverywhere(params);
  return res.displayName ?? sanitizeDisplayName(params.displayName);
}
