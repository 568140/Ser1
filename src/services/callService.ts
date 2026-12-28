import {
  collection,
  doc,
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
import { generateDocId } from './firestoreService';
import type { CallSignalDoc, CallStatus, CallType, IceCandidateDoc } from '../types/appTypes';

export async function createCallSignal(params: {
  callId?: string;
  convId: string;
  callerHash: string;
  calleeHash: string;
  callType: CallType;
  offerCiphertext: string;
  offerIv: string;
}): Promise<CallSignalDoc> {
  const callId = params.callId ?? generateDocId('c');
  const path = `conversations/${params.convId}/calls/${callId}`;
  const docData = {
    id: callId,
    convId: params.convId,
    callerHash: params.callerHash,
    calleeHash: params.calleeHash,
    callType: params.callType,
    status: 'ringing' as const,
    offerCiphertext: params.offerCiphertext,
    offerIv: params.offerIv,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'conversations', params.convId, 'calls', callId), docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    ...docData,
    createdAt: undefined,
    updatedAt: undefined,
  };
}

export async function closeStaleRingingCalls(
  convId: string,
  callerHash: string,
): Promise<void> {
  try {
    const q = query(
      collection(db, 'conversations', convId, 'calls'),
      where('status', '==', 'ringing'),
      limit(10),
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    let count = 0;
    snap.docs.forEach((d) => {
      const data = d.data() as CallSignalDoc;
      if (data.callerHash === callerHash) {
        batch.update(d.ref, {
          status: 'ended',
          endedByHash: callerHash,
          updatedAt: serverTimestamp(),
        });
        count += 1;
      }
    });
    if (count > 0) await batch.commit();
  } catch {
    // Non-blocking best-effort cleanup of old ringing calls
  }
}

export async function answerCallSignal(params: {
  convId: string;
  callId: string;
  answerCiphertext: string;
  answerIv: string;
}): Promise<void> {
  const path = `conversations/${params.convId}/calls/${params.callId}`;
  try {
    await updateDoc(doc(db, 'conversations', params.convId, 'calls', params.callId), {
      status: 'accepted',
      answerCiphertext: params.answerCiphertext,
      answerIv: params.answerIv,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCallStatus(params: {
  convId: string;
  callId: string;
  status: CallStatus;
  endedByHash?: string;
  durationSec?: number;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    status: params.status,
    updatedAt: serverTimestamp(),
  };
  if (params.endedByHash) payload.endedByHash = params.endedByHash;
  if (typeof params.durationSec === 'number' && params.durationSec >= 0) {
    payload.durationSec = Math.min(86400, Math.floor(params.durationSec));
  }
  try {
    await updateDoc(doc(db, 'conversations', params.convId, 'calls', params.callId), payload);
  } catch {
    // Ignore benign race if peer already transitioned the call state
  }
}

export async function addIceCandidateSignal(params: {
  convId: string;
  callId: string;
  senderHash: string;
  role: 'caller' | 'callee';
  ciphertext: string;
  iv: string;
}): Promise<void> {
  const candId = generateDocId('i');
  try {
    await setDoc(
      doc(db, 'conversations', params.convId, 'calls', params.callId, 'candidates', candId),
      {
        id: candId,
        senderHash: params.senderHash,
        role: params.role,
        ciphertext: params.ciphertext,
        iv: params.iv,
        createdAt: serverTimestamp(),
      },
    );
  } catch (err) {
    console.warn('ICE candidate upload warning:', err);
  }
}

export async function cleanupCallCandidates(convId: string, callId: string): Promise<void> {
  try {
    const snap = await getDocs(
      query(collection(db, 'conversations', convId, 'calls', callId, 'candidates'), limit(150)),
    );
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch {
    // Non-blocking privacy cleanup of ephemeral ICE candidates
  }
}

export function subscribeCallDoc(
  convId: string,
  callId: string,
  onData: (call: CallSignalDoc | null) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'conversations', convId, 'calls', callId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as CallSignalDoc) : null);
    },
    (error) => {
      console.error('Call doc listener error:', error);
      onError?.(error instanceof Error ? error : new Error(String(error)));
    },
  );
}

export function subscribeCallCandidates(
  convId: string,
  callId: string,
  remoteRole: 'caller' | 'callee',
  onCandidate: (cand: IceCandidateDoc) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'conversations', convId, 'calls', callId, 'candidates'),
    where('role', '==', remoteRole),
    limit(150),
  );
  const seen = new Set<string>();
  return onSnapshot(
    q,
    (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const data = change.doc.data() as IceCandidateDoc;
          if (!seen.has(data.id)) {
            seen.add(data.id);
            onCandidate(data);
          }
        }
      });
    },
    (error) => {
      console.error('ICE candidate listener error:', error);
      onError?.(error instanceof Error ? error : new Error(String(error)));
    },
  );
}

export function subscribeIncomingCallsForConv(
  convId: string,
  myPhoneHash: string,
  onIncoming: (calls: CallSignalDoc[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'conversations', convId, 'calls'),
    where('status', '==', 'ringing'),
    limit(5),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const nowMs = Date.now();
      const incoming = snapshot.docs
        .map((d) => d.data() as CallSignalDoc)
        .filter((call) => {
          if (call.calleeHash !== myPhoneHash) return false;
          const createdMs = call.createdAt?.toMillis?.();
          if (!createdMs) return true;
          return Math.abs(nowMs - createdMs) < 10 * 60 * 1000;
        });
      onIncoming(incoming);
    },
    (error) => {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === 'permission-denied') {
        console.warn('Incoming call listener skipped for unavailable conversation:', convId);
        return;
      }
      console.error('Incoming call listener error:', error);
      onError?.(error instanceof Error ? error : new Error(String(error)));
    },
  );
}

export async function fetchCallHistoryForConv(convId: string): Promise<CallSignalDoc[]> {
  try {
    const q = query(
      collection(db, 'conversations', convId, 'calls'),
      orderBy('createdAt', 'desc'),
      limit(20),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CallSignalDoc);
  } catch {
    return [];
  }
}
