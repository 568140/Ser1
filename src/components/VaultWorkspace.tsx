import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowRight,
  BellOff,
  BookmarkPlus,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Film,
  Forward,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Mic,
  Paperclip,
  Pencil,
  Phone,
  PhoneCall,
  Pin,
  PinOff,
  Plus,
  Reply,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Smile,
  Square,
  Star,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  computeSafetyNumber,
  decryptMessageText,
  deriveConversationKey,
  encryptMessageText,
} from '../crypto/e2ee';
import {
  clearConversationMessages,
  deleteSingleMessage,
  editEncryptedMessage,
  fetchFileChunks,
  fetchPhoneAccountByHash,
  lookupPhoneByE164,
  markConversationReadRemote,
  sendChunkedFileMessage,
  sendEncryptedMessage,
  setMessageReactionEncrypted,
  startOrOpenConversation,
  subscribeMessages,
  updateTypingStatus,
} from '../services/firestoreService';
import {
  clearStarredForConversation,
  markConversationSeen,
  readArchivedConvIds,
  readLastSeenMap,
  readLocalPhoneMap,
  readMutedConvIds,
  readPinnedConvIds,
  readPreviewCache,
  readSavedContacts,
  readStarredMessages,
  rememberLocalPhone,
  removeSavedContact,
  removeStarredForMessage,
  toggleArchivedConvId,
  toggleMutedConvId,
  togglePinnedConvId,
  toggleStarredMessage,
  upsertSavedContact,
  writePreviewCacheEntry,
  type LocalPreviewEntry,
} from '../services/localPrefs';
import {
  base64ToBlobUrl,
  base64ToBytes,
  blobToBase64,
  bytesToBase64,
  compressImageForE2ee,
  formatFileSize,
  formatMediaDuration,
  inferDownloadFileName,
  pickSupportedAudioMimeType,
  prepareVideoForE2ee,
  sanitizeFileName,
  saveMediaFile,
} from '../utils/media';
import { formatPhoneDisplay, normalizePhoneE164 } from '../utils/phone';
import { useDirectCall } from '../hooks/useDirectCall';
import { callTonePlayer } from '../utils/ringtone';
import { AttachmentMenu } from './AttachmentMenu';
import { Avatar } from './Avatar';
import { CallOverlay } from './CallOverlay';
import { ContactInfoDrawer } from './ContactInfoDrawer';
import { EmojiPicker } from './EmojiPicker';
import { FileMessageCard } from './FileMessageCard';
import { ForwardMessageModal, type ForwardTarget } from './ForwardMessageModal';
import { MessageActionMenu } from './MessageActionMenu';
import { PhoneNumberInput } from './PhoneNumberInput';
import { StarredMessagesModal } from './StarredMessagesModal';
import { VideoMessagePlayer } from './VideoMessagePlayer';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import {
  APP_LIMITS,
  type AppUiSettings,
  type CipherMessage,
  type EncryptedMediaPayload,
  type EncryptedTextPayload,
  type LocalIdentity,
  type MessageType,
  type PhoneAccountDoc,
  type PlainMessage,
  type ReplyQuote,
  type SavedContact,
  type StarredMessageRecord,
  type ThreadRecord,
} from '../types/appTypes';

interface VaultWorkspaceProps {
  identity: LocalIdentity | null;
  accountDoc: PhoneAccountDoc | null;
  myPrivateKey: CryptoKey | null;
  conversations: ThreadRecord[];
  activating: boolean;
  activationError: string | null;
  syncError?: string | null;
  needsUnlockCodeForPhone: string | null;
  onActivatePhone: (params: {
    displayName: string;
    phoneE164: string;
    unlockCode?: string;
  }) => Promise<void>;
  onConversationCreated?: (conv: ThreadRecord) => void;
  onCancelUnlockPrompt: () => void;
  onOpenSettings: () => void;
  onLockNow: () => void;
  onCallActiveChange?: (active: boolean) => void;
  uiSettings: AppUiSettings;
  contactsVersion?: number;
  starredRequestTick?: number;
}

function getPeerInfo(
  conv: ThreadRecord,
  myPhoneHash: string,
  myPhoneE164: string,
  phoneMap: Record<string, string>,
) {
  if (conv.isSelf) {
    return {
      phoneHash: myPhoneHash,
      name: 'ملاحظاتي المشفّرة',
      avatar: conv.aAvatar,
      about: conv.aAbout,
      phoneDisplay: formatPhoneDisplay(myPhoneE164),
      publicKey: conv.aPublicKey,
      fingerprint: conv.aFingerprint,
      myLastReadMs: conv.aLastReadAt?.toMillis?.() ?? 0,
      peerLastReadMs: Number.MAX_SAFE_INTEGER,
      peerTypingAtMs: 0,
      isSelf: true,
    };
  }
  const isMeA = conv.aPhoneHash === myPhoneHash;
  const phoneHash = isMeA ? conv.bPhoneHash : conv.aPhoneHash;
  const cachedPhone = phoneMap[phoneHash];
  return {
    phoneHash,
    name: isMeA ? conv.bName : conv.aName,
    avatar: isMeA ? conv.bAvatar : conv.aAvatar,
    about: isMeA ? conv.bAbout : conv.aAbout,
    phoneDisplay: cachedPhone ? formatPhoneDisplay(cachedPhone) : null,
    publicKey: isMeA ? conv.bPublicKey : conv.aPublicKey,
    fingerprint: isMeA ? conv.bFingerprint : conv.aFingerprint,
    myLastReadMs: (isMeA ? conv.aLastReadAt : conv.bLastReadAt)?.toMillis?.() ?? 0,
    peerLastReadMs: (isMeA ? conv.bLastReadAt : conv.aLastReadAt)?.toMillis?.() ?? 0,
    peerTypingAtMs: (isMeA ? conv.bTypingAt : conv.aTypingAt)?.toMillis?.() ?? 0,
    isSelf: false,
  };
}

function formatLastSeenArabic(lastSeenMs?: number): { label: string; online: boolean } {
  if (!lastSeenMs) return { label: '', online: false };
  const diff = Date.now() - lastSeenMs;
  if (diff < 95_000) {
    return { label: 'متصل الآن', online: true };
  }
  const timeStr = formatTimeArabic(lastSeenMs);
  const date = new Date(lastSeenMs);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return { label: `آخر ظهور اليوم ${timeStr}`, online: false };
  }
  const yesterday = new Date(now.getTime() - 86_400_000);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) {
    return { label: `آخر ظهور أمس ${timeStr}`, online: false };
  }
  try {
    const dayStr = new Intl.DateTimeFormat('ar', { day: 'numeric', month: 'short' }).format(date);
    return { label: `آخر ظهور ${dayStr} ${timeStr}`, online: false };
  } catch {
    return { label: '', online: false };
  }
}

function buildCompactPreviewText(msgType: MessageType, text?: string): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  if (msgType === 'image') return clean ? `صورة: ${clean.slice(0, 60)}` : 'صورة';
  if (msgType === 'video') return clean ? `فيديو: ${clean.slice(0, 60)}` : 'فيديو';
  if (msgType === 'file') return clean ? `مستند: ${clean.slice(0, 60)}` : 'مستند';
  if (msgType === 'audio') return 'رسالة صوتية';
  return clean.slice(0, 80);
}

function formatTimeArabic(ms: number): string {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('ar', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

function formatDayLabel(ms: number): string {
  if (!ms) return '';
  const date = new Date(ms);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsg = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsg) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'اليوم';
  if (diffDays === 1) return 'أمس';
  try {
    return new Intl.DateTimeFormat('ar', {
      day: 'numeric',
      month: 'long',
      year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    }).format(date);
  } catch {
    return '';
  }
}

const OP_CHIPS = ['÷', '×', '−', '+'];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(
  text: string,
  query: string,
  isActiveMatch: boolean,
): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const regex = new RegExp(`(${escapeRegExp(q)})`, 'gi');
  const parts = text.split(regex);
  if (parts.length <= 1) return text;
  const lowerQ = q.toLowerCase();
  return parts.map((part, i) =>
    part.toLowerCase() === lowerQ ? (
      <mark
        key={i}
        className={`rounded-[3px] px-[2px] ${
          isActiveMatch
            ? 'bg-[#00A884] font-semibold text-[#0B141A]'
            : 'bg-[#00A884]/35 text-[#E9EDEF]'
        }`}
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    ),
  );
}

