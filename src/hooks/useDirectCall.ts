import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Unsubscribe } from 'firebase/firestore';
import {
  computeSafetyNumber,
  decryptMessageText,
  deriveConversationKey,
  encryptMessageText,
} from '../crypto/e2ee';
import { generateDocId } from '../services/firestoreService';
import {
  addIceCandidateSignal,
  answerCallSignal,
  cleanupCallCandidates,
  closeStaleRingingCalls,
  createCallSignal,
  subscribeCallCandidates,
  subscribeCallDoc,
  subscribeIncomingCallsForConv,
  updateCallStatus,
} from '../services/callService';
import { formatPhoneDisplay } from '../utils/phone';
import { callTonePlayer } from '../utils/ringtone';
import { showPrivateNotification } from '../utils/notifications';
import type { CallSignalDoc, CallType, LocalIdentity, ThreadRecord } from '../types/appTypes';
import type { ActiveCallPhase } from '../components/CallOverlay';
import {
  checkNativeMediaPermissions,
  isCapacitorAndroid,
  requestNativeCameraPermission,
  requestNativeMicrophonePermission,
} from '../services/nativeAndroidBridge';

function buildIceServers(): RTCIceServer[] {
  // Direct device-to-device P2P on the same LAN/Wi-Fi uses local host candidates
  // with zero external STUN/TURN services required.
  const servers: RTCIceServer[] = [];

  // Optional custom relay only if explicitly provided via environment variables.
  const turnUrl = (import.meta.env.VITE_TURN_URL as string | undefined)?.trim();
  const turnUser = (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim();
  const turnCred = (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim();
  if (turnUrl && turnUser && turnCred) {
    servers.push({
      urls: turnUrl.includes(',')
        ? turnUrl.split(',').map((u) => u.trim()).filter(Boolean)
        : turnUrl,
      username: turnUser,
      credential: turnCred,
    });
  }
  return servers;
}

interface EncryptedSdpEnvelope {
  v: 1;
  kind: 'offer' | 'answer';
  convId: string;
  callId: string;
  callerHash: string;
  calleeHash: string;
  callType: CallType;
  type: RTCSdpType;
  sdp: string;
  ts: number;
}

interface EncryptedIceEnvelope {
  v: 1;
  kind: 'ice';
  convId: string;
  callId: string;
  senderHash: string;
  role: 'caller' | 'callee';
  candidate: RTCIceCandidateInit;
}

interface ActiveCallSession {
  convId: string;
  callId: string;
  peerHash: string;
  peerName: string;
  peerPhoneDisplay: string | null;
  peerPublicKey: string;
  callType: CallType;
  role: 'caller' | 'callee';
  callKey: CryptoKey;
  rawOffer?: CallSignalDoc;
}

interface UseDirectCallOptions {
  identity: LocalIdentity | null;
  myPublicKeySpki: string | null;
  myPrivateKey: CryptoKey | null;
  conversations: ThreadRecord[];
  incomingCallsEnabled?: boolean;
  phoneMap: Record<string, string>;
  mutedConvIds?: string[];
  notificationsEnabled?: boolean;
  hideNotificationPreview?: boolean;
  onCallActiveChange?: (active: boolean) => void;
  onCallCompleted?: () => void;
}

function getPeerFromConv(
  conv: ThreadRecord,
  myHash: string,
  phoneMap: Record<string, string>,
) {
  const isMeA = conv.aPhoneHash === myHash;
  const peerHash = isMeA ? conv.bPhoneHash : conv.aPhoneHash;
  const cachedPhone = phoneMap[peerHash];
  return {
    peerHash,
    peerName: isMeA ? conv.bName : conv.aName,
    peerPublicKey: isMeA ? conv.bPublicKey : conv.aPublicKey,
    peerPhoneDisplay: cachedPhone ? formatPhoneDisplay(cachedPhone) : null,
  };
}

function mapMediaError(err: unknown, type: CallType): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return type === 'video'
        ? 'تم رفض إذن الميكروفون أو الكاميرا. اسمح بهما من إعدادات المتصفح أو افتح التطبيق في تبويب مستقل.'
        : 'تم رفض إذن الميكروفون. اسمح به من إعدادات المتصفح.';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return type === 'video'
        ? 'لم يتم العثور على كاميرا أو ميكروفون متصل بهذا الجهاز.'
        : 'لم يتم العثور على ميكروفون متصل بهذا الجهاز.';
    }
    if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      return 'الميكروفون أو الكاميرا قيد الاستخدام من تطبيق آخر.';
    }
  }
  return err instanceof Error ? err.message : 'تعذر بدء الاتصال المباشر.';
}

async function ensureNativeCallPermissions(type: CallType): Promise<void> {
  if (!isCapacitorAndroid()) return;
  const current = await checkNativeMediaPermissions();
  if (current.microphone === 'permanently_denied') {
    throw new Error(
      'تم رفض إذن الميكروفون بشكل دائم. افتح إعدادات التطبيق في Android لتفعيله وإجراء المكالمات.',
    );
  }
  if (current.microphone !== 'granted') {
    const micResult = await requestNativeMicrophonePermission();
    if (micResult !== 'granted') {
      throw new Error(
        micResult === 'permanently_denied'
          ? 'تم رفض إذن الميكروفون بشكل دائم. يمكنك تفعيله من إعدادات التطبيق.'
          : 'لم يتم منح إذن الميكروفون لإجراء المكالمة.',
      );
    }
  }
  if (type === 'video') {
    if (current.camera === 'permanently_denied') {
      throw new Error(
        'تم رفض إذن الكاميرا بشكل دائم. افتح إعدادات التطبيق في Android لتفعيله لإجراء مكالمة فيديو.',
      );
    }
    if (current.camera !== 'granted') {
      const camResult = await requestNativeCameraPermission();
      if (camResult !== 'granted') {
        throw new Error(
          camResult === 'permanently_denied'
            ? 'تم رفض إذن الكاميرا بشكل دائم. يمكنك تفعيله من إعدادات التطبيق.'
            : 'لم يتم منح إذن الكاميرا لإجراء مكالمة فيديو.',
        );
      }
    }
  }
}

async function acquireCallStream(
  type: CallType,
  facingMode: 'user' | 'environment',
): Promise<MediaStream> {
  await ensureNativeCallPermissions(type);
  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video:
        type === 'video'
          ? { facingMode, width: { ideal: 640 }, height: { ideal: 480 } }
          : false,
    });
  } catch (err) {
    // Fallback for cameras rejecting ideal/facingMode constraints
    if (
      type === 'video' &&
      err instanceof DOMException &&
      (err.name === 'OverconstrainedError' || err.name === 'TypeError')
    ) {
      return navigator.mediaDevices.getUserMedia({ audio: true, video: true });
    }
    throw err;
  }
}