export const VaultWorkspace: React.FC<VaultWorkspaceProps> = ({
  identity,
  accountDoc,
  myPrivateKey,
  conversations,
  activating,
  activationError,
  syncError,
  needsUnlockCodeForPhone,
  onActivatePhone,
  onConversationCreated,
  onCancelUnlockPrompt,
  onOpenSettings,
  onLockNow,
  onCallActiveChange,
  uiSettings,
  contactsVersion = 0,
  starredRequestTick = 0,
}) => {
  // Inline activation form state (inside messaging list — zero Google gate!)
  const [actName, setActName] = useState<string>('');
  const [actDial, setActDial] = useState<string>('+966');
  const [actPhone, setActPhone] = useState<string>('');
  const [actCode, setActCode] = useState<string>('');
  const [localActError, setLocalActError] = useState<string | null>(null);

  // Track desktop viewport so mobile chat list never auto-opens or swallows unread badges
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Active messaging state
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768
      ? (conversations[0]?.id ?? null)
      : null,
  );
  const [mobileShowChat, setMobileShowChat] = useState<boolean>(false);
  const [sidebarTab, setSidebarTab] = useState<'chats' | 'unread' | 'archived' | 'contacts'>('chats');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [phoneMap, setPhoneMap] = useState<Record<string, string>>(() => readLocalPhoneMap());
  const [savedContacts, setSavedContacts] = useState<SavedContact[]>(() => readSavedContacts());
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, number>>(() => readLastSeenMap());
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => readPinnedConvIds());
  const [mutedIds, setMutedIds] = useState<string[]>(() => readMutedConvIds());
  const [archivedIds, setArchivedIds] = useState<string[]>(() => readArchivedConvIds());
  const [starredItems, setStarredItems] = useState<StarredMessageRecord[]>(() => readStarredMessages());
  const [previewCache, setPreviewCache] = useState<Record<string, LocalPreviewEntry>>(() => readPreviewCache());
  const [chatRowMenuId, setChatRowMenuId] = useState<string | null>(null);
  const [contactInfoOpen, setContactInfoOpen] = useState<boolean>(false);
  const [starredOpen, setStarredOpen] = useState<boolean>(false);
  const [peerLiveProfile, setPeerLiveProfile] = useState<{
    phoneHash: string;
    avatarDataUrl?: string;
    about?: string;
    lastSeenAtMs?: number;
  } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [contactsError, setContactsError] = useState<string | null>(null);
  const [startingPeerHash, setStartingPeerHash] = useState<string | null>(null);

  const [rawMessages, setRawMessages] = useState<CipherMessage[]>([]);
  const [messages, setMessages] = useState<PlainMessage[]>([]);
  const [convKey, setConvKey] = useState<CryptoKey | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [showCipherIds, setShowCipherIds] = useState<Set<string>>(new Set());

  // In-chat search
  const [inChatSearchOpen, setInChatSearchOpen] = useState<boolean>(false);
  const [inChatSearchQuery, setInChatSearchQuery] = useState<string>('');
  const [inChatMatchIdx, setInChatMatchIdx] = useState<number>(0);

  // WhatsApp-style message actions: reactions, reply quote, edit, star, forward, copy, delete
  const [actionMenuMsgId, setActionMenuMsgId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyQuote | null>(null);
  const [editingMsg, setEditingMsg] = useState<PlainMessage | null>(null);
  const [forwardMsg, setForwardMsg] = useState<PlainMessage | null>(null);
  const [forwarding, setForwarding] = useState<boolean>(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [highlightPulse, setHighlightPulse] = useState<{ id: string; seq: number } | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);
  const [attachMenuOpen, setAttachMenuOpen] = useState<boolean>(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pendingJumpRef = useRef<{ convId: string; msgId: string } | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lastTypingSentRef = useRef<number>(0);
  const convKeyCacheRef = useRef<Map<string, CryptoKey>>(new Map());
  const previewSigCacheRef = useRef<Map<string, string>>(new Map());

  // Scroll-to-bottom new message indicator
  const [newIncomingBelow, setNewIncomingBelow] = useState<number>(0);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const prevMsgCountRef = useRef<number>(0);
  const mediaUrlCacheRef = useRef<Map<string, { sig: string; url: string; thumbUrl?: string }>>(new Map());
  const lastRemoteReadMarkedRef = useRef<Record<string, number>>({});
  const seenConvMsgMsRef = useRef<Record<string, number> | null>(null);

  // Keep current clock ticking every 15s for typing/online status expiry
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  // Open Starred Messages modal when requested from Settings
  useEffect(() => {
    if (starredRequestTick > 0) setStarredOpen(true);
  }, [starredRequestTick]);

  // Sync local contacts/phone map immediately when cleared from Settings
  useEffect(() => {
    if (contactsVersion === 0) return;
    setSavedContacts(readSavedContacts());
    setPhoneMap(readLocalPhoneMap());
  }, [contactsVersion]);

  // Reset open ciphertext previews if user turns off cipher inspect button for clean UI
  useEffect(() => {
    if (!uiSettings.showCipherInspectButton) {
      setShowCipherIds(new Set());
    }
  }, [uiSettings.showCipherInspectButton]);

  // Play a gentle chime when a new incoming message arrives (after initial snapshot)
  useEffect(() => {
    if (!identity) {
      seenConvMsgMsRef.current = null;
      return;
    }
    const prevMap = seenConvMsgMsRef.current;
    const nextMap: Record<string, number> = {};
    let hasNewIncoming = false;

    for (const conv of conversations) {
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      nextMap[conv.id] = msgMs;
      if (
        prevMap !== null &&
        msgMs > (prevMap[conv.id] ?? 0) &&
        !conv.isSelf &&
        conv.lastSenderHash !== identity.phoneHash &&
        !mutedIds.includes(conv.id)
      ) {
        hasNewIncoming = true;
      }
    }

    seenConvMsgMsRef.current = nextMap;
    if (hasNewIncoming && uiSettings.enableSounds) {
      callTonePlayer.playMessageChime();
    }
  }, [conversations, identity, mutedIds, uiSettings.enableSounds]);

  // Decrypt real-time encrypted last-message previews for the sidebar chat list (zero extra Firestore reads!)
  useEffect(() => {
    if (!identity || !myPrivateKey || conversations.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const conv of conversations) {
        if (!conv.lastPreviewCipher || !conv.lastPreviewIv) continue;
        const sig = `${conv.lastPreviewIv}:${conv.lastPreviewCipher}`;
        if (previewSigCacheRef.current.get(conv.id) === sig) continue;
        previewSigCacheRef.current.set(conv.id, sig);
        try {
          const peer = getPeerInfo(conv, identity.phoneHash, identity.phoneNumber, phoneMap);
          let key = convKeyCacheRef.current.get(conv.id);
          if (!key) {
            key = await deriveConversationKey(myPrivateKey, peer.publicKey, conv.id);
            convKeyCacheRef.current.set(conv.id, key);
          }
          const plain = await decryptMessageText(key, conv.lastPreviewCipher, conv.lastPreviewIv);
          if (cancelled) return;
          const entry: LocalPreviewEntry = {
            text: plain,
            msgType: conv.lastMsgType ?? 'text',
            senderHash: conv.lastSenderHash,
            at: conv.lastMessageAt?.toMillis?.() ?? Date.now(),
          };
          setPreviewCache((prev) => ({ ...prev, [conv.id]: entry }));
          writePreviewCacheEntry(conv.id, entry);
        } catch {
          // Leave fallback label intact
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversations, identity, myPrivateKey, phoneMap]);

  // Media attachment (image + video + document) & voice recording state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingImage, setPendingImage] = useState<{
    mime: string;
    base64: string;
    width: number;
    height: number;
    previewUrl: string;
  } | null>(null);
  const [imageCaption, setImageCaption] = useState<string>('');
  const [preparingImage, setPreparingImage] = useState<boolean>(false);
  const [pendingVideo, setPendingVideo] = useState<{
    mime: string;
    base64: string;
    thumbBase64: string;
    thumbMime: string;
    width: number;
    height: number;
    durationSec: number;
    previewUrl: string;
    thumbUrl: string;
  } | null>(null);
  const [videoCaption, setVideoCaption] = useState<string>('');
  const [preparingVideo, setPreparingVideo] = useState<boolean>(false);
  const [videoProgress, setVideoProgress] = useState<{ pct: number; label: string } | null>(null);
  const [pendingFile, setPendingFile] = useState<{
    file: File;
    fileName: string;
    mime: string;
    sizeBytes: number;
    chunked: boolean;
  } | null>(null);
  const [fileCaption, setFileCaption] = useState<string>('');
  const [fileUploadProgress, setFileUploadProgress] = useState<{ pct: number; label: string } | null>(null);
  const [downloadingFileMap, setDownloadingFileMap] = useState<Record<string, number | true>>({});
  const [lightboxImage, setLightboxImage] = useState<{
    url: string;
    mime: string;
    caption?: string;
  } | null>(null);
  const [lightboxVideo, setLightboxVideo] = useState<{
    url: string;
    mime: string;
    caption?: string;
  } | null>(null);

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSec, setRecordingSec] = useState<number>(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartMsRef = useRef<number>(0);
  const recordCancelFlagRef = useRef<boolean>(false);
  const recordMimeRef = useRef<string>('audio/webm');

  // New conversation lookup by phone number
  const [newChatOpen, setNewChatOpen] = useState<boolean>(false);
  const [peerDial, setPeerDial] = useState<string>('+966');
  const [peerLocalPhone, setPeerLocalPhone] = useState<string>('');
  const [checkingPeer, setCheckingPeer] = useState<boolean>(false);
  const [savedFeedback, setSavedFeedback] = useState<boolean>(false);
  const [peerStatus, setPeerStatus] = useState<
    | { state: 'idle' }
    | { state: 'found'; account: PhoneAccountDoc; e164: string }
    | { state: 'not_found'; e164: string }
    | { state: 'error'; message: string }
  >({ state: 'idle' });

  const [verifyOpen, setVerifyOpen] = useState<boolean>(false);
  const [safetyNumber, setSafetyNumber] = useState<string>('');
  const [confirmClearOpen, setConfirmClearOpen] = useState<boolean>(false);
  const [copiedSelfPhone, setCopiedSelfPhone] = useState<boolean>(false);

  const endRef = useRef<HTMLDivElement | null>(null);
  const isActivated = Boolean(identity && accountDoc && myPrivateKey);

  // Direct WebRTC encrypted audio/video calls across ALL conversations
  const call = useDirectCall({
    identity,
    myPublicKeySpki: accountDoc?.publicKeySpki ?? null,
    myPrivateKey,
    conversations,
    phoneMap,
    onCallActiveChange,
  });

  useEffect(() => {
    if (isDesktop && !selectedId && conversations.length > 0) {
      setSelectedId(conversations[0].id);
    } else if (
      selectedId &&
      conversations.length > 0 &&
      !conversations.some((c) => c.id === selectedId)
    ) {
      setSelectedId(isDesktop ? conversations[0].id : null);
      if (!isDesktop) setMobileShowChat(false);
    }
  }, [conversations, isDesktop, selectedId]);

  // Clean up all decrypted Blob URLs and any active audio recording on unmount
  useEffect(() => {
    return () => {
      mediaUrlCacheRef.current.forEach((entry) => {
        URL.revokeObjectURL(entry.url);
        if (entry.thumbUrl) URL.revokeObjectURL(entry.thumbUrl);
      });
      mediaUrlCacheRef.current.clear();
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (recordStreamRef.current) {
        recordStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  // Automatic real-time detection when typing a phone number in New Chat modal
  useEffect(() => {
    if (!newChatOpen) return;
    setSavedFeedback(false);
    const e164 = normalizePhoneE164(peerDial, peerLocalPhone);
    if (!e164) {
      setPeerStatus({ state: 'idle' });
      return;
    }

    let cancelled = false;
    setCheckingPeer(true);
    const timer = window.setTimeout(async () => {
      try {
        const { account } = await lookupPhoneByE164(e164);
        if (cancelled) return;
        if (account) {
          setPeerStatus({ state: 'found', account, e164 });
        } else {
          setPeerStatus({ state: 'not_found', e164 });
        }
      } catch {
        if (!cancelled) {
          setPeerStatus({ state: 'error', message: 'حدث خطأ أثناء التحقق من الرقم.' });
        }
      } finally {
        if (!cancelled) setCheckingPeer(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setCheckingPeer(false);
    };
  }, [newChatOpen, peerDial, peerLocalPhone]);

  // Authoritative server-clock-based unread check (immune to client clock skew!)
  const isConversationUnread = useCallback(
    (conv: ThreadRecord): boolean => {
      if (!identity || conv.isSelf) return false;
      if (conv.lastSenderHash === identity.phoneHash) return false;
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs <= 0) return false;
      const isMeA = conv.aPhoneHash === identity.phoneHash;
      const remoteSeenMs = (isMeA ? conv.aLastReadAt : conv.bLastReadAt)?.toMillis?.() ?? 0;
      const localSeenMs = lastSeenMap[conv.id] ?? 0;
      const effectiveSeenMs = Math.max(remoteSeenMs, localSeenMs);
      // Compare strictly against the message's server timestamp
      return msgMs > effectiveSeenMs;
    },
    [identity, lastSeenMap],
  );

  const filteredConversations = useMemo(() => {
    if (!identity) return [];
    const q = searchQuery.trim().toLowerCase();
    const base = conversations.filter((conv) => {
      const archived = archivedIds.includes(conv.id);
      if (sidebarTab === 'archived') return archived;
      if (archived) return false;
      if (sidebarTab === 'unread') return isConversationUnread(conv);
      return true;
    });

    const searched = !q
      ? base
      : base.filter((conv) => {
          const peer = getPeerInfo(conv, identity.phoneHash, identity.phoneNumber, phoneMap);
          const previewText = previewCache[conv.id]?.text?.toLowerCase() ?? '';
          return (
            peer.name.toLowerCase().includes(q) ||
            previewText.includes(q) ||
            (peer.phoneDisplay && peer.phoneDisplay.replace(/\s+/g, '').includes(q.replace(/\s+/g, '')))
          );
        });

    // Sort pinned chats to top, then by latest message timestamp
    return [...searched].sort((a, b) => {
      const aPin = pinnedIds.includes(a.id) ? 1 : 0;
      const bPin = pinnedIds.includes(b.id) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      const aMs = a.lastMessageAt?.toMillis?.() ?? 0;
      const bMs = b.lastMessageAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
  }, [archivedIds, conversations, identity, isConversationUnread, phoneMap, pinnedIds, previewCache, searchQuery, sidebarTab]);

  // Unified Contacts list: locally saved discovered contacts + peers from active conversations
  const mergedContacts = useMemo(() => {
    if (!identity) return [];
    const byHash = new Map<
      string,
      {
        phoneHash: string;
        displayName: string;
        avatarDataUrl?: string;
        about?: string;
        e164: string | null;
        phoneDisplay: string | null;
        publicKeySpki: string;
        keyFingerprint: string;
        isSavedLocally: boolean;
        hasConversation: boolean;
        sortAt: number;
      }
    >();

    for (const sc of savedContacts) {
      if (sc.phoneHash === identity.phoneHash) continue;
      byHash.set(sc.phoneHash, {
        phoneHash: sc.phoneHash,
        displayName: sc.displayName,
        avatarDataUrl: sc.avatarDataUrl,
        about: sc.about,
        e164: sc.e164,
        phoneDisplay: formatPhoneDisplay(sc.e164),
        publicKeySpki: sc.publicKeySpki,
        keyFingerprint: sc.keyFingerprint,
        isSavedLocally: true,
        hasConversation: false,
        sortAt: sc.savedAt || 0,
      });
    }

    for (const conv of conversations) {
      if (conv.isSelf) continue;
      const peer = getPeerInfo(conv, identity.phoneHash, identity.phoneNumber, phoneMap);
      const existing = byHash.get(peer.phoneHash);
      const cachedPhone = phoneMap[peer.phoneHash] ?? existing?.e164 ?? null;
      const lastMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      byHash.set(peer.phoneHash, {
        phoneHash: peer.phoneHash,
        displayName: peer.name || existing?.displayName || 'مستخدم',
        avatarDataUrl: peer.avatar || existing?.avatarDataUrl,
        about: peer.about || existing?.about,
        e164: cachedPhone,
        phoneDisplay: cachedPhone ? formatPhoneDisplay(cachedPhone) : null,
        publicKeySpki: peer.publicKey || existing?.publicKeySpki || '',
        keyFingerprint: peer.fingerprint || existing?.keyFingerprint || '',
        isSavedLocally: existing?.isSavedLocally ?? false,
        hasConversation: true,
        sortAt: Math.max(existing?.sortAt ?? 0, lastMs),
      });
    }

    return Array.from(byHash.values()).sort((a, b) => b.sortAt - a.sortAt);
  }, [conversations, identity, phoneMap, savedContacts]);

  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return mergedContacts;
    const compactQ = q.replace(/\s+/g, '');
    return mergedContacts.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        (c.phoneDisplay && c.phoneDisplay.replace(/\s+/g, '').includes(compactQ)) ||
        c.keyFingerprint.toLowerCase().includes(q),
    );
  }, [mergedContacts, searchQuery]);

  const unreadCount = useMemo(
    () =>
      conversations.filter((conv) => !archivedIds.includes(conv.id) && isConversationUnread(conv))
        .length,
    [archivedIds, conversations, isConversationUnread],
  );

  const archivedCount = useMemo(
    () => conversations.filter((conv) => archivedIds.includes(conv.id)).length,
    [archivedIds, conversations],
  );

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const activePeer = useMemo(
    () =>
      activeConv && identity
        ? getPeerInfo(activeConv, identity.phoneHash, identity.phoneNumber, phoneMap)
        : null,
    [activeConv, identity, phoneMap],
  );

  useEffect(() => {
    let cancelled = false;
    setConvKey(null);
    setChatError(null);
    if (!activeConv || !activePeer || !myPrivateKey) return;

    deriveConversationKey(myPrivateKey, activePeer.publicKey, activeConv.id)
      .then((key) => {
        if (!cancelled) setConvKey(key);
      })
      .catch(() => {
        if (!cancelled) setChatError('تعذر اشتقاق مفتاح التشفير لهذه المحادثة.');
      });

    return () => {
      cancelled = true;
    };
  }, [activeConv?.id, activePeer?.publicKey, myPrivateKey]);

  // Fetch live peer profile (latest avatar, about, lastSeenAt) when opening a chat & refresh every 45s
  useEffect(() => {
    if (!activePeer || activePeer.isSelf || !isActivated) {
      setPeerLiveProfile(null);
      return;
    }
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const docData = await fetchPhoneAccountByHash(activePeer.phoneHash);
        if (!cancelled && docData) {
          setPeerLiveProfile({
            phoneHash: docData.phoneHash,
            avatarDataUrl: docData.avatarDataUrl,
            about: docData.about,
            lastSeenAtMs: docData.lastSeenAt?.toMillis?.() ?? undefined,
          });
        }
      } catch {
        // Non-blocking profile fetch
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 45_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePeer?.phoneHash, activePeer?.isSelf, isActivated]);

  useEffect(() => {
    setRawMessages([]);
    setMessages([]);
    setShowCipherIds(new Set());
    setActionMenuMsgId(null);
    setReplyTo(null);
    setEditingMsg(null);
    setAttachMenuOpen(false);
    setEmojiPickerOpen(false);
    setInChatSearchOpen(false);
    setInChatSearchQuery('');
    setInChatMatchIdx(0);
    setContactInfoOpen(false);
    setHighlightedMsgId(null);
    setHighlightPulse(null);
    setNewIncomingBelow(0);
    prevMsgCountRef.current = 0;
    isNearBottomRef.current = true;
    msgRefs.current = {};
    // Clear previous conversation Blob URLs to avoid memory buildup
    mediaUrlCacheRef.current.forEach((entry) => {
      URL.revokeObjectURL(entry.url);
      if (entry.thumbUrl) URL.revokeObjectURL(entry.thumbUrl);
    });
    mediaUrlCacheRef.current.clear();

    if (!activeConv || !isActivated) return;

    const unsubscribe = subscribeMessages(
      activeConv.id,
      (items) => setRawMessages(items),
      (err) =>
        setChatError(
          err.message
            ? `تعذر تحميل الرسائل المشفّرة: ${err.message}`
            : 'تعذر تحميل الرسائل المشفّرة.',
        ),
    );
    return unsubscribe;
  }, [activeConv?.id, isActivated]);

  // Mark conversation read locally always; send remote read receipt only if enabled in privacy settings
  const markConvReadNow = useCallback(
    (conv: ThreadRecord) => {
      if (!identity || conv.isSelf) return;
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs > 0) {
        setLastSeenMap(markConversationSeen(conv.id, msgMs));
      }
      if (!uiSettings.sendReadReceipts) return;
      const alreadyRemote = lastRemoteReadMarkedRef.current[conv.id] ?? 0;
      if (msgMs > alreadyRemote) {
        lastRemoteReadMarkedRef.current[conv.id] = msgMs;
        void markConversationReadRemote(conv, identity.phoneHash);
      }
    },
    [identity, uiSettings.sendReadReceipts],
  );

  useEffect(() => {
    if (!activeConv || !identity || activeConv.isSelf) return;
    const isActuallyViewingChat = isDesktop || mobileShowChat;
    if (!isActuallyViewingChat) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (activeConv.lastSenderHash === identity.phoneHash) return;

    const msgMs = activeConv.lastMessageAt?.toMillis?.() ?? 0;
    const isMeA = activeConv.aPhoneHash === identity.phoneHash;
    const remoteSeenMs = (isMeA ? activeConv.aLastReadAt : activeConv.bLastReadAt)?.toMillis?.() ?? 0;
    const localSeenMs = lastSeenMap[activeConv.id] ?? 0;
    if (msgMs > Math.max(remoteSeenMs, localSeenMs)) {
      markConvReadNow(activeConv);
    }
  }, [
    activeConv,
    identity,
    isDesktop,
    lastSeenMap,
    markConvReadNow,
    mobileShowChat,
    rawMessages.length,
  ]);

  // Re-mark read when user switches back to the browser tab
  useEffect(() => {
    const onVis = () => {
      if (
        document.visibilityState === 'visible' &&
        activeConv &&
        identity &&
        !activeConv.isSelf &&
        (isDesktop || mobileShowChat) &&
        activeConv.lastSenderHash !== identity.phoneHash
      ) {
        markConvReadNow(activeConv);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [activeConv, identity, isDesktop, markConvReadNow, mobileShowChat]);

  // Decrypt text (with optional v1 reply/forward envelope), media, and per-member encrypted reactions
  useEffect(() => {
    let cancelled = false;
    if (!convKey || rawMessages.length === 0) {
      setMessages([]);
      return;
    }

    const activeIds = new Set(rawMessages.map((m) => m.id));
    mediaUrlCacheRef.current.forEach((entry, key) => {
      if (!activeIds.has(key)) {
        URL.revokeObjectURL(entry.url);
        if (entry.thumbUrl) URL.revokeObjectURL(entry.thumbUrl);
        mediaUrlCacheRef.current.delete(key);
      }
    });

    const decryptReactionMap = async (
      rawMap?: Record<string, string>,
    ): Promise<Record<string, string> | undefined> => {
      if (!rawMap) return undefined;
      const entries = Object.entries(rawMap);
      if (entries.length === 0) return undefined;
      const out: Record<string, string> = {};
      await Promise.all(
        entries.map(async ([memberHash, packed]) => {
          if (typeof packed !== 'string') return;
          const sepIdx = packed.indexOf(':');
          if (sepIdx <= 0) return;
          const rIv = packed.slice(0, sepIdx);
          const rCt = packed.slice(sepIdx + 1);
          try {
            const emoji = await decryptMessageText(convKey, rCt, rIv);
            if (emoji && emoji.length <= 16) {
              out[memberHash] = emoji;
            }
          } catch {
            // Skip unreadable reaction entry safely
          }
        }),
      );
      return Object.keys(out).length > 0 ? out : undefined;
    };

    Promise.all(
      rawMessages.map(async (m): Promise<PlainMessage> => {
        const createdAtMs = m.createdAt?.toMillis?.() ?? Date.now();
        const editedAtMs = m.editedAt?.toMillis?.() ?? undefined;
        const msgType = m.msgType ?? 'text';
        const reactions = await decryptReactionMap(m.reactions);
        try {
          const decrypted = await decryptMessageText(convKey, m.ciphertext, m.iv);
          if (msgType === 'image' || msgType === 'audio' || msgType === 'video' || msgType === 'file') {
            const parsed = JSON.parse(decrypted) as EncryptedMediaPayload;
            const isChunkedFile = msgType === 'file' && Boolean(parsed.chunked);
            let url = '';
            let thumbUrl: string | undefined;

            if (!isChunkedFile && parsed.data) {
              const sig = `${m.iv}:${parsed.data.length}`;
              let cached = mediaUrlCacheRef.current.get(m.id);
              if (!cached || cached.sig !== sig) {
                if (cached) {
                  URL.revokeObjectURL(cached.url);
                  if (cached.thumbUrl) URL.revokeObjectURL(cached.thumbUrl);
                }
                url = base64ToBlobUrl(parsed.data, parsed.mime);
                const thumbMime = parsed.thumb?.startsWith('/9j/') ? 'image/jpeg' : 'image/webp';
                thumbUrl = parsed.thumb
                  ? base64ToBlobUrl(parsed.thumb, thumbMime)
                  : undefined;
                cached = { sig, url, thumbUrl };
                mediaUrlCacheRef.current.set(m.id, cached);
              } else {
                url = cached.url;
                thumbUrl = cached.thumbUrl;
              }
            }

            return {
              id: m.id,
              senderHash: m.senderHash,
              msgType,
              text: parsed.caption ?? parsed.fileName ?? '',
              caption: parsed.caption,
              replyTo: parsed.replyTo,
              forwarded: Boolean(parsed.forwarded),
              reactions,
              media: {
                mime: parsed.mime || 'application/octet-stream',
                base64: parsed.data || '',
                url,
                thumbUrl,
                thumbBase64: parsed.thumb,
                width: parsed.width,
                height: parsed.height,
                durationSec: parsed.durationSec,
                fileName: parsed.fileName,
                sizeBytes: parsed.sizeBytes,
                chunkCount: parsed.chunkCount,
                chunked: isChunkedFile,
              },
              ciphertext: m.ciphertext,
              iv: m.iv,
              createdAtMs,
              editedAtMs,
              pending: m.pending,
            };
          }

          // Detect optional v1 encrypted text envelope (replyTo / forwarded metadata)
          let plainText = decrypted;
          let replyQuote: ReplyQuote | undefined;
          let isForwarded = false;
          if (decrypted.startsWith('{')) {
            try {
              const maybeEnv = JSON.parse(decrypted) as Partial<EncryptedTextPayload>;
              if (
                maybeEnv &&
                maybeEnv.v === 1 &&
                maybeEnv.type === 'text' &&
                typeof maybeEnv.text === 'string'
              ) {
                plainText = maybeEnv.text;
                replyQuote = maybeEnv.replyTo;
                isForwarded = Boolean(maybeEnv.forwarded);
              }
            } catch {
              // Legacy plain text starting with '{'
            }
          }

          return {
            id: m.id,
            senderHash: m.senderHash,
            msgType: 'text',
            text: plainText,
            replyTo: replyQuote,
            forwarded: isForwarded,
            reactions,
            ciphertext: m.ciphertext,
            iv: m.iv,
            createdAtMs,
            editedAtMs,
            pending: m.pending,
          };
        } catch {
          return {
            id: m.id,
            senderHash: m.senderHash,
            msgType,
            text:
              msgType === 'image'
                ? 'تعذر فك تشفير هذه الصورة.'
                : msgType === 'video'
                  ? 'تعذر فك تشفير هذا الفيديو.'
                  : msgType === 'file'
                    ? 'تعذر فك تشفير هذا المستند.'
                    : msgType === 'audio'
                      ? 'تعذر فك تشفير هذا التسجيل الصوتي.'
                      : 'تعذر فك تشفير هذه الرسالة (قد يكون المفتاح قد تغيّر).',
            reactions,
            ciphertext: m.ciphertext,
            iv: m.iv,
            createdAtMs,
            editedAtMs,
            pending: m.pending,
            failedToDecrypt: true,
          };
        }
      }),
    ).then((decoded) => {
      if (!cancelled) {
        setMessages(decoded);
        if (activeConv && decoded.length > 0) {
          const last = decoded[decoded.length - 1];
          if (!last.failedToDecrypt) {
            const summary = buildCompactPreviewText(
              last.msgType,
              last.msgType === 'text'
                ? last.text
                : last.msgType === 'file'
                  ? last.media?.fileName || last.caption
                  : last.caption,
            );
            const entry: LocalPreviewEntry = {
              text: summary,
              msgType: last.msgType,
              senderHash: last.senderHash,
              at: last.createdAtMs,
            };
            setPreviewCache((prev) => ({ ...prev, [activeConv.id]: entry }));
            writePreviewCacheEntry(activeConv.id, entry);
          }
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [convKey, rawMessages]);

  // Smart scroll: auto-scroll when near bottom or sending own message, otherwise show new-message indicator
  useEffect(() => {
    const prevCount = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (messages.length === 0) return;

    const lastMsg = messages[messages.length - 1];
    const isMineLast = identity && lastMsg.senderHash === identity.phoneHash;

    if (prevCount === 0 || isNearBottomRef.current || isMineLast) {
      endRef.current?.scrollIntoView({ behavior: prevCount === 0 ? 'auto' : 'smooth' });
      setNewIncomingBelow(0);
    } else if (messages.length > prevCount) {
      setNewIncomingBelow((n) => n + (messages.length - prevCount));
    }
  }, [identity, messages]);

  const handleMessagesScroll = () => {
    const el = messagesContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 120;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) setNewIncomingBelow(0);
  };

  const submitActivatePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalActError(null);
    if (needsUnlockCodeForPhone) {
      if (!actCode.trim()) {
        setLocalActError('يرجى إدخال الكود السري الخاص بهذا الرقم.');
        return;
      }
      await onActivatePhone({
        displayName: actName.trim() || 'مستخدم',
        phoneE164: needsUnlockCodeForPhone,
        unlockCode: actCode,
      });
      return;
    }

    const e164 = normalizePhoneE164(actDial, actPhone);
    if (!e164) {
      setLocalActError('يرجى إدخال رقم هاتف صحيح (يدعم الأرقام العربية والإنجليزية).');
      return;
    }
    const cleanName = actName.trim() || 'مستخدم';
    await onActivatePhone({ displayName: cleanName, phoneE164: e164 });
  };

  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToastText(text);
    toastTimerRef.current = window.setTimeout(() => setToastText(null), 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const handleStartReply = useCallback(
    (msg: PlainMessage) => {
      if (!identity) return;
      const isMineMsg = msg.senderHash === identity.phoneHash;
      const senderName = isMineMsg ? 'أنت' : activePeer?.name || 'مستخدم';
      const previewSource = buildCompactPreviewText(
        msg.msgType,
        msg.msgType === 'text'
          ? msg.text
          : msg.msgType === 'file'
            ? msg.media?.fileName || msg.caption
            : msg.caption,
      );
      setEditingMsg(null);
      setReplyTo({
        id: msg.id,
        senderHash: msg.senderHash,
        senderName,
        msgType: msg.msgType,
        preview: previewSource.slice(0, 110),
      });
      window.setTimeout(() => composerInputRef.current?.focus(), 60);
    },
    [activePeer?.name, identity],
  );

  const handleStartEdit = useCallback((msg: PlainMessage) => {
    if (msg.msgType !== 'text' || msg.pending || msg.failedToDecrypt) return;
    setReplyTo(null);
    setEditingMsg(msg);
    setDraft(msg.text);
    window.setTimeout(() => composerInputRef.current?.focus(), 60);
  }, []);

  const handleToggleStarMsg = useCallback(
    (msg: PlainMessage) => {
      if (!activeConv || !identity || !activePeer || msg.failedToDecrypt) return;
      const isMineMsg = msg.senderHash === identity.phoneHash;
      const record: StarredMessageRecord = {
        convId: activeConv.id,
        msgId: msg.id,
        peerName: activePeer.name,
        senderName: isMineMsg ? 'أنت' : activePeer.name,
        msgType: msg.msgType,
        preview: buildCompactPreviewText(
          msg.msgType,
          msg.msgType === 'text'
            ? msg.text
            : msg.msgType === 'file'
              ? msg.media?.fileName || msg.caption
              : msg.caption,
        ),
        createdAtMs: msg.createdAtMs,
        starredAt: Date.now(),
      };
      const res = toggleStarredMessage(record);
      setStarredItems(res.items);
      showToast(res.starred ? 'تمت إضافة نجمة للرسالة' : 'تمت إزالة النجمة');
    },
    [activeConv, activePeer, identity, showToast],
  );

  const handleTogglePinChat = useCallback(
    (convId: string) => {
      const next = togglePinnedConvId(convId);
      setPinnedIds(next);
      showToast(next.includes(convId) ? 'تم تثبيت المحادثة في الأعلى' : 'تم إلغاء تثبيت المحادثة');
      setChatRowMenuId(null);
    },
    [showToast],
  );

  const handleToggleMuteChat = useCallback(
    (convId: string) => {
      const next = toggleMutedConvId(convId);
      setMutedIds(next);
      showToast(next.includes(convId) ? 'تم كتم إشعارات المحادثة' : 'تم إلغاء كتم الإشعارات');
      setChatRowMenuId(null);
    },
    [showToast],
  );

  const handleToggleArchiveChat = useCallback(
    (convId: string) => {
      const next = toggleArchivedConvId(convId);
      setArchivedIds(next);
      showToast(next.includes(convId) ? 'تمت أرشفة المحادثة' : 'تم إخراج المحادثة من الأرشيف');
      setChatRowMenuId(null);
    },
    [showToast],
  );

  // Order matches newest -> oldest so search starts at the latest message like WhatsApp
  const inChatMatches = useMemo(() => {
    const q = inChatSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const matched: string[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (
        !m.failedToDecrypt &&
        (m.text.toLowerCase().includes(q) || (m.caption && m.caption.toLowerCase().includes(q)))
      ) {
        matched.push(m.id);
      }
    }
    return matched;
  }, [inChatSearchQuery, messages]);

  const activeSearchMsgId = useMemo(() => {
    if (!inChatSearchOpen || !inChatSearchQuery.trim() || inChatMatches.length === 0) return null;
    const idx = Math.min(inChatMatchIdx, inChatMatches.length - 1);
    return inChatMatches[idx] ?? null;
  }, [inChatMatchIdx, inChatMatches, inChatSearchOpen, inChatSearchQuery]);

  const triggerHighlightPulse = useCallback((msgId: string) => {
    const seq = Date.now() + Math.random();
    setHighlightedMsgId(msgId);
    setHighlightPulse({ id: msgId, seq });
    if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightPulse((cur) => (cur && cur.seq === seq ? null : cur));
      setHighlightedMsgId((cur) => (cur === msgId ? null : cur));
    }, 2000);
  }, []);

  useEffect(() => {
    if (!inChatSearchOpen || !inChatSearchQuery.trim()) return;
    if (activeSearchMsgId) {
      const el = msgRefs.current[activeSearchMsgId];
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      triggerHighlightPulse(activeSearchMsgId);
    } else {
      setHighlightedMsgId(null);
      setHighlightPulse(null);
    }
  }, [activeSearchMsgId, inChatMatchIdx, inChatSearchOpen, inChatSearchQuery, triggerHighlightPulse]);

  const handleJumpToMessage = useCallback(
    (msgId: string) => {
      const el = msgRefs.current[msgId];
      if (!el) {
        showToast('الرسالة غير متوفرة حالياً في السجل الظاهر.');
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      triggerHighlightPulse(msgId);
    },
    [showToast, triggerHighlightPulse],
  );

  // Fulfill deferred jump after switching conversations from Starred Messages
  useEffect(() => {
    const pending = pendingJumpRef.current;
    if (!pending || !activeConv || activeConv.id !== pending.convId) return;
    if (messages.some((m) => m.id === pending.msgId)) {
      pendingJumpRef.current = null;
      window.requestAnimationFrame(() => handleJumpToMessage(pending.msgId));
    }
  }, [activeConv, handleJumpToMessage, messages]);

  const handleToggleReaction = useCallback(
    async (msg: PlainMessage, emoji: string) => {
      if (!activeConv || !convKey || !identity || msg.pending || msg.failedToDecrypt) return;
      const currentMine = msg.reactions?.[identity.phoneHash];
      try {
        if (currentMine === emoji) {
          await setMessageReactionEncrypted({
            convId: activeConv.id,
            msgId: msg.id,
            senderHash: identity.phoneHash,
            packedReaction: null,
          });
        } else {
          const { ciphertext, iv } = await encryptMessageText(convKey, emoji);
          await setMessageReactionEncrypted({
            convId: activeConv.id,
            msgId: msg.id,
            senderHash: identity.phoneHash,
            packedReaction: `${iv}:${ciphertext}`,
          });
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر حفظ التفاعل.');
      }
    },
    [activeConv, convKey, identity],
  );

  const handleCopyMessage = useCallback(
    async (msg: PlainMessage) => {
      const value = (msg.msgType === 'text' ? msg.text : msg.caption || '').trim();
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
        showToast('تم نسخ الرسالة');
      } catch {
        // Ignore clipboard failure
      }
    },
    [showToast],
  );

  const handleDeleteMessage = useCallback(
    async (msgId: string) => {
      if (!activeConv) return;
      const targetMsg = messages.find((m) => m.id === msgId);
      const hasChunks = Boolean(targetMsg?.msgType === 'file' && targetMsg.media?.chunked);
      try {
        await deleteSingleMessage(activeConv.id, msgId, hasChunks);
        setStarredItems(removeStarredForMessage(activeConv.id, msgId));
        if (replyTo?.id === msgId) setReplyTo(null);
        if (editingMsg?.id === msgId) {
          setEditingMsg(null);
          setDraft('');
        }
        showToast('تم حذف الرسالة');
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر حذف الرسالة.');
      }
    },
    [activeConv, editingMsg?.id, messages, replyTo?.id, showToast],
  );

  const forwardTargets = useMemo<ForwardTarget[]>(() => {
    if (!identity) return [];
    const list: ForwardTarget[] = [];
    const seenPeers = new Set<string>();

    for (const conv of conversations) {
      const peer = getPeerInfo(conv, identity.phoneHash, identity.phoneNumber, phoneMap);
      seenPeers.add(peer.phoneHash);
      list.push({
        key: `conv:${conv.id}`,
        convId: conv.id,
        peerPhoneHash: peer.phoneHash,
        displayName: peer.name,
        avatarDataUrl: peer.avatar,
        phoneDisplay: peer.phoneDisplay,
        publicKeySpki: peer.publicKey,
        keyFingerprint: peer.fingerprint,
        isSelf: peer.isSelf,
      });
    }

    for (const c of mergedContacts) {
      if (seenPeers.has(c.phoneHash) || !c.publicKeySpki) continue;
      list.push({
        key: `contact:${c.phoneHash}`,
        peerPhoneHash: c.phoneHash,
        displayName: c.displayName,
        avatarDataUrl: c.avatarDataUrl,
        phoneDisplay: c.phoneDisplay,
        publicKeySpki: c.publicKeySpki,
        keyFingerprint: c.keyFingerprint,
        isSelf: false,
      });
    }

    return list;
  }, [conversations, identity, mergedContacts, phoneMap]);

  const handleConfirmForward = useCallback(
    async (selected: ForwardTarget[]) => {
      if (!forwardMsg || !identity || !accountDoc || !myPrivateKey || selected.length === 0) return;
      setForwarding(true);
      setChatError(null);
      try {
        let lastOpenedConv: ThreadRecord | null = null;
        for (const target of selected) {
          let targetConv = target.convId
            ? conversations.find((c) => c.id === target.convId) ?? null
            : null;
          if (!targetConv) {
            targetConv = await startOrOpenConversation(
              {
                phoneHash: identity.phoneHash,
                displayName: identity.displayName,
                publicKeySpki: accountDoc.publicKeySpki,
                keyFingerprint: accountDoc.keyFingerprint,
              },
              {
                phoneHash: target.peerPhoneHash,
                displayName: target.displayName,
                publicKeySpki: target.publicKeySpki,
                keyFingerprint: target.keyFingerprint,
              },
            );
            onConversationCreated?.(targetConv);
          }

          const targetKey = await deriveConversationKey(
            myPrivateKey,
            target.publicKeySpki,
            targetConv.id,
          );

          let plainPayload: string;
          if (forwardMsg.msgType === 'image' && forwardMsg.media) {
            const payload: EncryptedMediaPayload = {
              v: 1,
              type: 'image',
              mime: forwardMsg.media.mime,
              data: forwardMsg.media.base64,
              width: forwardMsg.media.width,
              height: forwardMsg.media.height,
              caption: forwardMsg.caption,
              forwarded: true,
            };
            plainPayload = JSON.stringify(payload);
          } else if (forwardMsg.msgType === 'video' && forwardMsg.media) {
            const payload: EncryptedMediaPayload = {
              v: 1,
              type: 'video',
              mime: forwardMsg.media.mime,
              data: forwardMsg.media.base64,
              thumb: forwardMsg.media.thumbBase64,
              width: forwardMsg.media.width,
              height: forwardMsg.media.height,
              durationSec: forwardMsg.media.durationSec,
              caption: forwardMsg.caption,
              forwarded: true,
            };
            plainPayload = JSON.stringify(payload);
          } else if (forwardMsg.msgType === 'file' && forwardMsg.media) {
            if (forwardMsg.media.chunked && activeConv && convKey) {
              const rawChunks = await fetchFileChunks(activeConv.id, forwardMsg.id);
              const reEncryptedChunks: Array<{ ciphertext: string; iv: string }> = [];
              for (const ch of rawChunks) {
                const plainChunkB64 = await decryptMessageText(convKey, ch.ciphertext, ch.iv);
                const enc = await encryptMessageText(targetKey, plainChunkB64);
                reEncryptedChunks.push(enc);
              }
              const metaPayload: EncryptedMediaPayload = {
                v: 1,
                type: 'file',
                mime: forwardMsg.media.mime,
                data: '',
                fileName: forwardMsg.media.fileName,
                sizeBytes: forwardMsg.media.sizeBytes,
                chunkCount: reEncryptedChunks.length,
                chunked: true,
                caption: forwardMsg.caption,
                forwarded: true,
              };
              const previewText = buildCompactPreviewText(
                'file',
                forwardMsg.media.fileName || forwardMsg.caption,
              );
              const [metaEnc, prevEnc] = await Promise.all([
                encryptMessageText(targetKey, JSON.stringify(metaPayload)),
                encryptMessageText(targetKey, previewText),
              ]);
              await sendChunkedFileMessage({
                convId: targetConv.id,
                senderHash: identity.phoneHash,
                metaCiphertext: metaEnc.ciphertext,
                metaIv: metaEnc.iv,
                chunks: reEncryptedChunks,
                lastPreviewCipher: prevEnc.ciphertext,
                lastPreviewIv: prevEnc.iv,
              });
              lastOpenedConv = targetConv;
              continue;
            }
            const payload: EncryptedMediaPayload = {
              v: 1,
              type: 'file',
              mime: forwardMsg.media.mime,
              data: forwardMsg.media.base64,
              fileName: forwardMsg.media.fileName,
              sizeBytes: forwardMsg.media.sizeBytes,
              caption: forwardMsg.caption,
              forwarded: true,
            };
            plainPayload = JSON.stringify(payload);
          } else if (forwardMsg.msgType === 'audio' && forwardMsg.media) {
            const payload: EncryptedMediaPayload = {
              v: 1,
              type: 'audio',
              mime: forwardMsg.media.mime,
              data: forwardMsg.media.base64,
              durationSec: forwardMsg.media.durationSec,
              forwarded: true,
            };
            plainPayload = JSON.stringify(payload);
          } else {
            const payload: EncryptedTextPayload = {
              v: 1,
              type: 'text',
              text: forwardMsg.text,
              forwarded: true,
            };
            plainPayload = JSON.stringify(payload);
          }

          const previewText = buildCompactPreviewText(
            forwardMsg.msgType,
            forwardMsg.msgType === 'text'
              ? forwardMsg.text
              : forwardMsg.msgType === 'file'
                ? forwardMsg.media?.fileName || forwardMsg.caption
                : forwardMsg.caption,
          );
          const [{ ciphertext, iv }, prevEnc] = await Promise.all([
            encryptMessageText(targetKey, plainPayload),
            encryptMessageText(targetKey, previewText),
          ]);
          await sendEncryptedMessage({
            convId: targetConv.id,
            senderHash: identity.phoneHash,
            ciphertext,
            iv,
            msgType: forwardMsg.msgType,
            lastPreviewCipher: prevEnc.ciphertext,
            lastPreviewIv: prevEnc.iv,
          });
          lastOpenedConv = targetConv;
        }

        setForwardMsg(null);
        showToast(
          selected.length === 1 ? 'تم تحويل الرسالة بنجاح' : `تم تحويل الرسالة إلى ${selected.length} جهات`,
        );

        if (selected.length === 1 && lastOpenedConv && lastOpenedConv.id !== activeConv?.id) {
          setSelectedId(lastOpenedConv.id);
          setSidebarTab('chats');
          setMobileShowChat(true);
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر تحويل الرسالة.');
      } finally {
        setForwarding(false);
      }
    },
    [
      accountDoc,
      activeConv,
      convKey,
      conversations,
      forwardMsg,
      identity,
      myPrivateKey,
      onConversationCreated,
      showToast,
    ],
  );

  const notifyTyping = () => {
    if (!activeConv || !identity || activeConv.isSelf) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2800) return;
    lastTypingSentRef.current = now;
    void updateTypingStatus(activeConv, identity.phoneHash);
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !activeConv || !convKey || !identity || sending) return;
    if (trimmed.length > APP_LIMITS.maxPlaintextLength) {
      setChatError('النص طويل جداً، الحد الأقصى 2000 حرف للرسالة الواحدة.');
      return;
    }

    setSending(true);
    setChatError(null);
    setEmojiPickerOpen(false);
    try {
      if (editingMsg) {
        const payloadToEncrypt =
          editingMsg.replyTo || editingMsg.forwarded
            ? JSON.stringify({
                v: 1,
                type: 'text',
                text: trimmed,
                replyTo: editingMsg.replyTo,
                forwarded: editingMsg.forwarded,
              } satisfies EncryptedTextPayload)
            : trimmed;
        const { ciphertext, iv } = await encryptMessageText(convKey, payloadToEncrypt);
        await editEncryptedMessage({
          convId: activeConv.id,
          msgId: editingMsg.id,
          ciphertext,
          iv,
        });
        setEditingMsg(null);
        setDraft('');
        showToast('تم تعديل الرسالة');
        return;
      }

      const payloadToEncrypt = replyTo
        ? JSON.stringify({
            v: 1,
            type: 'text',
            text: trimmed,
            replyTo,
          } satisfies EncryptedTextPayload)
        : trimmed;
      const previewText = buildCompactPreviewText('text', trimmed);
      const [{ ciphertext, iv }, prevEnc] = await Promise.all([
        encryptMessageText(convKey, payloadToEncrypt),
        encryptMessageText(convKey, previewText),
      ]);
      await sendEncryptedMessage({
        convId: activeConv.id,
        senderHash: identity.phoneHash,
        ciphertext,
        iv,
        msgType: 'text',
        lastPreviewCipher: prevEnc.ciphertext,
        lastPreviewIv: prevEnc.iv,
      });
      setDraft('');
      setReplyTo(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر إرسال الرسالة المشفّرة.');
    } finally {
      setSending(false);
    }
  };

  // Image selection -> compress -> preview -> encrypt & send
  const clearPendingImage = () => {
    if (pendingImage) URL.revokeObjectURL(pendingImage.previewUrl);
    setPendingImage(null);
    setImageCaption('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleImageFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    clearPendingVideo();
    clearPendingFile();
    setChatError(null);
    setPreparingImage(true);
    try {
      const compressed = await compressImageForE2ee(file);
      const previewUrl = base64ToBlobUrl(compressed.base64, compressed.mime);
      if (pendingImage) URL.revokeObjectURL(pendingImage.previewUrl);
      setPendingImage({ ...compressed, previewUrl });
      setImageCaption('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تجهيز الصورة.');
    } finally {
      setPreparingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSendPendingImage = async () => {
    if (!pendingImage || !activeConv || !convKey || !identity || sending) return;
    setSending(true);
    setChatError(null);
    try {
      const caption = imageCaption.trim() || undefined;
      const payload: EncryptedMediaPayload = {
        v: 1,
        type: 'image',
        mime: pendingImage.mime,
        data: pendingImage.base64,
        width: pendingImage.width,
        height: pendingImage.height,
        caption,
        replyTo: replyTo ?? undefined,
      };
      const previewText = buildCompactPreviewText('image', caption);
      const [{ ciphertext, iv }, prevEnc] = await Promise.all([
        encryptMessageText(convKey, JSON.stringify(payload)),
        encryptMessageText(convKey, previewText),
      ]);
      await sendEncryptedMessage({
        convId: activeConv.id,
        senderHash: identity.phoneHash,
        ciphertext,
        iv,
        msgType: 'image',
        lastPreviewCipher: prevEnc.ciphertext,
        lastPreviewIv: prevEnc.iv,
      });
      clearPendingImage();
      setReplyTo(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر إرسال الصورة المشفّرة.');
    } finally {
      setSending(false);
    }
  };

  // Video selection -> thumbnail + auto-compress -> preview -> encrypt & send
  const clearPendingVideo = () => {
    if (pendingVideo) {
      URL.revokeObjectURL(pendingVideo.previewUrl);
      if (pendingVideo.thumbUrl) URL.revokeObjectURL(pendingVideo.thumbUrl);
    }
    setPendingVideo(null);
    setVideoCaption('');
    setVideoProgress(null);
    if (videoInputRef.current) videoInputRef.current.value = '';
  };

  const handleVideoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    clearPendingImage();
    clearPendingFile();
    setChatError(null);
    setPreparingVideo(true);
    setVideoProgress({ pct: 5, label: 'جارٍ تجهيز الفيديو...' });
    try {
      const prepared = await prepareVideoForE2ee(file, (pct, label) => {
        setVideoProgress({ pct, label });
      });
      const previewUrl = base64ToBlobUrl(prepared.base64, prepared.mime);
      const thumbUrl = prepared.thumbBase64
        ? base64ToBlobUrl(prepared.thumbBase64, prepared.thumbMime)
        : '';
      if (pendingVideo) {
        URL.revokeObjectURL(pendingVideo.previewUrl);
        if (pendingVideo.thumbUrl) URL.revokeObjectURL(pendingVideo.thumbUrl);
      }
      setPendingVideo({ ...prepared, previewUrl, thumbUrl });
      setVideoCaption('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تجهيز الفيديو.');
    } finally {
      setPreparingVideo(false);
      setVideoProgress(null);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
  };

  const handleSendPendingVideo = async () => {
    if (!pendingVideo || !activeConv || !convKey || !identity || sending) return;
    setSending(true);
    setChatError(null);
    try {
      const caption = videoCaption.trim() || undefined;
      const payload: EncryptedMediaPayload = {
        v: 1,
        type: 'video',
        mime: pendingVideo.mime,
        data: pendingVideo.base64,
        thumb: pendingVideo.thumbBase64 || undefined,
        width: pendingVideo.width,
        height: pendingVideo.height,
        durationSec: pendingVideo.durationSec,
        caption,
        replyTo: replyTo ?? undefined,
      };
      const previewText = buildCompactPreviewText('video', caption);
      const [{ ciphertext, iv }, prevEnc] = await Promise.all([
        encryptMessageText(convKey, JSON.stringify(payload)),
        encryptMessageText(convKey, previewText),
      ]);
      await sendEncryptedMessage({
        convId: activeConv.id,
        senderHash: identity.phoneHash,
        ciphertext,
        iv,
        msgType: 'video',
        lastPreviewCipher: prevEnc.ciphertext,
        lastPreviewIv: prevEnc.iv,
      });
      clearPendingVideo();
      setReplyTo(null);
      showToast('تم إرسال الفيديو المشفّر');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر إرسال الفيديو المشفّر.');
    } finally {
      setSending(false);
    }
  };

  const clearPendingFile = () => {
    setPendingFile(null);
    setFileCaption('');
    setFileUploadProgress(null);
    if (docInputRef.current) docInputRef.current.value = '';
  };

  const handleDocumentFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    clearPendingImage();
    clearPendingVideo();
    setChatError(null);
    if (file.size <= 0) {
      setChatError('الملف المختار فارغ.');
      if (docInputRef.current) docInputRef.current.value = '';
      return;
    }
    if (file.size > APP_LIMITS.maxDocumentBytes) {
      setChatError(`حجم المستند يتجاوز الحد الأقصى المسموح (${formatFileSize(APP_LIMITS.maxDocumentBytes)}).`);
      if (docInputRef.current) docInputRef.current.value = '';
      return;
    }
    const fileName = sanitizeFileName(file.name);
    const mime = file.type || 'application/octet-stream';
    setPendingFile({
      file,
      fileName,
      mime,
      sizeBytes: file.size,
      chunked: file.size > APP_LIMITS.maxInlineFileBytes,
    });
    setFileCaption('');
  };

  const handleSendPendingFile = async () => {
    if (!pendingFile || !activeConv || !convKey || !identity || sending) return;
    setSending(true);
    setChatError(null);
    try {
      const caption = fileCaption.trim() || undefined;
      const previewText = buildCompactPreviewText('file', pendingFile.fileName);

      if (!pendingFile.chunked) {
        setFileUploadProgress({ pct: 35, label: 'جارٍ تشفير المستند...' });
        const base64 = await blobToBase64(pendingFile.file);
        const payload: EncryptedMediaPayload = {
          v: 1,
          type: 'file',
          mime: pendingFile.mime,
          data: base64,
          fileName: pendingFile.fileName,
          sizeBytes: pendingFile.sizeBytes,
          chunked: false,
          caption,
          replyTo: replyTo ?? undefined,
        };
        const [{ ciphertext, iv }, prevEnc] = await Promise.all([
          encryptMessageText(convKey, JSON.stringify(payload)),
          encryptMessageText(convKey, previewText),
        ]);
        setFileUploadProgress({ pct: 80, label: 'جارٍ إرسال المستند...' });
        await sendEncryptedMessage({
          convId: activeConv.id,
          senderHash: identity.phoneHash,
          ciphertext,
          iv,
          msgType: 'file',
          lastPreviewCipher: prevEnc.ciphertext,
          lastPreviewIv: prevEnc.iv,
        });
      } else {
        const buffer = await pendingFile.file.arrayBuffer();
        const rawBytes = new Uint8Array(buffer);
        const chunkSize = APP_LIMITS.fileChunkRawBytes;
        const totalChunks = Math.ceil(rawBytes.length / chunkSize);
        if (totalChunks > APP_LIMITS.maxFileChunks) {
          throw new Error('حجم المستند أكبر من الحد المسموح.');
        }

        const encryptedChunks: Array<{ ciphertext: string; iv: string }> = [];
        for (let i = 0; i < totalChunks; i += 1) {
          const start = i * chunkSize;
          const end = Math.min(rawBytes.length, start + chunkSize);
          const sliceB64 = bytesToBase64(rawBytes.subarray(start, end));
          const enc = await encryptMessageText(convKey, sliceB64);
          encryptedChunks.push(enc);
          const pct = Math.round(((i + 1) / totalChunks) * 45);
          setFileUploadProgress({ pct, label: `جارٍ تشفير الجزء ${i + 1}/${totalChunks}...` });
        }

        const metaPayload: EncryptedMediaPayload = {
          v: 1,
          type: 'file',
          mime: pendingFile.mime,
          data: '',
          fileName: pendingFile.fileName,
          sizeBytes: pendingFile.sizeBytes,
          chunkCount: totalChunks,
          chunked: true,
          caption,
          replyTo: replyTo ?? undefined,
        };
        const [metaEnc, prevEnc] = await Promise.all([
          encryptMessageText(convKey, JSON.stringify(metaPayload)),
          encryptMessageText(convKey, previewText),
        ]);

        await sendChunkedFileMessage({
          convId: activeConv.id,
          senderHash: identity.phoneHash,
          metaCiphertext: metaEnc.ciphertext,
          metaIv: metaEnc.iv,
          chunks: encryptedChunks,
          lastPreviewCipher: prevEnc.ciphertext,
          lastPreviewIv: prevEnc.iv,
          onProgress: (done, total) => {
            const pct = 45 + Math.round((done / total) * 53);
            setFileUploadProgress({ pct, label: `جارٍ رفع الجزء ${done}/${total}...` });
          },
        });
      }

      clearPendingFile();
      setReplyTo(null);
      showToast('تم إرسال المستند المشفّر');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر إرسال المستند المشفّر.');
    } finally {
      setSending(false);
      setFileUploadProgress(null);
    }
  };

  const handleDownloadMessage = useCallback(
    async (msg: PlainMessage) => {
      if (!msg.media || msg.failedToDecrypt) return;
      if (msg.msgType === 'text') return;

      const fileName = inferDownloadFileName(
        msg.msgType,
        msg.media.mime,
        msg.media.fileName,
        msg.createdAtMs,
      );

      // Direct inline download for images, videos, audio, and inline documents
      if (!msg.media.chunked && (msg.media.url || msg.media.base64)) {
        try {
          await saveMediaFile(
            { url: msg.media.url, base64: msg.media.base64, mime: msg.media.mime },
            fileName,
          );
          showToast('بدأ تحميل الملف');
        } catch (err) {
          setChatError(err instanceof Error ? err.message : 'تعذر حفظ الملف.');
        }
        return;
      }

      // On-demand chunk fetch + AES-GCM decrypt + reassembly for large documents
      if (msg.media.chunked && activeConv && convKey) {
        if (downloadingFileMap[msg.id]) return;
        setDownloadingFileMap((prev) => ({ ...prev, [msg.id]: 1 }));
        setChatError(null);
        try {
          const chunks = await fetchFileChunks(activeConv.id, msg.id);
          if (chunks.length === 0) {
            throw new Error('لم يتم العثور على أجزاء المستند في قاعدة البيانات.');
          }
          const byteParts: Uint8Array[] = [];
          let totalLen = 0;
          for (let i = 0; i < chunks.length; i += 1) {
            const ch = chunks[i];
            const plainB64 = await decryptMessageText(convKey, ch.ciphertext, ch.iv);
            const bytes = base64ToBytes(plainB64);
            byteParts.push(bytes);
            totalLen += bytes.length;
            const pct = Math.min(99, Math.round(((i + 1) / chunks.length) * 100));
            setDownloadingFileMap((prev) => ({ ...prev, [msg.id]: pct }));
          }
          const merged = new Uint8Array(totalLen);
          let offset = 0;
          for (const part of byteParts) {
            merged.set(part, offset);
            offset += part.length;
          }
          await saveMediaFile(
            { base64: bytesToBase64(merged), mime: msg.media.mime || 'application/octet-stream' },
            fileName,
          );
          showToast('تم فك تشفير المستند وبدأ التحميل');
        } catch (err) {
          setChatError(err instanceof Error ? err.message : 'تعذر تحميل المستند.');
        } finally {
          setDownloadingFileMap((prev) => {
            const next = { ...prev };
            delete next[msg.id];
            return next;
          });
        }
      }
    },
    [activeConv, convKey, downloadingFileMap, showToast],
  );

  // Voice note recording with MediaRecorder (auto-capped at 60s to fit E2EE Firestore doc)
  const stopAudioTracks = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
    }
  };

  const handleStartVoiceRecord = async () => {
    if (!activeConv || !convKey || !identity || isRecording || sending) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setChatError('المتصفح الحالي لا يدعم التسجيل الصوتي.');
      return;
    }
    setChatError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStreamRef.current = stream;
      const mimeType = pickSupportedAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 24000 })
        : new MediaRecorder(stream);
      recordMimeRef.current = recorder.mimeType || mimeType || 'audio/webm';
      recordChunksRef.current = [];
      recordCancelFlagRef.current = false;
      recordStartMsRef.current = Date.now();
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const cancelled = recordCancelFlagRef.current;
        const durationSec = Math.max(1, Math.round((Date.now() - recordStartMsRef.current) / 1000));
        const chunks = recordChunksRef.current;
        const mime = recordMimeRef.current;
        stopAudioTracks();
        setIsRecording(false);
        setRecordingSec(0);
        recorderRef.current = null;

        if (cancelled || chunks.length === 0) return;

        void (async () => {
          const blob = new Blob(chunks, { type: mime });
          if (blob.size > APP_LIMITS.maxRawMediaBytes) {
            setChatError('التسجيل الصوتي أكبر من الحد المسموح. يرجى تسجيل رسالة أقصر.');
            return;
          }
          setSending(true);
          try {
            const base64 = await blobToBase64(blob);
            const payload: EncryptedMediaPayload = {
              v: 1,
              type: 'audio',
              mime: blob.type || mime,
              data: base64,
              durationSec,
              replyTo: replyTo ?? undefined,
            };
            const [{ ciphertext, iv }, prevEnc] = await Promise.all([
              encryptMessageText(convKey, JSON.stringify(payload)),
              encryptMessageText(convKey, buildCompactPreviewText('audio')),
            ]);
            await sendEncryptedMessage({
              convId: activeConv.id,
              senderHash: identity.phoneHash,
              ciphertext,
              iv,
              msgType: 'audio',
              lastPreviewCipher: prevEnc.ciphertext,
              lastPreviewIv: prevEnc.iv,
            });
            setReplyTo(null);
          } catch (err) {
            setChatError(err instanceof Error ? err.message : 'تعذر إرسال التسجيل الصوتي.');
          } finally {
            setSending(false);
          }
        })();
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSec(0);
      recordTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordStartMsRef.current) / 1000);
        setRecordingSec(elapsed);
        if (elapsed >= APP_LIMITS.maxAudioDurationSec) {
          recorderRef.current?.stop();
        }
      }, 250);
    } catch (err) {
      stopAudioTracks();
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setChatError('يرجى السماح بالوصول إلى الميكروفون لتسجيل الرسالة الصوتية.');
      } else {
        setChatError('تعذر بدء التسجيل الصوتي.');
      }
    }
  };

  const handleStopAndSendVoice = () => {
    recordCancelFlagRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleCancelVoice = () => {
    recordCancelFlagRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      stopAudioTracks();
      setIsRecording(false);
      setRecordingSec(0);
    }
  };

  const savePeerLocally = (account: PhoneAccountDoc, e164: string) => {
    const contact: SavedContact = {
      phoneHash: account.phoneHash,
      e164,
      displayName: account.displayName,
      about: account.about,
      avatarDataUrl: account.avatarDataUrl,
      publicKeySpki: account.publicKeySpki,
      keyFingerprint: account.keyFingerprint,
      savedAt: Date.now(),
    };
    const nextContacts = upsertSavedContact(contact);
    setSavedContacts(nextContacts);
    rememberLocalPhone(account.phoneHash, e164);
    setPhoneMap((prev) => ({
      ...prev,
      [account.phoneHash]: e164,
    }));
  };

  const handleSaveContactOnly = () => {
    if (peerStatus.state !== 'found') return;
    savePeerLocally(peerStatus.account, peerStatus.e164);
    setSavedFeedback(true);
    setSidebarTab('contacts');
  };

  const handleStartConversation = async () => {
    if (!identity || !accountDoc || peerStatus.state !== 'found') return;
    try {
      const conv = await startOrOpenConversation(
        {
          phoneHash: identity.phoneHash,
          displayName: identity.displayName,
          publicKeySpki: accountDoc.publicKeySpki,
          keyFingerprint: accountDoc.keyFingerprint,
        },
        {
          phoneHash: peerStatus.account.phoneHash,
          displayName: peerStatus.account.displayName,
          publicKeySpki: peerStatus.account.publicKeySpki,
          keyFingerprint: peerStatus.account.keyFingerprint,
        },
      );
      savePeerLocally(peerStatus.account, peerStatus.e164);
      onConversationCreated?.(conv);
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs > 0) setLastSeenMap(markConversationSeen(conv.id, msgMs));
      setSelectedId(conv.id);
      setSidebarTab('chats');
      setMobileShowChat(true);
      setNewChatOpen(false);
      setPeerLocalPhone('');
      setPeerStatus({ state: 'idle' });
      setSavedFeedback(false);
    } catch (err) {
      setPeerStatus({
        state: 'error',
        message: err instanceof Error ? err.message : 'تعذر إنشاء المحادثة.',
      });
    }
  };

  const handleOpenContactChat = async (contact: {
    phoneHash: string;
    displayName: string;
    publicKeySpki: string;
    keyFingerprint: string;
  }) => {
    if (!identity || !accountDoc) return;
    setContactsError(null);
    setStartingPeerHash(contact.phoneHash);
    try {
      const conv = await startOrOpenConversation(
        {
          phoneHash: identity.phoneHash,
          displayName: identity.displayName,
          publicKeySpki: accountDoc.publicKeySpki,
          keyFingerprint: accountDoc.keyFingerprint,
        },
        {
          phoneHash: contact.phoneHash,
          displayName: contact.displayName,
          publicKeySpki: contact.publicKeySpki,
          keyFingerprint: contact.keyFingerprint,
        },
      );
      onConversationCreated?.(conv);
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs > 0) setLastSeenMap(markConversationSeen(conv.id, msgMs));
      setSelectedId(conv.id);
      setSidebarTab('chats');
      setMobileShowChat(true);
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'تعذر فتح المحادثة مع جهة الاتصال.');
    } finally {
      setStartingPeerHash(null);
    }
  };

  const handleRemoveSavedContact = (phoneHash: string) => {
    setSavedContacts(removeSavedContact(phoneHash));
  };

  const handleOpenVerify = async () => {
    if (!activePeer || !accountDoc) return;
    const code = await computeSafetyNumber(accountDoc.publicKeySpki, activePeer.publicKey);
    setSafetyNumber(code);
    setVerifyOpen(true);
  };

  const toggleCipherPreview = (id: string) => {
    setShowCipherIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopySelfPhone = async () => {
    if (!identity) return;
    try {
      await navigator.clipboard.writeText(identity.phoneNumber);
      setCopiedSelfPhone(true);
      setTimeout(() => setCopiedSelfPhone(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const shownActError = localActError || activationError;
  const msgFontSizeClass =
    uiSettings.fontSize === 'sm'
      ? 'text-[13px]'
      : uiSettings.fontSize === 'lg'
        ? 'text-[15.5px]'
        : 'text-sm';

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#111B21] text-[#E9EDEF] animate-view-in">
      {/* Sidebar — WhatsApp Dark Mode Chat List */}
      <aside
        className={`flex h-full w-full flex-col border-l border-[#222E35] bg-[#111B21] md:w-[360px] md:shrink-0 lg:w-[400px] ${
          mobileShowChat ? 'hidden md:flex' : 'flex'
        }`}
      >
        <header className="flex h-[59px] shrink-0 items-center justify-between bg-[#202C33] px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            {isActivated && identity ? (
              <button
                type="button"
                onClick={onOpenSettings}
                title="الملف الشخصي والإعدادات"
                aria-label="الملف الشخصي والإعدادات"
                className="rounded-full transition-transform hover:scale-105"
              >
                <Avatar name={identity.displayName} src={identity.avatarDataUrl} size="sm" />
              </button>
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00A884]/20 text-[#00A884]">
                <Lock className="h-4 w-4" />
              </div>
            )}
            <h1 className="truncate text-[17px] font-bold tracking-tight text-[#E9EDEF]">
              {sidebarTab === 'contacts' && isActivated
                ? 'جهات الاتصال'
                : sidebarTab === 'archived' && isActivated
                  ? 'الأرشيف'
                  : 'المحادثات'}
            </h1>
          </div>
          <div className="flex items-center gap-1">
            {isActivated && (
              <button
                type="button"
                onClick={() => {
                  setNewChatOpen(true);
                  setPeerStatus({ state: 'idle' });
                  setPeerLocalPhone('');
                  setSavedFeedback(false);
                }}
                aria-label="محادثة جديدة أو اكتشاف رقم"
                title="محادثة جديدة أو اكتشاف رقم"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#AEBAC1] transition-colors hover:bg-white/[0.08] hover:text-[#E9EDEF]"
              >
                <Plus className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="الإعدادات"
              title="الإعدادات"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#AEBAC1] transition-colors hover:bg-white/[0.08] hover:text-[#E9EDEF]"
            >
              <Settings className="h-[19px] w-[19px]" />
            </button>
            <button
              type="button"
              onClick={onLockNow}
              aria-label="قفل سريع"
              title="قفل والعودة للآلة الحاسبة"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#00A884] transition-colors hover:bg-white/[0.08]"
            >
              <Lock className="h-[18px] w-[18px]" />
            </button>
          </div>
        </header>

        {/* Inline Phone Activation right inside the Messaging List (zero Google gate!) */}
        {!isActivated ? (
          <div className="flex-1 overflow-y-auto p-4">
            <div className="rounded-xl border border-[#222E35] bg-[#202C33] p-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884]/15 text-[#00A884]">
                  <Phone className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#E9EDEF]">
                    {needsUnlockCodeForPhone ? 'فتح رقم مسجّل' : 'فعّل رقمك كمُعرّف'}
                  </h2>
                  <p className="text-[11.5px] text-[#8696A0]">
                    {needsUnlockCodeForPhone
                      ? formatPhoneDisplay(needsUnlockCodeForPhone)
                      : 'بدون كود تحقق وبدون حساب خارجي'}
                  </p>
                </div>
              </div>

              {shownActError && (
                <div className="mt-3 rounded-lg border border-[#F15C6D]/40 bg-[#F15C6D]/10 px-3 py-2 text-xs leading-relaxed text-[#F15C6D]">
                  {shownActError}
                </div>
              )}

              <form onSubmit={(e) => void submitActivatePhone(e)} className="mt-4 space-y-3">
                {needsUnlockCodeForPhone ? (
                  <>
                    <p className="text-xs leading-relaxed text-[#AEBAC1]">
                      هذا الرقم مسجّل بالفعل بكود سري مختلف عن الكود الحالي. أدخل الكود السري الخاص بهذا الرقم لاستعادة محادثاتك المشفّرة.
                    </p>
                    <div className="flex items-center justify-end gap-1" dir="ltr">
                      {OP_CHIPS.map((op) => (
                        <button
                          key={op}
                          type="button"
                          onClick={() => setActCode((v) => v + op)}
                          className="rounded-md bg-[#2A3942] px-2 py-0.5 font-mono text-xs text-[#00A884] hover:bg-[#364751]"
                        >
                          {op}
                        </button>
                      ))}
                    </div>
                    <input
                      type="password"
                      dir="ltr"
                      maxLength={32}
                      value={actCode}
                      onChange={(e) => setActCode(e.target.value)}
                      placeholder="الكود السري للرقم"
                      className="h-11 w-full rounded-lg border border-[#2A3942] bg-[#111B21] px-3.5 font-mono text-sm text-[#E9EDEF] placeholder:text-[#667781] focus:border-[#00A884] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={activating}
                        className="h-10 flex-1 rounded-full bg-[#00A884] text-xs font-semibold text-[#111B21] hover:bg-[#06CF9C] disabled:opacity-60"
                      >
                        {activating ? 'جارٍ الفتح...' : 'فتح الحساب'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActCode('');
                          setLocalActError(null);
                          onCancelUnlockPrompt();
                        }}
                        className="h-10 rounded-full bg-[#2A3942] px-4 text-xs text-[#E9EDEF] hover:bg-[#364751]"
                      >
                        رجوع
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="space-y-1">
                      <label htmlFor="act-name" className="block text-xs font-medium text-[#AEBAC1]">
                        الاسم
                      </label>
                      <input
                        id="act-name"
                        type="text"
                        maxLength={64}
                        value={actName}
                        onChange={(e) => setActName(e.target.value)}
                        placeholder="مثال: خالد"
                        className="h-11 w-full rounded-lg border border-[#2A3942] bg-[#111B21] px-3.5 text-sm text-[#E9EDEF] placeholder:text-[#667781] focus:border-[#00A884] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="act-phone" className="block text-xs font-medium text-[#AEBAC1]">
                        رقم الهاتف
                      </label>
                      <PhoneNumberInput
                        id="act-phone"
                        dialCode={actDial}
                        localNumber={actPhone}
                        onDialCodeChange={setActDial}
                        onLocalNumberChange={setActPhone}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={activating}
                      className="flex h-11 w-full items-center justify-center rounded-full bg-[#00A884] text-sm font-semibold text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-60"
                    >
                      {activating ? 'جارٍ التفعيل...' : 'تفعيل رقمي والبدء'}
                    </button>
                  </>
                )}
              </form>
            </div>
          </div>
        ) : (
          <>
            {/* Search input + WhatsApp filter chips */}
            <div className="border-b border-[#222E35] bg-[#111B21] px-3 pt-2 pb-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8696A0]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    sidebarTab === 'contacts'
                      ? 'ابحث في جهات الاتصال...'
                      : 'البحث أو بدء دردشة جديدة'
                  }
                  className="h-[35px] w-full rounded-lg bg-[#202C33] pr-10 pl-3 text-[13px] text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none focus:ring-1 focus:ring-[#00A884]/70"
                />
              </div>

              {/* WhatsApp-style filter chips */}
              <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setSidebarTab('chats')}
                  className={`flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                    sidebarTab === 'chats'
                      ? 'bg-[#0A332C] text-[#00A884]'
                      : 'bg-[#202C33] text-[#8696A0] hover:bg-[#2A3942] hover:text-[#E9EDEF]'
                  }`}
                >
                  <span>الكل</span>
                  {unreadCount > 0 && (
                    <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#00A884] px-1 font-mono text-[10px] font-bold text-[#111B21] tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setSidebarTab('unread')}
                  className={`flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                    sidebarTab === 'unread'
                      ? 'bg-[#0A332C] text-[#00A884]'
                      : 'bg-[#202C33] text-[#8696A0] hover:bg-[#2A3942] hover:text-[#E9EDEF]'
                  }`}
                >
                  <span>غير مقروءة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStarredOpen(true)}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-[#202C33] px-3 text-[12.5px] font-medium text-[#8696A0] transition-colors hover:bg-[#2A3942] hover:text-[#E9EDEF] whitespace-nowrap"
                >
                  <Star className="h-3 w-3 text-[#FFD279]" />
                  <span>المميزة</span>
                </button>
                {archivedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setSidebarTab('archived')}
                    className={`flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                      sidebarTab === 'archived'
                        ? 'bg-[#0A332C] text-[#00A884]'
                        : 'bg-[#202C33] text-[#8696A0] hover:bg-[#2A3942] hover:text-[#E9EDEF]'
                    }`}
                  >
                    <Archive className="h-3 w-3" />
                    <span>الأرشيف ({archivedCount})</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSidebarTab('contacts')}
                  className={`flex h-7 shrink-0 items-center gap-1 rounded-full px-3 text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                    sidebarTab === 'contacts'
                      ? 'bg-[#0A332C] text-[#00A884]'
                      : 'bg-[#202C33] text-[#8696A0] hover:bg-[#2A3942] hover:text-[#E9EDEF]'
                  }`}
                >
                  <Users className="h-3 w-3" />
                  <span>جهات الاتصال</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopySelfPhone()}
                  title="نسخ رقمي"
                  aria-label="نسخ رقمي"
                  className="mr-auto flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] text-[#8696A0] hover:bg-[#202C33] hover:text-[#E9EDEF]"
                >
                  {copiedSelfPhone ? (
                    <Check className="h-3.5 w-3.5 text-[#00A884]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            </div>

            {/* Visible sync error banner when Firestore subscription fails */}
            {syncError && (
              <div className="mx-3 mt-2 rounded-lg border border-[#F15C6D]/40 bg-[#F15C6D]/10 px-3 py-2 text-xs leading-relaxed text-[#F15C6D]">
                {syncError}
              </div>
            )}

            {sidebarTab !== 'contacts' ? (
              /* Threads list — authentic WhatsApp Web rows with live previews, avatars, typing, pin/mute/archive */
              <div className="flex-1 overflow-y-auto">
                {filteredConversations.length === 0 ? (
                  <div className="px-6 py-14 text-center text-sm text-[#8696A0]">
                    {searchQuery.trim()
                      ? 'لا توجد دردشات مطابقة للبحث'
                      : sidebarTab === 'unread'
                        ? 'لا توجد رسائل غير مقروءة حالياً'
                        : sidebarTab === 'archived'
                          ? 'لا توجد محادثات مؤرشفة'
                          : 'لا توجد دردشات بعد. اضغط + للمراسلة عبر رقم الهاتف.'}
                  </div>
                ) : (
                  <ul>
                    {filteredConversations.map((conv) => {
                      const peer = getPeerInfo(
                        conv,
                        identity!.phoneHash,
                        identity!.phoneNumber,
                        phoneMap,
                      );
                      const isActive = conv.id === selectedId;
                      const unread = isConversationUnread(conv);
                      const isPinned = pinnedIds.includes(conv.id);
                      const isMuted = mutedIds.includes(conv.id);
                      const isArchived = archivedIds.includes(conv.id);
                      const isTyping = !peer.isSelf && peer.peerTypingAtMs > 0 && nowMs - peer.peerTypingAtMs < 6000;
                      const lastMsgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
                      const timeStr = formatTimeArabic(lastMsgMs);
                      const preview = previewCache[conv.id];
                      const isMineLast = conv.lastSenderHash === identity!.phoneHash;
                      const lastReadByPeer =
                        peer.isSelf || (lastMsgMs > 0 && peer.peerLastReadMs >= lastMsgMs - 1500);
                      const rowMenuOpen = chatRowMenuId === conv.id;

                      return (
                        <li key={conv.id} className="group/row relative">
                          <div
                            onClick={() => {
                              setChatRowMenuId(null);
                              setSelectedId(conv.id);
                              setMobileShowChat(true);
                              markConvReadNow(conv);
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setChatRowMenuId(rowMenuOpen ? null : conv.id);
                            }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                setSelectedId(conv.id);
                                setMobileShowChat(true);
                                markConvReadNow(conv);
                              }
                            }}
                            className={`flex w-full cursor-pointer items-center gap-3 px-3 text-right transition-colors ${
                              isActive ? 'bg-[#2A3942]' : 'hover:bg-[#202C33]'
                            }`}
                          >
                            <div className="shrink-0 py-3">
                              <Avatar name={peer.name} src={peer.avatar} size="lg" isSelf={peer.isSelf} />
                            </div>
                            <div className="min-w-0 flex-1 border-b border-[#222E35] py-3.5">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate text-[16px] leading-tight ${
                                    unread ? 'font-semibold text-[#E9EDEF]' : 'font-normal text-[#E9EDEF]'
                                  }`}
                                >
                                  {peer.name}
                                </span>
                                {timeStr && (
                                  <span
                                    className={`shrink-0 text-[11.5px] tabular-nums ${
                                      unread ? 'font-medium text-[#00A884]' : 'text-[#8696A0]'
                                    }`}
                                  >
                                    {timeStr}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-1 items-center gap-1 text-[13px] text-[#8696A0]">
                                  {isTyping ? (
                                    <span className="truncate font-medium text-[#00A884]">
                                      يكتب الآن...
                                    </span>
                                  ) : (
                                    <>
                                      {isMineLast && !peer.isSelf && lastMsgMs > 0 && (
                                        lastReadByPeer ? (
                                          <CheckCheck className="h-[15px] w-[15px] shrink-0 text-[#53BDEB]" />
                                        ) : (
                                          <Check className="h-[14px] w-[14px] shrink-0 text-[#8696A0]" />
                                        )
                                      )}
                                      {preview ? (
                                        <>
                                          {preview.msgType === 'image' && (
                                            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#8696A0]" />
                                          )}
                                          {preview.msgType === 'video' && (
                                            <Film className="h-3.5 w-3.5 shrink-0 text-[#8696A0]" />
                                          )}
                                          {preview.msgType === 'audio' && (
                                            <Mic className="h-3.5 w-3.5 shrink-0 text-[#8696A0]" />
                                          )}
                                          {preview.msgType === 'file' && (
                                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#B3A4FF]" />
                                          )}
                                          <span className="truncate">
                                            {isMineLast && !peer.isSelf ? `أنت: ${preview.text}` : preview.text}
                                          </span>
                                        </>
                                      ) : (
                                        <>
                                          <Lock className="h-3 w-3 shrink-0 text-[#8696A0]/80" />
                                          <span dir="ltr" className="truncate font-mono text-[12px] tabular-nums">
                                            {peer.isSelf
                                              ? 'رسائلي الخاصة'
                                              : uiSettings.hidePhoneInList
                                                ? 'رقم مخفي'
                                                : peer.phoneDisplay ?? 'محادثة مشفّرة'}
                                          </span>
                                        </>
                                      )}
                                    </>
                                  )}
                                </div>

                                <div className="flex shrink-0 items-center gap-1.5">
                                  {isMuted && <BellOff className="h-3.5 w-3.5 text-[#8696A0]" />}
                                  {isPinned && <Pin className="h-3.5 w-3.5 text-[#8696A0] rotate-45" />}
                                  {unread && (
                                    <span
                                      aria-label="رسائل غير مقروءة"
                                      className={`h-3 w-3 rounded-full ${isMuted ? 'bg-[#8696A0]' : 'bg-[#00A884]'}`}
                                    />
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setChatRowMenuId(rowMenuOpen ? null : conv.id);
                                    }}
                                    aria-label="خيارات المحادثة"
                                    className="hidden h-5 w-5 items-center justify-center rounded-full text-[#8696A0] opacity-0 transition-opacity hover:bg-white/[0.08] hover:text-[#E9EDEF] group-hover/row:opacity-100 md:flex"
                                  >
                                    <ChevronDown className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>

                          {/* Row quick-actions dropdown (Pin / Mute / Archive) */}
                          {rowMenuOpen && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute left-3 top-14 z-30 w-44 overflow-hidden rounded-xl border border-[#2F3E46] bg-[#233138] py-1 shadow-2xl animate-view-in"
                            >
                              <button
                                type="button"
                                onClick={() => handleTogglePinChat(conv.id)}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-right text-xs text-[#E9EDEF] hover:bg-[#182229]"
                              >
                                {isPinned ? <PinOff className="h-3.5 w-3.5 text-[#00A884]" /> : <Pin className="h-3.5 w-3.5 text-[#8696A0]" />}
                                <span>{isPinned ? 'إلغاء التثبيت' : 'تثبيت المحادثة'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleMuteChat(conv.id)}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-right text-xs text-[#E9EDEF] hover:bg-[#182229]"
                              >
                                <BellOff className="h-3.5 w-3.5 text-[#8696A0]" />
                                <span>{isMuted ? 'إلغاء الكتم' : 'كتم الإشعارات'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleArchiveChat(conv.id)}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2 text-right text-xs text-[#E9EDEF] hover:bg-[#182229]"
                              >
                                <Archive className="h-3.5 w-3.5 text-[#8696A0]" />
                                <span>{isArchived ? 'إخراج من الأرشيف' : 'أرشفة المحادثة'}</span>
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : (
              /* Discovered & Saved Contacts List */
              <div className="flex flex-1 flex-col overflow-hidden">
                <div className="border-b border-[#222E35] px-3 py-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNewChatOpen(true);
                      setPeerStatus({ state: 'idle' });
                      setPeerLocalPhone('');
                      setSavedFeedback(false);
                    }}
                    className="flex h-11 w-full items-center gap-3 rounded-lg px-2 text-right text-sm font-medium text-[#E9EDEF] transition-colors hover:bg-[#202C33]"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00A884] text-[#111B21]">
                      <UserPlus className="h-5 w-5" />
                    </div>
                    <span>جهة اتصال جديدة عبر الرقم</span>
                  </button>
                </div>

                {contactsError && (
                  <div className="mx-3 mt-2.5 rounded-lg border border-[#F15C6D]/40 bg-[#F15C6D]/10 px-3 py-2 text-xs text-[#F15C6D]">
                    {contactsError}
                  </div>
                )}

                <div className="flex-1 overflow-y-auto">
                  {filteredContacts.length === 0 ? (
                    <div className="px-6 py-12 text-center">
                      <p className="text-sm text-[#8696A0]">
                        {searchQuery.trim()
                          ? 'لا توجد جهات اتصال مطابقة'
                          : 'لا توجد جهات اتصال مكتشفة بعد'}
                      </p>
                      <p className="mt-1.5 text-xs leading-relaxed text-[#667781]">
                        اكتشف أي رقم مسجّل ليظهر هنا للمراسلة السريعة في أي وقت.
                      </p>
                    </div>
                  ) : (
                    <ul>
                      {filteredContacts.map((contact) => {
                        const isBusy = startingPeerHash === contact.phoneHash;
                        return (
                          <li
                            key={contact.phoneHash}
                            className="flex items-center gap-2 px-3 transition-colors hover:bg-[#202C33]"
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleOpenContactChat(contact)}
                              className="flex min-w-0 flex-1 items-center gap-3 text-right disabled:opacity-60"
                            >
                              <Avatar name={contact.displayName} src={contact.avatarDataUrl} size="lg" className="h-11 w-11" />
                              <div className="min-w-0 flex-1 border-b border-[#222E35] py-3">
                                <div className="truncate text-[15px] font-normal text-[#E9EDEF]">
                                  {contact.displayName}
                                </div>
                                <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-[#8696A0]">
                                  <span dir="ltr" className="truncate font-mono tabular-nums">
                                    {uiSettings.hidePhoneInList
                                      ? 'مُعرّف مخفي'
                                      : contact.phoneDisplay ?? 'مُعرّف مشفّر'}
                                  </span>
                                  {!uiSettings.hidePhoneInList && contact.keyFingerprint && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span
                                        dir="ltr"
                                        className="shrink-0 font-mono text-[#00A884] tabular-nums"
                                      >
                                        {contact.keyFingerprint.slice(0, 9)}
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>
                            </button>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOpenContactChat(contact)}
                                title="مراسلة الآن"
                                aria-label={`مراسلة ${contact.displayName}`}
                                className="flex h-8 w-8 items-center justify-center rounded-full text-[#00A884] hover:bg-[#0A332C]"
                              >
                                <MessageSquare className="h-4 w-4" />
                              </button>
                              {contact.isSavedLocally && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSavedContact(contact.phoneHash)}
                                  title="حذف من جهات الاتصال"
                                  aria-label={`حذف ${contact.displayName} من جهات الاتصال`}
                                  className="flex h-8 w-8 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.06] hover:text-[#F15C6D]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </aside>

      {/* Main chat area — WhatsApp Web dark wallpaper canvas */}
      <main
        className={`relative flex h-full flex-1 flex-col bg-[#0B141A] ${
          mobileShowChat ? 'flex' : 'hidden md:flex'
        }`}
      >
        {!isActivated ? (
          <div className="flex flex-1 flex-col items-center justify-center border-b-[6px] border-[#00A884] bg-[#222E35] p-8 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#00A884]/15 text-[#00A884]">
              <ShieldCheck className="h-10 w-10" />
            </div>
            <h2 className="mt-6 text-2xl font-light text-[#E9EDEF]">
              مراسلة مشفّرة عبر الرقم
            </h2>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-[#8696A0]">
              أضف رقم هاتفك في القائمة الجانبية لتفعيله فوراً كمُعرّف لك دون كود تحقق أو حساب خارجي، ثم ابدأ بمراسلة أي شخص مسجل عبر رقمه.
            </p>
            <div className="mt-10 flex items-center gap-1.5 text-xs text-[#667781]">
              <Lock className="h-3 w-3" />
              <span>الرسائل والمكالمات مشفّرة تماماً بين الطرفين</span>
            </div>
          </div>
        ) : activeConv && activePeer ? (
          <>
            {/* Chat header — authentic WhatsApp 59px bar with clickable Contact Info, Typing & Online presence */}
            {(() => {
              const liveAvatar = peerLiveProfile?.phoneHash === activePeer.phoneHash
                ? peerLiveProfile.avatarDataUrl ?? activePeer.avatar
                : activePeer.avatar;
              const presence = formatLastSeenArabic(
                peerLiveProfile?.phoneHash === activePeer.phoneHash
                  ? peerLiveProfile.lastSeenAtMs
                  : undefined,
              );
              const isPeerTyping =
                !activePeer.isSelf &&
                activePeer.peerTypingAtMs > 0 &&
                nowMs - activePeer.peerTypingAtMs < 6000;
              return (
                <>
                  <header className="z-10 flex h-[59px] shrink-0 items-center justify-between border-b border-[#222E35] bg-[#202C33] px-3 sm:px-4">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMobileShowChat(false)}
                        aria-label="العودة للمحادثات"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#AEBAC1] hover:bg-white/[0.08] md:hidden"
                      >
                        <ArrowRight className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setContactInfoOpen(true)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-right transition-colors hover:bg-white/[0.04]"
                      >
                        <Avatar
                          name={activePeer.name}
                          src={liveAvatar}
                          size="md"
                          isSelf={activePeer.isSelf}
                          online={presence.online}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-[16px] font-medium leading-tight text-[#E9EDEF]">
                            {activePeer.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-none">
                            {isPeerTyping ? (
                              <span className="font-medium text-[#00A884]">يكتب الآن...</span>
                            ) : presence.label && !activePeer.isSelf ? (
                              <span className={presence.online ? 'text-[#00A884]' : 'text-[#8696A0]'}>
                                {presence.label}
                              </span>
                            ) : activePeer.phoneDisplay && !uiSettings.hidePhoneInList ? (
                              <span dir="ltr" className="font-mono text-[11.5px] text-[#8696A0] tabular-nums">
                                {activePeer.phoneDisplay}
                              </span>
                            ) : (
                              <span className="text-[#8696A0]">اضغط لعرض معلومات جهة الاتصال</span>
                            )}
                          </div>
                        </div>
                      </button>
                    </div>

                    <div className="flex items-center gap-0.5 sm:gap-1">
                      {!activePeer.isSelf && (
                        <>
                          <button
                            type="button"
                            onClick={() => void call.startCall(activeConv, 'video')}
                            title="مكالمة فيديو مباشرة مشفّرة"
                            aria-label="مكالمة فيديو مباشرة"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-[#AEBAC1] transition-colors hover:bg-white/[0.08] hover:text-[#E9EDEF]"
                          >
                            <Video className="h-[20px] w-[20px]" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void call.startCall(activeConv, 'audio')}
                            title="اتصال صوتي مباشر مشفّر"
                            aria-label="اتصال صوتي مباشر"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-[#AEBAC1] transition-colors hover:bg-white/[0.08] hover:text-[#E9EDEF]"
                          >
                            <PhoneCall className="h-[18px] w-[18px]" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setInChatSearchOpen((v) => {
                            if (v) {
                              setInChatSearchQuery('');
                              setInChatMatchIdx(0);
                              setHighlightedMsgId(null);
                              setHighlightPulse(null);
                            }
                            return !v;
                          });
                        }}
                        title="بحث داخل المحادثة"
                        aria-label="بحث داخل المحادثة"
                        className={`flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/[0.08] ${
                          inChatSearchOpen ? 'text-[#00A884]' : 'text-[#AEBAC1] hover:text-[#E9EDEF]'
                        }`}
                      >
                        <Search className="h-[18px] w-[18px]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setContactInfoOpen(true)}
                        title="معلومات جهة الاتصال"
                        aria-label="معلومات جهة الاتصال"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[#00A884] transition-colors hover:bg-white/[0.08]"
                      >
                        <ShieldCheck className="h-[19px] w-[19px]" />
                      </button>
                      <button
                        type="button"
                        onClick={onLockNow}
                        aria-label="قفل سريع"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[#00A884] hover:bg-white/[0.08] md:hidden"
                      >
                        <Lock className="h-4 w-4" />
                      </button>
                    </div>
                  </header>

                  {/* In-chat Search bar */}
                  {inChatSearchOpen && (
                    <div className="z-10 flex items-center gap-2 border-b border-[#222E35] bg-[#182229] px-3 py-2 sm:px-4">
                      <Search className="h-4 w-4 shrink-0 text-[#8696A0]" />
                      <input
                        type="text"
                        autoFocus
                        value={inChatSearchQuery}
                        onChange={(e) => {
                          setInChatSearchQuery(e.target.value);
                          setInChatMatchIdx(0);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            setInChatSearchOpen(false);
                            setInChatSearchQuery('');
                            setHighlightedMsgId(null);
                            setHighlightPulse(null);
                          } else if (e.key === 'Enter' && inChatMatches.length > 0) {
                            e.preventDefault();
                            if (e.shiftKey) {
                              setInChatMatchIdx((i) => (i - 1 + inChatMatches.length) % inChatMatches.length);
                            } else {
                              setInChatMatchIdx((i) => (i + 1) % inChatMatches.length);
                            }
                          }
                        }}
                        placeholder="ابحث داخل هذه المحادثة..."
                        className="h-8 flex-1 bg-transparent text-xs text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none"
                      />
                      {inChatSearchQuery.trim() && (
                        <span className="shrink-0 font-mono text-[11px] text-[#8696A0] tabular-nums">
                          {inChatMatches.length > 0
                            ? `${Math.min(inChatMatchIdx + 1, inChatMatches.length)}/${inChatMatches.length}`
                            : '0/0'}
                        </span>
                      )}
                      {inChatMatches.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setInChatMatchIdx((i) => (i + 1) % inChatMatches.length)
                            }
                            title="النتيجة الأقدم (Enter)"
                            aria-label="النتيجة الأقدم"
                            className="flex h-7 w-7 items-center justify-center rounded-full text-[#AEBAC1] hover:bg-white/[0.08]"
                          >
                            <ChevronUp className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setInChatMatchIdx((i) => (i - 1 + inChatMatches.length) % inChatMatches.length)
                            }
                            title="النتيجة الأحدث (Shift+Enter)"
                            aria-label="النتيجة الأحدث"
                            className="flex h-7 w-7 items-center justify-center rounded-full text-[#AEBAC1] hover:bg-white/[0.08]"
                          >
                            <ChevronDown className="h-4 w-4" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setInChatSearchOpen(false);
                          setInChatSearchQuery('');
                          setHighlightedMsgId(null);
                          setHighlightPulse(null);
                        }}
                        aria-label="إغلاق البحث"
                        className="flex h-7 w-7 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </>
              );
            })()}

            {chatError && (
              <div className="z-10 mx-4 mt-2 rounded-lg border border-[#F15C6D]/40 bg-[#182229] px-3.5 py-2 text-xs text-[#F15C6D] shadow-sm">
                {chatError}
              </div>
            )}

            {/* Messages list over WhatsApp Doodle Wallpaper */}
            <div className="wa-chat-wallpaper relative flex-1 overflow-hidden">
              <div
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                className="h-full overflow-x-hidden overflow-y-auto px-3 py-4 sm:px-[6%] lg:px-[9%]"
              >
                {/* Classic WhatsApp E2EE encryption notice pill */}
                <div className="mb-4 flex justify-center">
                  <div className="flex max-w-[92%] items-center gap-1.5 rounded-lg bg-[#182229] px-3.5 py-2 text-center text-[11.5px] leading-relaxed text-[#FFD279] shadow-sm sm:max-w-[520px]">
                    <Lock className="h-3 w-3 shrink-0" />
                    <span className="text-[#E9EDEF]/85">
                      الرسائل والمكالمات مشفّرة تماماً من طرف إلى طرف. لا يمكن لأحد خارج هذه الدردشة قراءتها أو الاستماع إليها.
                    </span>
                  </div>
                </div>

                {messages.length === 0 ? (
                  <div className="flex h-[65%] flex-col items-center justify-center text-center">
                    <div className="rounded-lg bg-[#182229] px-5 py-4 shadow-sm">
                      <p className="text-sm font-medium text-[#E9EDEF]">
                        {activePeer.isSelf
                          ? 'مساحة ملاحظاتك المشفّرة جاهزة'
                          : `ابدأ مراسلة ${activePeer.name} بسرية تامة`}
                      </p>
                      <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#8696A0]">
                        الرسائل والصور والتسجيلات الصوتية محمية بتشفير كامل بين الطرفين.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-4xl flex-col">
                    {messages.map((msg, idx) => {
                      const isMine = msg.senderHash === identity!.phoneHash;
                      const showingCipher = showCipherIds.has(msg.id);
                      const isActiveSearchMatch = activeSearchMsgId === msg.id;
                      const isActionTarget = actionMenuMsgId === msg.id;
                      const isPulsing = highlightPulse?.id === msg.id;
                      const isHighlighted = highlightedMsgId === msg.id || isActiveSearchMatch;
                      const activeHighlightQuery = inChatSearchOpen ? inChatSearchQuery : '';
                      const prevMsg = idx > 0 ? messages[idx - 1] : null;
                      const prevDay = prevMsg ? formatDayLabel(prevMsg.createdAtMs) : '';
                      const curDay = formatDayLabel(msg.createdAtMs);
                      const showDayHeader = curDay && curDay !== prevDay;
                      const isFirstInGroup =
                        !prevMsg || showDayHeader || prevMsg.senderHash !== msg.senderHash;
                      const isReadByPeer =
                        !msg.pending &&
                        (activePeer.isSelf || activePeer.peerLastReadMs >= msg.createdAtMs - 1500);
                      const isImageOnly =
                        (msg.msgType === 'image' || msg.msgType === 'video') &&
                        Boolean(msg.media) &&
                        !showingCipher;
                      const isStarred = starredItems.some(
                        (s) => s.convId === activeConv.id && s.msgId === msg.id,
                      );

                      const groupedReactions = msg.reactions
                        ? Array.from(
                            Object.entries(msg.reactions).reduce((acc, [hash, emoji]) => {
                              const prev = acc.get(emoji) ?? { count: 0, mine: false };
                              acc.set(emoji, {
                                count: prev.count + 1,
                                mine: prev.mine || hash === identity!.phoneHash,
                              });
                              return acc;
                            }, new Map<string, { count: number; mine: boolean }>()),
                          )
                        : [];

                      return (
                        <React.Fragment key={msg.id}>
                          {showDayHeader && (
                            <div className="my-3 flex justify-center">
                              <span className="rounded-lg bg-[#182229] px-3 py-1 text-[11.5px] font-medium text-[#8696A0] shadow-sm">
                                {curDay}
                              </span>
                            </div>
                          )}
                          <div
                            ref={(el) => {
                              msgRefs.current[msg.id] = el;
                            }}
                            aria-current={isActiveSearchMatch ? 'true' : undefined}
                            className={`relative -mx-3 flex flex-col rounded-lg px-3 py-[2px] transition-colors duration-300 sm:-mx-6 sm:px-6 ${
                              isMine ? 'items-start' : 'items-end'
                            } ${isFirstInGroup ? 'mt-2' : ''} ${
                              groupedReactions.length > 0 ? 'mb-2' : ''
                            } ${isActiveSearchMatch || isActionTarget ? 'wa-row-selected' : ''}`}
                          >
                            {isPulsing && (
                              <span
                                key={highlightPulse.seq}
                                aria-hidden="true"
                                className="wa-row-flash pointer-events-none absolute inset-0 rounded-lg"
                              />
                            )}
                            <div
                              onClick={() => setActionMenuMsgId(msg.id)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setActionMenuMsgId(msg.id);
                              }}
                              className={`wa-bubble-shadow group relative z-[1] max-w-[85%] cursor-pointer rounded-[8px] transition-shadow duration-300 sm:max-w-[68%] ${
                                isImageOnly ? 'p-[3px]' : 'px-2.5 pt-1.5 pb-1.5'
                              } ${
                                isMine
                                  ? `bg-[#005C4B] text-[#E9EDEF] ${isFirstInGroup ? 'rounded-tr-none' : ''}`
                                  : `bg-[#202C33] text-[#E9EDEF] ${isFirstInGroup ? 'rounded-tl-none' : ''}`
                              } ${isHighlighted || isActionTarget ? 'ring-2 ring-[#00A884]/85' : ''}`}
                            >
                              {/* Authentic WhatsApp RTL Speech Tail SVG */}
                              {isFirstInGroup && isMine && (
                                <svg
                                  viewBox="0 0 8 13"
                                  width="8"
                                  height="13"
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -right-[8px] top-0 fill-[#005C4B]"
                                >
                                  <path d="M5.188 1H0v11.193l6.467-8.625C7.526 2.156 6.958 1 5.188 1z" />
                                </svg>
                              )}
                              {isFirstInGroup && !isMine && (
                                <svg
                                  viewBox="0 0 8 13"
                                  width="8"
                                  height="13"
                                  aria-hidden="true"
                                  className="pointer-events-none absolute -left-[8px] top-0 fill-[#202C33]"
                                >
                                  <path d="M2.812 1H8v11.193L1.533 3.568C.474 2.156 1.042 1 2.812 1z" />
                                </svg>
                              )}

                              {/* Subtle desktop hover menu chevron */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActionMenuMsgId(msg.id);
                                }}
                                aria-label="خيارات الرسالة"
                                className={`absolute left-1 top-1 z-10 hidden h-6 w-6 items-center justify-center rounded-full opacity-0 transition-opacity group-hover:opacity-100 md:flex ${
                                  isMine
                                    ? 'bg-[#005C4B]/85 text-[#AEBAC1] hover:text-white'
                                    : 'bg-[#202C33]/85 text-[#8696A0] hover:text-white'
                                }`}
                              >
                                <ChevronDown className="h-4 w-4" />
                              </button>

                              {/* Forwarded label */}
                              {msg.forwarded && !showingCipher && (
                                <div
                                  className={`mb-1 flex items-center gap-1 text-[11.5px] italic text-white/60 ${
                                    isImageOnly ? 'px-2 pt-1' : ''
                                  }`}
                                >
                                  <Forward className="h-3.5 w-3.5" />
                                  <span>مُحوّلة</span>
                                </div>
                              )}

                              {/* Quoted reply block inside bubble */}
                              {msg.replyTo && !showingCipher && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleJumpToMessage(msg.replyTo!.id);
                                  }}
                                  className={`mb-1.5 block w-full rounded-[6px] border-r-[3.5px] bg-black/20 px-2.5 py-1.5 text-right transition-colors hover:bg-black/30 ${
                                    msg.replyTo.senderHash === identity!.phoneHash
                                      ? 'border-[#53BDEB]'
                                      : 'border-[#06CF9C]'
                                  }`}
                                >
                                  <div
                                    className={`truncate text-[12px] font-semibold leading-tight ${
                                      msg.replyTo.senderHash === identity!.phoneHash
                                        ? 'text-[#53BDEB]'
                                        : 'text-[#06CF9C]'
                                    }`}
                                  >
                                    {msg.replyTo.senderHash === identity!.phoneHash
                                      ? 'أنت'
                                      : msg.replyTo.senderName}
                                  </div>
                                  <div className="mt-0.5 truncate text-[12px] text-[#E9EDEF]/75">
                                    {msg.replyTo.preview}
                                  </div>
                                </button>
                              )}

                              {showingCipher ? (
                                <div
                                  dir="ltr"
                                  className="space-y-1 break-all font-mono text-[11px] text-[#06CF9C]"
                                >
                                  <div>
                                    CT ({msg.msgType}): {msg.ciphertext.slice(0, 180)}
                                    {msg.ciphertext.length > 180 ? '…' : ''}
                                  </div>
                                  <div className="text-[#8696A0]">IV: {msg.iv}</div>
                                </div>
                              ) : msg.failedToDecrypt ? (
                                <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#F15C6D]">
                                  {msg.text}
                                </p>
                              ) : msg.msgType === 'image' && msg.media ? (
                                <div>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setLightboxImage({
                                        url: msg.media!.url,
                                        mime: msg.media!.mime,
                                        caption: msg.caption,
                                      });
                                    }}
                                    className="block overflow-hidden rounded-[6px] bg-black/25"
                                  >
                                    <img
                                      src={msg.media.url}
                                      alt={msg.caption || 'صورة مشفّرة'}
                                      className="max-h-80 w-auto max-w-[260px] object-cover sm:max-w-[320px]"
                                    />
                                  </button>
                                  {msg.caption && (
                                    <p
                                      className={`whitespace-pre-wrap break-words px-2 pt-1.5 leading-relaxed ${msgFontSizeClass}`}
                                    >
                                      {renderHighlightedText(
                                        msg.caption,
                                        activeHighlightQuery,
                                        isActiveSearchMatch,
                                      )}
                                    </p>
                                  )}
                                </div>
                              ) : msg.msgType === 'video' && msg.media ? (
                                <div>
                                  <VideoMessagePlayer
                                    thumbUrl={msg.media.thumbUrl}
                                    durationSec={msg.media.durationSec}
                                    caption={msg.caption}
                                    onOpen={() =>
                                      setLightboxVideo({
                                        url: msg.media!.url,
                                        mime: msg.media!.mime,
                                        caption: msg.caption,
                                      })
                                    }
                                  />
                                  {msg.caption && (
                                    <p
                                      className={`whitespace-pre-wrap break-words px-2 pt-1.5 leading-relaxed ${msgFontSizeClass}`}
                                    >
                                      {renderHighlightedText(
                                        msg.caption,
                                        activeHighlightQuery,
                                        isActiveSearchMatch,
                                      )}
                                    </p>
                                  )}
                                </div>
                              ) : msg.msgType === 'file' && msg.media ? (
                                <div>
                                  <FileMessageCard
                                    fileName={msg.media.fileName || 'مستند'}
                                    mime={msg.media.mime}
                                    sizeBytes={msg.media.sizeBytes}
                                    isMine={isMine}
                                    downloading={Boolean(downloadingFileMap[msg.id])}
                                    downloadPct={
                                      typeof downloadingFileMap[msg.id] === 'number'
                                        ? (downloadingFileMap[msg.id] as number)
                                        : undefined
                                    }
                                    onDownload={() => void handleDownloadMessage(msg)}
                                  />
                                  {msg.caption && (
                                    <p
                                      className={`whitespace-pre-wrap break-words px-1 pt-1.5 leading-relaxed ${msgFontSizeClass}`}
                                    >
                                      {renderHighlightedText(
                                        msg.caption,
                                        activeHighlightQuery,
                                        isActiveSearchMatch,
                                      )}
                                    </p>
                                  )}
                                </div>
                              ) : msg.msgType === 'audio' && msg.media ? (
                                <div onClick={(e) => e.stopPropagation()} className="py-0.5">
                                  <VoiceNotePlayer
                                    src={msg.media.url}
                                    durationSec={msg.media.durationSec}
                                    isMine={isMine}
                                    onDownload={() => void handleDownloadMessage(msg)}
                                  />
                                </div>
                              ) : (
                                <p
                                  className={`whitespace-pre-wrap break-words pl-1 leading-[1.45] ${msgFontSizeClass}`}
                                >
                                  {renderHighlightedText(
                                    msg.text,
                                    activeHighlightQuery,
                                    isActiveSearchMatch,
                                  )}
                                </p>
                              )}

                              {/* Timestamp + star + edited + authentic WhatsApp checkmarks */}
                              <div
                                className={`mt-0.5 flex items-center justify-end gap-2 text-[10.5px] leading-none ${
                                  isImageOnly ? 'px-2 pb-1 pt-0.5' : ''
                                } ${isMine ? 'text-white/60' : 'text-[#8696A0]'}`}
                              >
                                {uiSettings.showCipherInspectButton && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleCipherPreview(msg.id);
                                    }}
                                    title={showingCipher ? 'عرض المحتوى المفكوك' : 'عرض النص المشفّر المخزّن'}
                                    aria-label={showingCipher ? 'عرض المحتوى المفكوك' : 'عرض النص المشفّر'}
                                    className="rounded p-0.5 transition-colors hover:text-[#E9EDEF]"
                                  >
                                    {showingCipher ? (
                                      <EyeOff className="h-3 w-3" />
                                    ) : (
                                      <Eye className="h-3 w-3" />
                                    )}
                                  </button>
                                )}
                                <div className="flex items-center gap-1">
                                  {isStarred && (
                                    <Star
                                      aria-label="رسالة مميزة بنجمة"
                                      className="h-2.5 w-2.5 fill-current opacity-85"
                                    />
                                  )}
                                  {msg.editedAtMs && (
                                    <span className="text-[10px] opacity-80">مُعدّلة</span>
                                  )}
                                  <span className="tabular-nums">
                                    {formatTimeArabic(msg.createdAtMs)}
                                  </span>
                                  {isMine &&
                                    (msg.pending ? (
                                      <Clock className="h-3 w-3 text-white/55" aria-label="جارٍ الإرسال" />
                                    ) : isReadByPeer ? (
                                      <CheckCheck
                                        className="h-[15px] w-[15px] text-[#53BDEB]"
                                        aria-label="تمت القراءة"
                                      />
                                    ) : (
                                      <Check
                                        className="h-[14px] w-[14px] text-white/60"
                                        aria-label="تم الإرسال"
                                      />
                                    ))}
                                </div>
                              </div>
                            </div>

                            {/* WhatsApp-style reaction pills tucked snugly below the bubble */}
                            {groupedReactions.length > 0 && (
                              <div className="-mt-1.5 z-10 flex flex-wrap items-center gap-1 px-2">
                                {groupedReactions.map(([emoji, info]) => (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => void handleToggleReaction(msg, emoji)}
                                    aria-label={`تفاعل ${emoji}`}
                                    className={`flex h-6 items-center gap-1 rounded-full border px-2 text-xs shadow-md transition-transform active:scale-95 ${
                                      info.mine
                                        ? 'border-[#00A884] bg-[#0A332C] text-[#E9EDEF]'
                                        : 'border-[#2F3E46] bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]'
                                    }`}
                                  >
                                    <span className="leading-none">{emoji}</span>
                                    {info.count > 1 && (
                                      <span className="font-mono text-[10.5px] text-[#8696A0] tabular-nums">
                                        {info.count}
                                      </span>
                                    )}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                    <div ref={endRef} />
                  </div>
                )}
              </div>

              {/* Authentic WhatsApp circular scroll-to-bottom FAB */}
              {newIncomingBelow > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    endRef.current?.scrollIntoView({ behavior: 'smooth' });
                    setNewIncomingBelow(0);
                  }}
                  aria-label="الانتقال لآخر رسالة"
                  className="absolute bottom-4 left-5 z-20 flex h-10 w-10 items-center justify-center rounded-full border border-[#2F3E46] bg-[#202C33] text-[#AEBAC1] shadow-lg transition-colors hover:bg-[#2A3942]"
                >
                  <ArrowDown className="h-5 w-5" />
                  <span className="absolute -top-2 -right-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#00A884] px-1 font-mono text-[10.5px] font-bold text-[#111B21] tabular-nums">
                    {newIncomingBelow}
                  </span>
                </button>
              )}
            </div>

            {/* Pending encrypted image preview strip */}
            {pendingImage && (
              <div className="border-t border-[#222E35] bg-[#202C33] px-4 py-3 sm:px-6">
                <div className="mx-auto flex max-w-4xl items-center gap-3">
                  <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-[#2F3E46] bg-black/40">
                    <img
                      src={pendingImage.previewUrl}
                      alt="معاينة الصورة"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <input
                    type="text"
                    maxLength={240}
                    value={imageCaption}
                    onChange={(e) => setImageCaption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSendPendingImage();
                      }
                    }}
                    placeholder="إضافة تعليق للصورة..."
                    className="h-10 flex-1 rounded-lg bg-[#2A3942] px-3.5 text-sm text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={sending || !convKey}
                    onClick={() => void handleSendPendingImage()}
                    aria-label="إرسال الصورة المشفّرة"
                    className="flex h-10 items-center justify-center rounded-full bg-[#00A884] px-4 text-xs font-semibold text-[#111B21] hover:bg-[#06CF9C] disabled:opacity-40 whitespace-nowrap"
                  >
                    {sending ? 'جارٍ الإرسال...' : 'إرسال'}
                  </button>
                  <button
                    type="button"
                    onClick={clearPendingImage}
                    aria-label="إلغاء الصورة"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#F15C6D]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* WhatsApp-style Quoted Reply strip above composer */}
            {replyTo && (
              <div className="border-t border-[#222E35] bg-[#202C33] px-4 py-2 sm:px-6">
                <div className="mx-auto flex max-w-4xl items-center gap-2.5">
                  <div
                    className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border-r-[4px] bg-[#182229] px-3 py-2 ${
                      replyTo.senderHash === identity?.phoneHash
                        ? 'border-[#53BDEB]'
                        : 'border-[#06CF9C]'
                    }`}
                  >
                    <Reply
                      className={`h-4 w-4 shrink-0 ${
                        replyTo.senderHash === identity?.phoneHash
                          ? 'text-[#53BDEB]'
                          : 'text-[#06CF9C]'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-[12px] font-semibold ${
                          replyTo.senderHash === identity?.phoneHash
                            ? 'text-[#53BDEB]'
                            : 'text-[#06CF9C]'
                        }`}
                      >
                        {replyTo.senderName}
                      </div>
                      <div className="truncate text-xs text-[#AEBAC1]">{replyTo.preview}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyTo(null)}
                    aria-label="إلغاء الرد"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Video compression progress bar */}
            {preparingVideo && videoProgress && (
              <div className="border-t border-[#222E35] bg-[#202C33] px-4 py-2.5 sm:px-6">
                <div className="mx-auto max-w-4xl">
                  <div className="flex items-center justify-between text-xs text-[#E9EDEF]">
                    <span>{videoProgress.label}</span>
                    <span className="font-mono text-[#00A884] tabular-nums">{videoProgress.pct}%</span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#111B21]">
                    <div
                      className="h-full rounded-full bg-[#00A884] transition-all duration-200"
                      style={{ width: `${videoProgress.pct}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Pending encrypted video preview strip */}
            {pendingVideo && (
              <div className="border-t border-[#222E35] bg-[#202C33] px-4 py-3 sm:px-6">
                <div className="mx-auto flex max-w-4xl items-center gap-3">
                  <div className="relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-[#2F3E46] bg-black">
                    {pendingVideo.thumbUrl ? (
                      <img
                        src={pendingVideo.thumbUrl}
                        alt="معاينة الفيديو"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[#8696A0]">
                        <Film className="h-5 w-5" />
                      </div>
                    )}
                    <span
                      dir="ltr"
                      className="absolute bottom-0.5 right-0.5 rounded bg-black/75 px-1 font-mono text-[9px] text-white tabular-nums"
                    >
                      {formatMediaDuration(pendingVideo.durationSec)}
                    </span>
                  </div>
                  <input
                    type="text"
                    maxLength={240}
                    value={videoCaption}
                    onChange={(e) => setVideoCaption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSendPendingVideo();
                      }
                    }}
                    placeholder="إضافة تعليق للفيديو..."
                    className="h-10 flex-1 rounded-lg bg-[#2A3942] px-3.5 text-sm text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={sending || !convKey}
                    onClick={() => void handleSendPendingVideo()}
                    aria-label="إرسال الفيديو المشفّر"
                    className="flex h-10 items-center justify-center rounded-full bg-[#00A884] px-4 text-xs font-semibold text-[#111B21] hover:bg-[#06CF9C] disabled:opacity-40 whitespace-nowrap"
                  >
                    {sending ? 'جارٍ الإرسال...' : 'إرسال'}
                  </button>
                  <button
                    type="button"
                    onClick={clearPendingVideo}
                    aria-label="إلغاء الفيديو"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#F15C6D]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Pending encrypted document preview strip */}
            {pendingFile && (
              <div className="border-t border-[#222E35] bg-[#202C33] px-4 py-2.5 sm:px-6">
                <div className="mx-auto flex max-w-4xl flex-col gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#7F66FF]/20 text-[#B3A4FF]">
                      <FileText className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div dir="auto" className="truncate text-xs font-medium text-[#E9EDEF]">
                        {pendingFile.fileName}
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#8696A0] tabular-nums">
                        {formatFileSize(pendingFile.sizeBytes)}
                        {pendingFile.chunked ? ' • سيُقسّم ويُشفّر تلقائياً' : ' • تشفير مباشر'}
                      </div>
                    </div>
                    <input
                      type="text"
                      maxLength={240}
                      value={fileCaption}
                      onChange={(e) => setFileCaption(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSendPendingFile();
                        }
                      }}
                      placeholder="تعليق (اختياري)..."
                      className="hidden h-9 w-44 rounded-lg bg-[#2A3942] px-3 text-xs text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none sm:block"
                    />
                    <button
                      type="button"
                      disabled={sending || !convKey}
                      onClick={() => void handleSendPendingFile()}
                      aria-label="إرسال المستند المشفّر"
                      className="flex h-10 items-center justify-center rounded-full bg-[#00A884] px-4 text-xs font-semibold text-[#111B21] hover:bg-[#06CF9C] disabled:opacity-40 whitespace-nowrap"
                    >
                      {sending ? 'جارٍ الإرسال...' : 'إرسال'}
                    </button>
                    <button
                      type="button"
                      disabled={sending}
                      onClick={clearPendingFile}
                      aria-label="إلغاء المستند"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#F15C6D] disabled:opacity-40"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  {fileUploadProgress && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[#AEBFC9]">
                        <span>{fileUploadProgress.label}</span>
                        <span className="font-mono text-[#00A884] tabular-nums">{fileUploadProgress.pct}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[#111B21]">
                        <div
                          className="h-full rounded-full bg-[#00A884] transition-all duration-150"
                          style={{ width: `${fileUploadProgress.pct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Edit Message Banner */}
            {editingMsg && (
              <div className="border-t border-[#222E35] bg-[#202C33] px-4 py-2 sm:px-6">
                <div className="mx-auto flex max-w-4xl items-center gap-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg border-r-[4px] border-[#00A884] bg-[#182229] px-3 py-2">
                    <Pencil className="h-4 w-4 shrink-0 text-[#00A884]" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-semibold text-[#00A884]">تعديل الرسالة</div>
                      <div className="truncate text-xs text-[#AEBAC1]">{editingMsg.text}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg(null);
                      setDraft('');
                    }}
                    aria-label="إلغاء التعديل"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* WhatsApp Dark Mode Composer with Emoji Picker & Attachment Menu */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="relative z-10 shrink-0 bg-[#202C33] px-3 py-2.5 sm:px-4"
            >
              {emojiPickerOpen && (
                <EmojiPicker
                  onClose={() => setEmojiPickerOpen(false)}
                  onSelect={(emoji) => {
                    setDraft((prev) => `${prev}${emoji}`);
                    composerInputRef.current?.focus();
                  }}
                />
              )}
              {attachMenuOpen && (
                <AttachmentMenu
                  onClose={() => setAttachMenuOpen(false)}
                  onPickImage={() => fileInputRef.current?.click()}
                  onPickVideo={() => videoInputRef.current?.click()}
                  onPickDocument={() => docInputRef.current?.click()}
                  onStartVoice={() => void handleStartVoiceRecord()}
                />
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={(e) => void handleImageFileSelected(e)}
                className="hidden"
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/ogg"
                onChange={(e) => void handleVideoFileSelected(e)}
                className="hidden"
              />
              <input
                ref={docInputRef}
                type="file"
                onChange={handleDocumentFileSelected}
                className="hidden"
              />

              {isRecording ? (
                <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 rounded-lg bg-[#2A3942] px-4 py-2">
                  <div className="flex items-center gap-2.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#F15C6D] animate-pulse" />
                    <span className="font-mono text-sm text-[#E9EDEF] tabular-nums">
                      {formatMediaDuration(recordingSec)}
                    </span>
                    <span className="text-[11px] text-[#8696A0]">
                      / {formatMediaDuration(APP_LIMITS.maxAudioDurationSec)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCancelVoice}
                      aria-label="إلغاء التسجيل"
                      className="flex h-9 items-center gap-1 rounded-full bg-[#202C33] px-3 text-xs text-[#AEBAC1] hover:text-[#F15C6D]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>إلغاء</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleStopAndSendVoice}
                      aria-label="إرسال التسجيل الصوتي"
                      className="flex h-9 items-center gap-1.5 rounded-full bg-[#00A884] px-3.5 text-xs font-semibold text-[#111B21] hover:bg-[#06CF9C]"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      <span>إرسال</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mx-auto flex max-w-4xl items-end gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    disabled={!convKey || sending}
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setEmojiPickerOpen((v) => !v);
                    }}
                    title="رموز تعبيرية"
                    aria-label="رموز تعبيرية"
                    className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/[0.06] disabled:opacity-40 ${
                      emojiPickerOpen ? 'text-[#00A884]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                    }`}
                  >
                    <Smile className="h-[22px] w-[22px]" />
                  </button>
                  <button
                    type="button"
                    disabled={!convKey || sending || preparingImage || preparingVideo}
                    onClick={() => {
                      setEmojiPickerOpen(false);
                      setAttachMenuOpen((v) => !v);
                    }}
                    title="إرفاق صورة أو فيديو أو صوت"
                    aria-label="إرفاق ملف"
                    className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-white/[0.06] disabled:opacity-40 ${
                      attachMenuOpen ? 'text-[#00A884]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                    }`}
                  >
                    <Paperclip className="h-[21px] w-[21px]" />
                  </button>
                  <textarea
                    ref={composerInputRef}
                    rows={1}
                    maxLength={APP_LIMITS.maxPlaintextLength}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (e.target.value.trim() && !editingMsg) notifyTyping();
                    }}
                    onKeyDown={(e) => {
                      if (uiSettings.sendOnEnter && e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={
                      preparingImage
                        ? 'جارٍ ضغط الصورة...'
                        : preparingVideo
                          ? 'جارٍ تجهيز الفيديو...'
                          : editingMsg
                            ? 'عدّل الرسالة...'
                            : 'اكتب رسالة'
                    }
                    className="max-h-32 min-h-[42px] flex-1 resize-none rounded-lg bg-[#2A3942] px-4 py-2.5 text-[14.5px] leading-[1.35] text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none"
                  />
                  {draft.trim() ? (
                    <button
                      type="submit"
                      disabled={!convKey || sending}
                      aria-label={editingMsg ? 'حفظ التعديل' : 'إرسال'}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#00A884] text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-40"
                    >
                      {editingMsg ? (
                        <Check className="h-[20px] w-[20px] stroke-[2.5]" />
                      ) : (
                        <Send className="h-[19px] w-[19px] rotate-180" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!convKey || sending}
                      onClick={() => void handleStartVoiceRecord()}
                      title="تسجيل رسالة صوتية مشفّرة"
                      aria-label="تسجيل رسالة صوتية"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#00A884] text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-40"
                    >
                      <Mic className="h-[20px] w-[20px]" />
                    </button>
                  )}
                </div>
              )}
            </form>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center border-b-[6px] border-[#00A884] bg-[#222E35] p-8 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#00A884]/15 text-[#00A884]">
              <MessageSquare className="h-9 w-9" />
            </div>
            <h2 className="mt-5 text-2xl font-light text-[#E9EDEF]">ابدأ المحادثة</h2>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#8696A0]">
              اختر محادثة من القائمة الجانبية أو اضغط على زر + لإضافة رقم هاتف جديد ومراسلته بسرية تامة.
            </p>
            <div className="mt-10 flex items-center gap-1.5 text-xs text-[#667781]">
              <Lock className="h-3 w-3" />
              <span>مشفّرة تماماً بين الطرفين</span>
            </div>
          </div>
        )}
      </main>

      {/* New Conversation Modal with Automatic Phone Registration Detection */}
      {newChatOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs animate-view-in">
          <div className="w-full max-w-md rounded-2xl border border-[#2F3E46] bg-[#202C33] p-5 shadow-2xl shadow-black/70">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#E9EDEF]">مراسلة عبر رقم الهاتف</h2>
              <button
                type="button"
                onClick={() => setNewChatOpen(false)}
                aria-label="إغلاق"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#8696A0]">
              اكتب رقم الهاتف وسيكتشف التطبيق تلقائياً إن كان مسجلاً بالفعل (عبر بصمة مشفّرة SHA-256).
            </p>

            <div className="mt-4">
              <PhoneNumberInput
                id="search-phone"
                dialCode={peerDial}
                localNumber={peerLocalPhone}
                onDialCodeChange={setPeerDial}
                onLocalNumberChange={setPeerLocalPhone}
              />
            </div>

            {checkingPeer && (
              <div className="mt-3 text-xs text-[#8696A0]">جارٍ التحقق من تسجيل الرقم...</div>
            )}

            {!checkingPeer && peerStatus.state === 'not_found' && (
              <div className="mt-3 rounded-lg border border-[#F15C6D]/40 bg-[#F15C6D]/10 px-3.5 py-2.5 text-xs text-[#F15C6D]">
                الرقم{' '}
                <span dir="ltr" className="font-mono tabular-nums">
                  {formatPhoneDisplay(peerStatus.e164)}
                </span>{' '}
                غير مسجّل في التطبيق بعد.
              </div>
            )}

            {!checkingPeer && peerStatus.state === 'error' && (
              <div className="mt-3 rounded-lg border border-[#F15C6D]/40 bg-[#F15C6D]/10 px-3.5 py-2.5 text-xs text-[#F15C6D]">
                {peerStatus.message}
              </div>
            )}

            {!checkingPeer && peerStatus.state === 'found' && (
              <div className="mt-4 rounded-xl border border-[#00A884]/35 bg-[#111B21] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-[#E9EDEF]">
                    {peerStatus.account.displayName}
                  </div>
                  <span className="text-xs font-medium text-[#00A884]">مسجّل بالفعل</span>
                </div>
                <div dir="ltr" className="mt-1 text-right font-mono text-xs text-[#8696A0] tabular-nums">
                  {formatPhoneDisplay(peerStatus.e164)}
                </div>
                <div dir="ltr" className="mt-2 text-right font-mono text-[11px] text-[#06CF9C] tabular-nums">
                  {peerStatus.account.keyFingerprint}
                </div>
                {(savedFeedback ||
                  savedContacts.some((c) => c.phoneHash === peerStatus.account.phoneHash)) && (
                  <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[#00A884]">
                    <Check className="h-3.5 w-3.5" />
                    <span>محفوظ في جهات الاتصال</span>
                  </div>
                )}
                <div className="mt-3.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleStartConversation()}
                    className="flex h-10 flex-1 items-center justify-center rounded-full bg-[#00A884] text-xs font-semibold text-[#111B21] transition-colors hover:bg-[#06CF9C]"
                  >
                    مراسلة الآن
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveContactOnly}
                    className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[#2A3942] px-4 text-xs font-medium text-[#E9EDEF] transition-colors hover:bg-[#364751] whitespace-nowrap"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    <span>حفظ</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Safety Number Modal */}
      {verifyOpen && activePeer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs animate-view-in">
          <div className="w-full max-w-sm rounded-2xl border border-[#2F3E46] bg-[#202C33] p-5 text-center shadow-2xl shadow-black/70">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#00A884]/15 text-[#00A884]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <h2 className="mt-3 text-base font-semibold text-[#E9EDEF]">رقم الأمان للتحقق</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[#8696A0]">
              قارن هذا الرقم مع الطرف الآخر للتأكد من عدم وجود اعتراض للمفاتيح (ECDH P-256).
            </p>
            <div
              dir="ltr"
              className="mt-4 rounded-xl border border-[#222E35] bg-[#111B21] px-4 py-4 font-mono text-base tracking-[0.18em] text-[#06CF9C] tabular-nums"
            >
              {safetyNumber}
            </div>
            <button
              type="button"
              onClick={() => setVerifyOpen(false)}
              className="mt-4 h-10 w-full rounded-full bg-[#00A884] text-xs font-semibold text-[#111B21] hover:bg-[#06CF9C]"
            >
              تم
            </button>
          </div>
        </div>
      )}

      {/* Confirm Clear Chat Modal */}
      {confirmClearOpen && activeConv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs animate-view-in">
          <div className="w-full max-w-sm rounded-2xl border border-[#2F3E46] bg-[#202C33] p-5 shadow-2xl shadow-black/70">
            <h2 className="text-base font-semibold text-[#E9EDEF]">مسح جميع رسائل المحادثة؟</h2>
            <p className="mt-2 text-xs leading-relaxed text-[#8696A0]">
              سيتم حذف الرسائل المشفّرة نهائياً من قاعدة البيانات ولا يمكن استرجاعها.
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  setConfirmClearOpen(false);
                  try {
                    await clearConversationMessages(activeConv.id);
                    setStarredItems(clearStarredForConversation(activeConv.id));
                  } catch (err) {
                    setChatError(
                      err instanceof Error ? err.message : 'تعذر مسح رسائل المحادثة.',
                    );
                  }
                }}
                className="h-10 flex-1 rounded-full bg-[#F15C6D] text-xs font-semibold text-[#111B21] hover:bg-[#ff6e7e]"
              >
                حذف الكل
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="h-10 flex-1 rounded-full bg-[#2A3942] text-xs font-medium text-[#E9EDEF] hover:bg-[#364751]"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Decrypted Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#0B141A]/95 p-4 backdrop-blur-xs animate-view-in"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="absolute left-4 right-4 top-4 flex items-center justify-between"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                void saveMediaFile(
                  { url: lightboxImage.url, mime: lightboxImage.mime },
                  inferDownloadFileName('image', lightboxImage.mime, undefined, Date.now()),
                ).catch(() => setChatError('تعذر حفظ الصورة.'));
              }}
              className="flex h-10 items-center gap-1.5 rounded-full bg-[#202C33] px-4 text-xs font-medium text-[#E9EDEF] hover:bg-[#2A3942]"
            >
              <Download className="h-4 w-4" />
              <span>حفظ</span>
            </button>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              aria-label="إغلاق الصورة"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <img
            src={lightboxImage.url}
            alt={lightboxImage.caption || 'صورة مشفّرة'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82dvh] max-w-full rounded-lg object-contain"
          />
          {lightboxImage.caption && (
            <p
              onClick={(e) => e.stopPropagation()}
              className="mt-3 max-w-lg text-center text-sm text-[#E9EDEF]"
            >
              {lightboxImage.caption}
            </p>
          )}
        </div>
      )}

      {/* Fullscreen Decrypted Video Lightbox */}
      {lightboxVideo && (
        <div
          className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-[#0B141A]/95 p-4 backdrop-blur-xs animate-view-in"
          onClick={() => setLightboxVideo(null)}
        >
          <div
            className="absolute left-4 right-4 top-4 flex items-center justify-between"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                void saveMediaFile(
                  { url: lightboxVideo.url, mime: lightboxVideo.mime },
                  inferDownloadFileName('video', lightboxVideo.mime, undefined, Date.now()),
                ).catch(() => setChatError('تعذر حفظ الفيديو.'));
              }}
              className="flex h-10 items-center gap-1.5 rounded-full bg-[#202C33] px-4 text-xs font-medium text-[#E9EDEF] hover:bg-[#2A3942]"
            >
              <Download className="h-4 w-4" />
              <span>حفظ</span>
            </button>
            <button
              type="button"
              onClick={() => setLightboxVideo(null)}
              aria-label="إغلاق الفيديو"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33] text-[#E9EDEF] hover:bg-[#2A3942]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <video
            src={lightboxVideo.url}
            controls
            autoPlay
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-[82dvh] max-w-full rounded-lg bg-black shadow-2xl"
          />
          {lightboxVideo.caption && (
            <p
              onClick={(e) => e.stopPropagation()}
              className="mt-3 max-w-lg text-center text-sm text-[#E9EDEF]"
            >
              {lightboxVideo.caption}
            </p>
          )}
        </div>
      )}

      {/* Contact Info / Shared Media Gallery Drawer */}
      {contactInfoOpen && activeConv && activePeer && identity && (
        <ContactInfoDrawer
          peerName={activePeer.name}
          peerAvatar={
            peerLiveProfile?.phoneHash === activePeer.phoneHash
              ? peerLiveProfile.avatarDataUrl ?? activePeer.avatar
              : activePeer.avatar
          }
          peerAbout={
            peerLiveProfile?.phoneHash === activePeer.phoneHash
              ? peerLiveProfile.about ?? activePeer.about
              : activePeer.about
          }
          peerPhoneDisplay={activePeer.phoneDisplay}
          peerFingerprint={activePeer.fingerprint}
          presenceLabel={
            formatLastSeenArabic(
              peerLiveProfile?.phoneHash === activePeer.phoneHash
                ? peerLiveProfile.lastSeenAtMs
                : undefined,
            ).label
          }
          isOnline={
            formatLastSeenArabic(
              peerLiveProfile?.phoneHash === activePeer.phoneHash
                ? peerLiveProfile.lastSeenAtMs
                : undefined,
            ).online
          }
          isSelf={activePeer.isSelf}
          isPinned={pinnedIds.includes(activeConv.id)}
          isMuted={mutedIds.includes(activeConv.id)}
          isArchived={archivedIds.includes(activeConv.id)}
          hidePhoneInList={uiSettings.hidePhoneInList}
          messages={messages}
          starredCountInChat={starredItems.filter((s) => s.convId === activeConv.id).length}
          onClose={() => setContactInfoOpen(false)}
          onCallAudio={() => void call.startCall(activeConv, 'audio')}
          onCallVideo={() => void call.startCall(activeConv, 'video')}
          onOpenVerify={() => void handleOpenVerify()}
          onTogglePin={() => handleTogglePinChat(activeConv.id)}
          onToggleMute={() => handleToggleMuteChat(activeConv.id)}
          onToggleArchive={() => handleToggleArchiveChat(activeConv.id)}
          onClearChat={() => setConfirmClearOpen(true)}
          onOpenImage={(url, mime, caption) => setLightboxImage({ url, mime, caption })}
          onOpenVideo={(url, mime, caption) => setLightboxVideo({ url, mime, caption })}
          onDownloadMessage={(msg) => void handleDownloadMessage(msg)}
          onJumpToMessage={handleJumpToMessage}
          onOpenStarred={() => {
            setContactInfoOpen(false);
            setStarredOpen(true);
          }}
        />
      )}

      {/* Starred Messages Modal */}
      {starredOpen && (
        <StarredMessagesModal
          items={starredItems}
          onClose={() => setStarredOpen(false)}
          onUnstar={(convId, msgId) => setStarredItems(removeStarredForMessage(convId, msgId))}
          onJump={(record) => {
            setStarredOpen(false);
            if (activeConv?.id === record.convId) {
              handleJumpToMessage(record.msgId);
            } else if (conversations.some((c) => c.id === record.convId)) {
              pendingJumpRef.current = { convId: record.convId, msgId: record.msgId };
              setSelectedId(record.convId);
              setMobileShowChat(true);
            }
          }}
        />
      )}

      {/* WhatsApp-style Message Action Menu (Reactions / Reply / Edit / Star / Forward / Copy / Delete) */}
      {(() => {
        const activeActionMsg = actionMenuMsgId
          ? messages.find((m) => m.id === actionMenuMsgId) ?? null
          : null;
        if (!activeActionMsg || !identity || !activeConv) return null;
        const isStarred = starredItems.some(
          (s) => s.convId === activeConv.id && s.msgId === activeActionMsg.id,
        );
        const canEdit =
          activeActionMsg.msgType === 'text' &&
          activeActionMsg.senderHash === identity.phoneHash &&
          !activeActionMsg.pending &&
          !activeActionMsg.failedToDecrypt;
        return (
          <MessageActionMenu
            message={activeActionMsg}
            myPhoneHash={identity.phoneHash}
            isStarred={isStarred}
            canEdit={canEdit}
            showingCipher={showCipherIds.has(activeActionMsg.id)}
            showCipherOption={uiSettings.showCipherInspectButton}
            onClose={() => setActionMenuMsgId(null)}
            onReact={(emoji) => void handleToggleReaction(activeActionMsg, emoji)}
            onReply={() => handleStartReply(activeActionMsg)}
            onEdit={() => handleStartEdit(activeActionMsg)}
            onToggleStar={() => handleToggleStarMsg(activeActionMsg)}
            onForward={() => setForwardMsg(activeActionMsg)}
            onDownload={() => void handleDownloadMessage(activeActionMsg)}
            onCopy={() => void handleCopyMessage(activeActionMsg)}
            onToggleCipher={() => toggleCipherPreview(activeActionMsg.id)}
            onDelete={() => void handleDeleteMessage(activeActionMsg.id)}
          />
        );
      })()}

      {/* Forward Message Target Picker Modal */}
      {forwardMsg && (
        <ForwardMessageModal
          message={forwardMsg}
          targets={forwardTargets}
          hidePhoneInList={uiSettings.hidePhoneInList}
          sending={forwarding}
          onClose={() => setForwardMsg(null)}
          onConfirmForward={handleConfirmForward}
        />
      )}

      {/* Subtle transient confirmation toast */}
      {toastText && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-[65] -translate-x-1/2 rounded-full border border-[#2F3E46] bg-[#202C33]/95 px-4 py-2 text-xs font-medium text-[#E9EDEF] shadow-xl animate-view-in">
          {toastText}
        </div>
      )}

      {/* Direct Encrypted Voice & Video Call Overlay */}
      <CallOverlay
        phase={call.phase}
        callType={call.callType}
        peerName={call.peerName}
        peerAvatar={call.peerAvatar}
        peerPhoneDisplay={uiSettings.hidePhoneInList ? null : call.peerPhoneDisplay}
        safetyNumber={uiSettings.showSafetyNumberInCall ? call.safetyNumber : undefined}
        durationSec={call.durationSec}
        muted={call.muted}
        cameraOff={call.cameraOff}
        error={call.error}
        statusNote={call.statusNote}
        canRetryIce={call.canRetryIce}
        localStream={call.localStream}
        remoteStream={call.remoteStream}
        canSwitchCamera={call.canSwitchCamera}
        onAccept={() => void call.acceptIncomingCall()}
        onReject={call.rejectIncomingCall}
        onHangup={call.hangupCall}
        onRetryIce={call.retryConnection}
        onToggleMute={call.toggleMute}
        onToggleCamera={call.toggleCamera}
        onSwitchCamera={() => void call.switchCamera()}
      />
    </div>
  );
};