export function useDirectCall({
  identity,
  myPublicKeySpki,
  myPrivateKey,
  conversations,
  incomingCallsEnabled = true,
  phoneMap,
  mutedConvIds = [],
  notificationsEnabled = false,
  hideNotificationPreview = true,
  onCallActiveChange,
  onCallCompleted,
}: UseDirectCallOptions) {
  const [phase, setPhase] = useState<ActiveCallPhase>('idle');
  const [callType, setCallType] = useState<CallType>('audio');
  const [peerName, setPeerName] = useState<string>('');
  const [peerPhoneDisplay, setPeerPhoneDisplay] = useState<string | null>(null);
  const [safetyNumber, setSafetyNumber] = useState<string>('');
  const [durationSec, setDurationSec] = useState<number>(0);
  const [muted, setMuted] = useState<boolean>(false);
  const [cameraOff, setCameraOff] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [canRetryIce, setCanRetryIce] = useState<boolean>(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [canSwitchCamera, setCanSwitchCamera] = useState<boolean>(false);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const sessionRef = useRef<ActiveCallSession | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const callUnsubRef = useRef<Unsubscribe | null>(null);
  const candUnsubRef = useRef<Unsubscribe | null>(null);
  const remoteIceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const localIceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const callDocCreatedRef = useRef<boolean>(false);
  const ringTimeoutRef = useRef<number | null>(null);
  const durationTimerRef = useRef<number | null>(null);
  const endCloseTimerRef = useRef<number | null>(null);
  const answeredSetRemoteRef = useRef<boolean>(false);
  const ignoredCallIdsRef = useRef<Set<string>>(new Set());
  const phaseRef = useRef<ActiveCallPhase>('idle');
  const conversationsRef = useRef<ThreadRecord[]>(conversations);
  const phoneMapRef = useRef<Record<string, string>>(phoneMap);
  const mutedConvIdsRef = useRef<string[]>(mutedConvIds);
  const notificationsEnabledRef = useRef<boolean>(notificationsEnabled);
  const hidePreviewRef = useRef<boolean>(hideNotificationPreview);
  const durationSecRef = useRef<number>(0);
  const onCallCompletedRef = useRef(onCallCompleted);

  phaseRef.current = phase;
  conversationsRef.current = conversations;
  phoneMapRef.current = phoneMap;
  mutedConvIdsRef.current = mutedConvIds;
  notificationsEnabledRef.current = notificationsEnabled;
  hidePreviewRef.current = hideNotificationPreview;
  durationSecRef.current = durationSec;
  onCallCompletedRef.current = onCallCompleted;

  useEffect(() => {
    onCallActiveChange?.(phase !== 'idle');
  }, [onCallActiveChange, phase]);

  // Stable subscription signature so chat messages / read receipts don't tear down incoming call listeners!
  const convWatchSignature = useMemo(
    () =>
      conversations
        .filter((c) => !c.isSelf)
        .map((c) => `${c.id}:${c.aPublicKey.slice(0, 12)}:${c.bPublicKey.slice(0, 12)}`)
        .sort()
        .join('|'),
    [conversations],
  );

  const cleanupResources = useCallback(() => {
    callTonePlayer.stop();
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (durationTimerRef.current !== null) {
      window.clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (callUnsubRef.current) {
      callUnsubRef.current();
      callUnsubRef.current = null;
    }
    if (candUnsubRef.current) {
      candUnsubRef.current();
      candUnsubRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    remoteStreamRef.current = null;
    remoteIceQueueRef.current = [];
    localIceQueueRef.current = [];
    callDocCreatedRef.current = false;
    answeredSetRemoteRef.current = false;
    setLocalStream(null);
    setRemoteStream(null);
    setCanRetryIce(false);
  }, []);

  const finishCallUi = useCallback(
    (note: string | null = null, keepOpenLonger = false) => {
      const oldSession = sessionRef.current;
      cleanupResources();
      sessionRef.current = null;
      setStatusNote(note);
      setPhase('ended');

      if (oldSession) {
        // Delete ephemeral ICE candidate IP/port docs after ending call
        void cleanupCallCandidates(oldSession.convId, oldSession.callId);
        onCallCompletedRef.current?.();
      }

      if (endCloseTimerRef.current !== null) window.clearTimeout(endCloseTimerRef.current);
      endCloseTimerRef.current = window.setTimeout(
        () => {
          setPhase('idle');
          setDurationSec(0);
          setMuted(false);
          setCameraOff(false);
          setError(null);
          setStatusNote(null);
          setSafetyNumber('');
        },
        keepOpenLonger ? 3200 : note ? 1900 : 900,
      );
    },
    [cleanupResources],
  );

  // Detect whether device has multiple video inputs for camera flip
  useEffect(() => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        setCanSwitchCamera(devices.filter((d) => d.kind === 'videoinput').length > 1);
      })
      .catch(() => {});
  }, []);

  const markConnected = useCallback(() => {
    callTonePlayer.stop();
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    setPhase('connected');
    setStatusNote(null);
    setError(null);
    setCanRetryIce(false);
    if (durationTimerRef.current === null) {
      durationTimerRef.current = window.setInterval(() => {
        setDurationSec((s) => s + 1);
      }, 1000);
    }
  }, []);

  const flushRemoteIce = useCallback(async (pc: RTCPeerConnection) => {
    const queue = remoteIceQueueRef.current;
    remoteIceQueueRef.current = [];
    for (const candidate of queue) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const sendEncryptedIceCandidate = useCallback(
    async (session: ActiveCallSession, senderHash: string, candidateInit: RTCIceCandidateInit) => {
      const envelope: EncryptedIceEnvelope = {
        v: 1,
        kind: 'ice',
        convId: session.convId,
        callId: session.callId,
        senderHash,
        role: session.role,
        candidate: candidateInit,
      };
      const { ciphertext, iv } = await encryptMessageText(
        session.callKey,
        JSON.stringify(envelope),
      );
      await addIceCandidateSignal({
        convId: session.convId,
        callId: session.callId,
        senderHash,
        role: session.role,
        ciphertext,
        iv,
      });
    },
    [],
  );

  const flushLocalIceQueue = useCallback(
    (session: ActiveCallSession, senderHash: string) => {
      const queued = localIceQueueRef.current;
      localIceQueueRef.current = [];
      queued.forEach((cand) => {
        void sendEncryptedIceCandidate(session, senderHash, cand).catch(() => {});
      });
    },
    [sendEncryptedIceCandidate],
  );

  const createConfiguredPeerConnection = useCallback(
    (session: ActiveCallSession, stream: MediaStream, myHash: string): RTCPeerConnection => {
      const pc = new RTCPeerConnection({
        iceServers: buildIceServers(),
        iceTransportPolicy: 'all',
        iceCandidatePoolSize: 6,
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
      });
      pcRef.current = pc;

      const remote = new MediaStream();
      remoteStreamRef.current = remote;
      setRemoteStream(remote);

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.ontrack = (event) => {
        const target = remoteStreamRef.current ?? remote;
        let added = false;
        if (event.streams && event.streams.length > 0) {
          event.streams[0].getTracks().forEach((track) => {
            if (!target.getTrackById(track.id)) {
              target.addTrack(track);
              added = true;
            }
          });
        } else if (event.track && !target.getTrackById(event.track.id)) {
          target.addTrack(event.track);
          added = true;
        }
        if (added) {
          setRemoteStream(new MediaStream(target.getTracks()));
        }
      };

      // Attach ICE candidate handler BEFORE setLocalDescription so ZERO candidates are ever dropped!
      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const init = event.candidate.toJSON();
        if (!callDocCreatedRef.current) {
          localIceQueueRef.current.push(init);
          return;
        }
        void sendEncryptedIceCandidate(session, myHash, init).catch(() => {});
      };

      const handleStateChange = () => {
        const connState = pc.connectionState;
        const iceState = pc.iceConnectionState;
        if (
          connState === 'connected' ||
          iceState === 'connected' ||
          iceState === 'completed'
        ) {
          markConnected();
        } else if (connState === 'failed' || iceState === 'failed') {
          setCanRetryIce(true);
          setError(
            'تعذر إنشاء اتصال مباشر بين الجهازين. تأكد من أن الجهازين متصلان بنفس شبكة Wi-Fi أو الشبكة المحلية ثم اضغط «إعادة المحاولة».',
          );
        } else if (connState === 'disconnected' || iceState === 'disconnected') {
          setStatusNote('انقطع الاتصال مؤقتاً، جارٍ إعادة الربط...');
        }
      };

      pc.onconnectionstatechange = handleStateChange;
      pc.oniceconnectionstatechange = handleStateChange;

      return pc;
    },
    [markConnected, sendEncryptedIceCandidate],
  );

  const attachRemoteCandidateListener = useCallback(
    (session: ActiveCallSession, pc: RTCPeerConnection) => {
      if (candUnsubRef.current) {
        candUnsubRef.current();
        candUnsubRef.current = null;
      }
      const remoteRole = session.role === 'caller' ? 'callee' : 'caller';
      candUnsubRef.current = subscribeCallCandidates(
        session.convId,
        session.callId,
        remoteRole,
        (cand) => {
          void decryptMessageText(session.callKey, cand.ciphertext, cand.iv)
            .then(async (plain) => {
              const envelope = JSON.parse(plain) as Partial<EncryptedIceEnvelope>;
              // Strictly verify cryptographic binding of every ICE candidate
              if (
                envelope.kind !== 'ice' ||
                envelope.convId !== session.convId ||
                envelope.callId !== session.callId ||
                envelope.role !== remoteRole ||
                envelope.senderHash !== session.peerHash ||
                !envelope.candidate
              ) {
                return;
              }
              if (pc.remoteDescription && pc.remoteDescription.type) {
                await pc.addIceCandidate(new RTCIceCandidate(envelope.candidate));
              } else {
                remoteIceQueueRef.current.push(envelope.candidate);
              }
            })
            .catch(() => {
              // Ignore invalid/mismatched ICE payload
            });
        },
        () => {
          setStatusNote('مشكلة مؤقتة في استقبال إشارات الشبكة...');
        },
      );
    },
    [],
  );

  // Listen for incoming calls across ALL non-self conversations (stable dependency!)
  useEffect(() => {
    if (!identity || !myPrivateKey || !convWatchSignature || !incomingCallsEnabled) return;
    const activeConvs = conversationsRef.current.filter((c) => !c.isSelf);
    const unsubs: Unsubscribe[] = [];

    for (const conv of activeConvs) {
      const unsub = subscribeIncomingCallsForConv(conv.id, identity.phoneHash, (calls) => {
        const fresh = calls.find((c) => !ignoredCallIdsRef.current.has(c.id));
        if (!fresh) return;
        if (fresh.convId && conv.blockedBy && conv.blockedBy.length > 0) return;
        if (phaseRef.current !== 'idle') return;

        const peer = getPeerFromConv(conv, identity.phoneHash, phoneMapRef.current);
        void Promise.all([
          deriveConversationKey(myPrivateKey, peer.peerPublicKey, `${conv.id}:call:${fresh.id}`),
          myPublicKeySpki
            ? computeSafetyNumber(myPublicKeySpki, peer.peerPublicKey)
            : Promise.resolve(''),
        ])
          .then(([callKey, sn]) => {
            if (phaseRef.current !== 'idle') return;
            const session: ActiveCallSession = {
              convId: conv.id,
              callId: fresh.id,
              peerHash: peer.peerHash,
              peerName: peer.peerName,
              peerPhoneDisplay: peer.peerPhoneDisplay,
              peerPublicKey: peer.peerPublicKey,
              callType: fresh.callType,
              role: 'callee',
              callKey,
              rawOffer: fresh,
            };
            sessionRef.current = session;
            setCallType(fresh.callType);
            setPeerName(peer.peerName);
            setPeerPhoneDisplay(peer.peerPhoneDisplay);
            setSafetyNumber(sn);
            setDurationSec(0);
            setError(null);
            setStatusNote(null);
            setCanRetryIce(false);
            setPhase('incoming');
            const isMutedConv = mutedConvIdsRef.current.includes(conv.id);
            if (!isMutedConv) {
              callTonePlayer.startIncomingRing();
              showPrivateNotification({
                enabled: notificationsEnabledRef.current,
                hidePreview: hidePreviewRef.current,
                title: fresh.callType === 'video' ? `مكالمة فيديو من ${peer.peerName}` : `مكالمة صوتية من ${peer.peerName}`,
                body: 'اضغط للرد على المكالمة',
                tag: `call-${fresh.id}`,
                forceEvenIfVisible: false,
              });
            }

            // Watch if caller cancels before callee answers
            if (callUnsubRef.current) callUnsubRef.current();
            callUnsubRef.current = subscribeCallDoc(conv.id, fresh.id, (docData) => {
              if (!docData || docData.status !== 'ringing') {
                if (phaseRef.current === 'incoming') {
                  ignoredCallIdsRef.current.add(fresh.id);
                  if (docData?.status === 'missed' && !mutedConvIdsRef.current.includes(conv.id)) {
                    showPrivateNotification({
                      enabled: notificationsEnabledRef.current,
                      hidePreview: hidePreviewRef.current,
                      title: 'مكالمة فائتة',
                      body: `مكالمة فائتة من ${peer.peerName}`,
                      tag: `missed-${fresh.id}`,
                    });
                  }
                  finishCallUi(docData?.status === 'missed' ? 'مكالمة فائتة' : 'تم إلغاء المكالمة');
                }
              }
            });
          })
          .catch(() => {});
      });
      unsubs.push(unsub);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [convWatchSignature, finishCallUi, identity, incomingCallsEnabled, myPrivateKey, myPublicKeySpki]);

  const startCall = useCallback(
    async (conv: ThreadRecord, type: CallType) => {
      if (!identity || !myPrivateKey || conv.isSelf || phaseRef.current !== 'idle') return;
      const peer = getPeerFromConv(conv, identity.phoneHash, phoneMapRef.current);

      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
        setCallType(type);
        setPeerName(peer.peerName);
        setPeerPhoneDisplay(peer.peerPhoneDisplay);
        setError('المتصفح الحالي لا يدعم الاتصال المباشر (WebRTC).');
        setPhase('ended');
        if (endCloseTimerRef.current !== null) window.clearTimeout(endCloseTimerRef.current);
        endCloseTimerRef.current = window.setTimeout(() => {
          setPhase('idle');
          setError(null);
        }, 3000);
        return;
      }

      if (endCloseTimerRef.current !== null) {
        window.clearTimeout(endCloseTimerRef.current);
        endCloseTimerRef.current = null;
      }

      setCallType(type);
      setPeerName(peer.peerName);
      setPeerPhoneDisplay(peer.peerPhoneDisplay);
      setDurationSec(0);
      setMuted(false);
      setCameraOff(false);
      setError(null);
      setStatusNote(null);
      setCanRetryIce(false);
      setPhase('outgoing');

      try {
        // Close any stale ringing calls from us in this thread first
        void closeStaleRingingCalls(conv.id, identity.phoneHash);

        const callId = generateDocId('c');
        const [callKey, sn, stream] = await Promise.all([
          deriveConversationKey(myPrivateKey, peer.peerPublicKey, `${conv.id}:call:${callId}`),
          myPublicKeySpki
            ? computeSafetyNumber(myPublicKeySpki, peer.peerPublicKey)
            : Promise.resolve(''),
          acquireCallStream(type, facingMode),
        ]);

        setSafetyNumber(sn);
        localStreamRef.current = stream;
        setLocalStream(stream);

        const session: ActiveCallSession = {
          convId: conv.id,
          callId,
          peerHash: peer.peerHash,
          peerName: peer.peerName,
          peerPhoneDisplay: peer.peerPhoneDisplay,
          peerPublicKey: peer.peerPublicKey,
          callType: type,
          role: 'caller',
          callKey,
        };
        sessionRef.current = session;
        callDocCreatedRef.current = false;
        localIceQueueRef.current = [];

        // Create PC & attach handlers BEFORE creating offer & setLocalDescription!
        const pc = createConfiguredPeerConnection(session, stream, identity.phoneHash);

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: type === 'video',
        });
        if (!offer.sdp) throw new Error('تعذر إنشاء إشارة الاتصال (SDP).');
        await pc.setLocalDescription(offer);

        const offerEnvelope: EncryptedSdpEnvelope = {
          v: 1,
          kind: 'offer',
          convId: conv.id,
          callId,
          callerHash: identity.phoneHash,
          calleeHash: peer.peerHash,
          callType: type,
          type: offer.type,
          sdp: offer.sdp,
          ts: Date.now(),
        };

        const { ciphertext: offerCiphertext, iv: offerIv } = await encryptMessageText(
          callKey,
          JSON.stringify(offerEnvelope),
        );

        await createCallSignal({
          callId,
          convId: conv.id,
          callerHash: identity.phoneHash,
          calleeHash: peer.peerHash,
          callType: type,
          offerCiphertext,
          offerIv,
        });

        callDocCreatedRef.current = true;
        callTonePlayer.startOutgoingRingback();

        // Flush every ICE candidate gathered while createCallSignal was in flight!
        flushLocalIceQueue(session, identity.phoneHash);
        attachRemoteCandidateListener(session, pc);

        callUnsubRef.current = subscribeCallDoc(
          conv.id,
          callId,
          (docData) => {
            if (!docData) {
              finishCallUi('انتهت المكالمة');
              return;
            }
            if (
              docData.status === 'accepted' &&
              docData.answerCiphertext &&
              docData.answerIv &&
              !answeredSetRemoteRef.current
            ) {
              answeredSetRemoteRef.current = true;
              callTonePlayer.stop();
              setPhase('connecting');
              void decryptMessageText(callKey, docData.answerCiphertext, docData.answerIv)
                .then(async (plain) => {
                  const env = JSON.parse(plain) as Partial<EncryptedSdpEnvelope>;
                  if (
                    env.kind !== 'answer' ||
                    env.convId !== conv.id ||
                    env.callId !== callId ||
                    env.callerHash !== identity.phoneHash ||
                    env.calleeHash !== peer.peerHash ||
                    env.callType !== type ||
                    !env.sdp ||
                    !env.type
                  ) {
                    throw new Error('فشل التحقق الأمني من إشارة الرد.');
                  }
                  await pc.setRemoteDescription(
                    new RTCSessionDescription({ type: env.type, sdp: env.sdp }),
                  );
                  await flushRemoteIce(pc);
                })
                .catch((decErr) => {
                  setError(
                    decErr instanceof Error
                      ? decErr.message
                      : 'تعذر فك تشفير إشارة المكالمة.',
                  );
                });
            } else if (docData.status === 'rejected') {
              finishCallUi('تم رفض المكالمة');
            } else if (docData.status === 'ended' || docData.status === 'missed') {
              finishCallUi('انتهت المكالمة');
            }
          },
          () => {
            setError('تعذر متابعة حالة المكالمة من الخادم.');
          },
        );

        // 45s no-answer timeout
        ringTimeoutRef.current = window.setTimeout(() => {
          if (phaseRef.current === 'outgoing') {
            void updateCallStatus({
              convId: conv.id,
              callId,
              status: 'missed',
              endedByHash: identity.phoneHash,
            });
            finishCallUi('لا يوجد رد');
          }
        }, 45000);
      } catch (err) {
        finishCallUi(null, true);
        setError(mapMediaError(err, type));
        setPhase('ended');
      }
    },
    [
      attachRemoteCandidateListener,
      createConfiguredPeerConnection,
      facingMode,
      finishCallUi,
      flushLocalIceQueue,
      flushRemoteIce,
      identity,
      myPrivateKey,
      myPublicKeySpki,
    ],
  );

  const acceptIncomingCall = useCallback(async () => {
    const session = sessionRef.current;
    if (!session || !session.rawOffer || !identity) return;

    callTonePlayer.stop();
    if (callUnsubRef.current) {
      callUnsubRef.current();
      callUnsubRef.current = null;
    }
    setPhase('connecting');
    setError(null);
    setCanRetryIce(false);

    try {
      const stream = await acquireCallStream(session.callType, facingMode);
      localStreamRef.current = stream;
      setLocalStream(stream);

      callDocCreatedRef.current = true;
      localIceQueueRef.current = [];

      const pc = createConfiguredPeerConnection(session, stream, identity.phoneHash);
      attachRemoteCandidateListener(session, pc);

      const offerPlain = await decryptMessageText(
        session.callKey,
        session.rawOffer.offerCiphertext,
        session.rawOffer.offerIv,
      );
      const env = JSON.parse(offerPlain) as Partial<EncryptedSdpEnvelope>;
      // Cryptographic verification of offer metadata
      if (
        env.kind !== 'offer' ||
        env.convId !== session.convId ||
        env.callId !== session.callId ||
        env.callerHash !== session.peerHash ||
        env.calleeHash !== identity.phoneHash ||
        env.callType !== session.callType ||
        !env.sdp ||
        !env.type
      ) {
        throw new Error('فشل التحقق الأمني من هوية المكالمة الواردة.');
      }

      await pc.setRemoteDescription(new RTCSessionDescription({ type: env.type, sdp: env.sdp }));
      await flushRemoteIce(pc);

      const answer = await pc.createAnswer();
      if (!answer.sdp) throw new Error('تعذر إنشاء إشارة الرد (SDP).');
      await pc.setLocalDescription(answer);

      const answerEnvelope: EncryptedSdpEnvelope = {
        v: 1,
        kind: 'answer',
        convId: session.convId,
        callId: session.callId,
        callerHash: session.peerHash,
        calleeHash: identity.phoneHash,
        callType: session.callType,
        type: answer.type,
        sdp: answer.sdp,
        ts: Date.now(),
      };

      const { ciphertext: answerCiphertext, iv: answerIv } = await encryptMessageText(
        session.callKey,
        JSON.stringify(answerEnvelope),
      );

      await answerCallSignal({
        convId: session.convId,
        callId: session.callId,
        answerCiphertext,
        answerIv,
      });

      callUnsubRef.current = subscribeCallDoc(session.convId, session.callId, (docData) => {
        if (!docData || docData.status === 'ended' || docData.status === 'rejected') {
          ignoredCallIdsRef.current.add(session.callId);
          finishCallUi('انتهت المكالمة');
        }
      });
    } catch (err) {
      ignoredCallIdsRef.current.add(session.callId);
      void updateCallStatus({
        convId: session.convId,
        callId: session.callId,
        status: 'ended',
        endedByHash: identity.phoneHash,
      });
      const msg = mapMediaError(err, session.callType);
      finishCallUi(null, true);
      setError(msg);
      setPhase('ended');
    }
  }, [
    attachRemoteCandidateListener,
    createConfiguredPeerConnection,
    facingMode,
    finishCallUi,
    flushRemoteIce,
    identity,
  ]);

  const retryConnection = useCallback(() => {
    const pc = pcRef.current;
    if (!pc) return;
    setError(null);
    setCanRetryIce(false);
    setStatusNote('جارٍ إعادة محاولة الاتصال...');
    try {
      pc.restartIce();
    } catch {
      setError('تعذر إعادة المحاولة، يرجى إنهاء المكالمة والاتصال مجدداً.');
    }
  }, []);

  const rejectIncomingCall = useCallback(() => {
    const session = sessionRef.current;
    if (session && identity) {
      ignoredCallIdsRef.current.add(session.callId);
      void updateCallStatus({
        convId: session.convId,
        callId: session.callId,
        status: 'rejected',
        endedByHash: identity.phoneHash,
      });
    }
    finishCallUi('تم رفض المكالمة');
  }, [finishCallUi, identity]);

  const hangupCall = useCallback(() => {
    const session = sessionRef.current;
    if (session && identity) {
      ignoredCallIdsRef.current.add(session.callId);
      const isConnected = phaseRef.current === 'connected' || durationSecRef.current > 0;
      void updateCallStatus({
        convId: session.convId,
        callId: session.callId,
        status: 'ended',
        endedByHash: identity.phoneHash,
        durationSec: isConnected ? durationSecRef.current : undefined,
      });
    }
    finishCallUi('انتهت المكالمة');
  }, [finishCallUi, identity]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setMuted((prev) => {
      const next = !prev;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setCameraOff((prev) => {
      const next = !prev;
      stream.getVideoTracks().forEach((t) => {
        t.enabled = !next;
      });
      return next;
    });
  }, []);

  const switchCamera = useCallback(async () => {
    const pc = pcRef.current;
    const oldStream = localStreamRef.current;
    if (!pc || !oldStream || callType !== 'video') return;
    const nextFacing = facingMode === 'user' ? 'environment' : 'user';
    try {
      const newVideoStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: false,
      });
      const newTrack = newVideoStream.getVideoTracks()[0];
      if (!newTrack) return;
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) await sender.replaceTrack(newTrack);
      oldStream.getVideoTracks().forEach((t) => {
        t.stop();
        oldStream.removeTrack(t);
      });
      oldStream.addTrack(newTrack);
      newTrack.enabled = !cameraOff;
      setFacingMode(nextFacing);
      setLocalStream(new MediaStream(oldStream.getTracks()));
    } catch {
      // Ignore camera flip errors
    }
  }, [callType, cameraOff, facingMode]);

  useEffect(() => {
    return () => {
      cleanupResources();
      if (endCloseTimerRef.current !== null) window.clearTimeout(endCloseTimerRef.current);
    };
  }, [cleanupResources]);

  return {
    phase,
    callType,
    peerName,
    peerPhoneDisplay,
    safetyNumber,
    durationSec,
    muted,
    cameraOff,
    error,
    statusNote,
    canRetryIce,
    localStream,
    remoteStream,
    canSwitchCamera,
    startCall,
    acceptIncomingCall,
    rejectIncomingCall,
    hangupCall,
    retryConnection,
    toggleMute,
    toggleCamera,
    switchCamera,
  };
}
