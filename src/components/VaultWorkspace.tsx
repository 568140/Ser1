import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowDown,
  ArrowRight,
  Ban,
  BellOff,
  BookmarkPlus,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleDashed,
  Clock,
  Contact,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Film,
  Forward,
  ImagePlus,
  Images,
  Info,
  Lock,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  MoreVertical,
  Paperclip,
  Pause,
  Pencil,
  Phone,
  PhoneCall,
  Pin,
  Play,
  Radio,
  RefreshCw,
  Reply,
  RotateCcw,
  Search,
  Send,
  Settings,
  Share2,
  ShieldCheck,
  Smartphone,
  Smile,
  Square,
  Star,
  Trash2,
  UserPlus,
  Users,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import {
  computeSafetyNumber,
  decryptMessageText,
  deriveConversationKey,
  encryptMessageText,
} from '../crypto/e2ee';
import { fetchCallHistoryForConv } from '../services/callService';
import {
  createChannel,
  subscribeAllChannels,
  toggleFollowChannel,
} from '../services/channelService';
import {
  clearConversationMessages,
  deleteMessageForEveryone,
  deleteMessageForMe,
  editEncryptedMessage,
  fetchPhoneAccountByHash,
  generateDocId,
  lookupPhoneByE164,
  markAudioListened,
  markConversationDeliveredRemote,
  markConversationReadRemote,
  sendEncryptedMessage,
  setConversationBlocked,
  setConversationRecording,
  setConversationTyping,
  setMessageReactionEncrypted,
  startOrOpenConversation,
  subscribeMessages,
  subscribePhoneAccount,
  updatePinnedMessages,
} from '../services/firestoreService';
import {
  loadChannelsLocal,
  loadGroupsLocal,
  loadMessagesLocal,
  loadStatusSeenMapLocal,
  loadStatusesLocal,
  saveChannelsLocal,
  saveGroupsLocal,
  saveMessagesLocal,
  saveStatusSeenMapLocal,
  saveStatusesLocal,
  type LocalSyncState,
} from '../services/localDb';
import type { OutboxQueueRecord } from '../services/localStorageTypes';
import {
  getEncryptedChatMedia,
  saveEncryptedChatMedia,
  saveLocalAsset,
} from '../services/mediaStore';
import {
  dispatchOutboxItem,
  enqueueOutboxMessage,
  flushOutboxForAccount,
  listPendingOutboxForAccount,
  removeOutboxItem,
  subscribeOutboxChanges,
} from '../services/outboxService';
import { createGroup, joinGroupByInviteCode, subscribeMyGroups } from '../services/groupService';
import {
  formatMuteRemainingAr,
  isChatMutedNow,
  markConversationSeen,
  readArchivedConvIds,
  readChatWallpapersMap,
  readContactsSyncMeta,
  readGlobalWallpaper,
  readHiddenConvsMap,
  readLastPreviewsMap,
  readLastSeenMap,
  readLocalPhoneMap,
  readMutedConvIds,
  readMutedStatusAuthors,
  readMutedUntilMap,
  readPinnedConvIds,
  readSavedContacts,
  readSeenStatusIds,
  readStarredMsgIds,
  readStatusPrivacy,
  readUnregisteredContacts,
  mergeSeenStatusIds,
  rememberLocalPhone,
  removeSavedContact,
  resolveContactDisplayName,
  resolveWallpaperStyle,
  saveLastPreview,
  setChatMutedUntil,
  syncSavedContactsPublicProfiles,
  toggleMutedStatusAuthor,
  toggleSavedContactFavorite,
  toggleStarredMsgId,
  updateSavedContactLocalName,
  upsertSavedContact,
  writeArchivedConvIds,
  writeChatWallpaper,
  writeContactsSyncMeta,
  writeGlobalWallpaper,
  writeHiddenConvsMap,
  writeMutedConvIds,
  writePinnedConvIds,
  writeStatusPrivacy,
  DEFAULT_STATUS_PRIVACY,
  type MuteDurationOption,
} from '../services/localPrefs';
import {
  isNativeContactsSupported,
  pullAndMergeEncryptedContactsSnapshot,
  pushEncryptedContactsSnapshot,
  shareOrCopyInvite,
  subscribeEncryptedContactsSnapshot,
  syncDevicePhoneContacts,
} from '../services/contactsSyncService';
import { parseGroupMediaData } from '../utils/groupMedia';
import {
  canUserViewStatus,
  deleteStatusUpdate,
  getTrustedNowMs,
  isStatusExpired,
  subscribeActiveStatuses,
  subscribeMySeenStatusMap,
  syncServerTimeOffset,
} from '../services/statusService';
import {
  enqueueStatusPublish,
  flushPendingStatusReactions,
  flushPendingStatusViews,
  flushStatusOutbox,
  outboxItemToStatusDoc,
  queueStatusReaction,
  queueStatusView,
  removeStatusOutboxItem,
  retryStatusOutboxItem,
  subscribeStatusOutbox,
} from '../services/statusOutboxService';
import {
  base64ToBlobUrl,
  blobToBase64,
  compressImageForE2ee,
  formatFileSize,
  formatMediaDuration,
  normalizeWaveformBars,
  pickSupportedAudioMimeType,
  prepareDocumentForE2ee,
  prepareVideoForE2ee,
} from '../utils/media';
import { showPrivateNotification } from '../utils/notifications';
import {
  buildPushEventTag,
  buildPushMuteKey,
  parseNotificationOpenUrl,
  resolveNotificationDisplay,
  type PushNotificationOpenTarget,
} from '../services/pushContract';
import { subscribeForegroundPush } from '../services/pushNotificationService';
import { subscribeNativePushOpenTarget } from '../services/nativePushService';
import { subscribePushOpenTarget, syncPushPrefsToSW } from '../services/offlineWorker';
import {
  checkNativeMediaPermissions,
  isCapacitorAndroid,
  openNativeAppSettings,
  requestNativeCameraPermission,
  requestNativeMicrophonePermission,
} from '../services/nativeAndroidBridge';
import { PermissionRationaleModal } from './PermissionRationaleModal';
import { formatPhoneDisplay, normalizePhoneE164 } from '../utils/phone';
import { useDirectCall } from '../hooks/useDirectCall';
import { callTonePlayer } from '../utils/ringtone';
import { CallOverlay } from './CallOverlay';
import { CallsHistoryTab, type CallHistoryEntry } from './CallsHistoryTab';
import { ChannelPane } from './ChannelPane';
import { ChatInfoDrawer } from './ChatInfoDrawer';
import { CreateChannelModal } from './CreateChannelModal';
import { CreateGroupModal } from './CreateGroupModal';
import { EmojiPicker, type SelectedSticker } from './EmojiPicker';
import { ReplyQuoteCard } from './ReplyQuoteCard';
import { ForwardMessageModal, type ForwardTarget } from './ForwardMessageModal';
import { GroupChatPane } from './GroupChatPane';
import { MessageActionMenu } from './MessageActionMenu';
import { MessageInfoModal } from './MessageInfoModal';
import { PhoneNumberInput } from './PhoneNumberInput';
import { StatusTab } from './StatusTab';
import { StickerView } from './StickerView';
import { SwipeableMessageBubble } from './SwipeableMessageBubble';
import { VoiceNotePlayer } from './VoiceNotePlayer';
import { VoiceRecordButton } from './VoiceRecordButton';
import { WallpaperPickerModal } from './WallpaperPickerModal';
import {
  APP_LIMITS,
  type AlbumMediaItem,
  type AppUiSettings,
  type CachedLastPreview,
  type CallType,
  type ChannelDoc,
  type ChatWallpaperConfig,
  type CipherMessage,
  type ContactCardPayload,
  type DecodedAlbumItem,
  type EncryptedMediaPayload,
  type EncryptedTextPayload,
  type GroupDoc,
  type LocalIdentity,
  type LocationPayload,
  type MessageType,
  type PhoneAccountDoc,
  type PlainMessage,
  type ReplyQuote,
  type SavedContact,
  type StatusPrivacyConfig,
  type StatusUpdateDoc,
  type StickerPayload,
  type ThreadRecord,
  type UnregisteredPhoneContact,
} from '../types/appTypes';

interface VaultWorkspaceProps {
  identity: LocalIdentity | null;
  accountDoc: PhoneAccountDoc | null;
  myPrivateKey: CryptoKey | null;
  conversations: ThreadRecord[];
  conversationsSynced?: boolean;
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
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

interface PendingAttachment {
  kind: 'image' | 'album' | 'video' | 'file';
  mime?: string;
  base64?: string;
  width?: number;
  height?: number;
  fileName?: string;
  sizeBytes?: number;
  previewUrl?: string;
  items?: Array<{
    mime: string;
    base64: string;
    width: number;
    height: number;
    previewUrl: string;
    sizeBytes: number;
  }>;
}

interface FailedOutboxItem {
  id: string;
  convId: string;
  msgType: MessageType;
  text: string;
  payloadToEncrypt?: string;
  ciphertext?: string;
  iv?: string;
  createdAtMs: number;
  status: OutboxQueueRecord['status'];
  errorText: string;
}

function mapOutboxToFailedItem(q: OutboxQueueRecord): FailedOutboxItem {
  return {
    id: q.id,
    convId: q.convId,
    msgType: q.msgType,
    text: q.previewLabel,
    ciphertext: q.ciphertext,
    iv: q.iv,
    createdAtMs: q.createdAtMs,
    status: q.status,
    errorText:
      q.lastError ??
      (q.status === 'failed' ? 'تعذر الإرسال — حاول مجدداً.' : 'جارٍ الإرسال...'),
  };
}

function formatOutboxErrorLabel(raw: string): string {
  const text = (raw || '').trim();
  if (!text) return 'تعذر الإرسال — حاول مجدداً.';
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as { error?: string };
      const inner = (parsed.error ?? '').toLowerCase();
      if (inner.includes('permission-denied') || inner.includes('missing or insufficient permissions')) {
        return 'تم رفض الإرسال (تحقق من عدم الحظر أو صلاحيات الخادم).';
      }
      if (inner.includes('offline') || inner.includes('unavailable') || inner.includes('network')) {
        return 'تعذر الوصول للخادم — تحقق من الاتصال.';
      }
      if (inner.includes('resource-exhausted') || inner.includes('quota')) {
        return 'تم بلوغ حد الاستخدام مؤقتاً — حاول لاحقاً.';
      }
    } catch {
      // Fall through to generic text
    }
    return 'تعذر الإرسال — حاول مجدداً.';
  }
  return text.length > 90 ? `${text.slice(0, 90)}...` : text;
}

function buildForwardPreviewLabel(msg: PlainMessage): string {
  if (msg.msgType === 'location') return 'موقع جغرافي';
  if (msg.msgType === 'contact') return msg.contactCard?.displayName || 'جهة اتصال';
  if (msg.msgType === 'album') return 'ألبوم صور';
  if (msg.msgType === 'image') return 'صورة';
  if (msg.msgType === 'video') return 'فيديو';
  if (msg.msgType === 'audio') return 'رسالة صوتية';
  if (msg.msgType === 'file') return msg.media?.fileName || 'مستند';
  if (msg.msgType === 'sticker') return msg.sticker?.label || msg.sticker?.emoji || 'ملصق';
  return (msg.text || 'رسالة').slice(0, 140);
}

interface LightboxState {
  items: Array<{ url: string; mime: string; caption?: string }>;
  index: number;
}

type SidebarTab = 'chats' | 'status' | 'calls' | 'contacts';
type ChatFilter = 'all' | 'unread' | 'pinned' | 'groups';

function canViewPeerAvatar(
  peerAccount: PhoneAccountDoc | null | undefined,
  isSavedContact: boolean,
  isSelf = false,
): boolean {
  if (isSelf) return Boolean(peerAccount?.avatarDataUrl);
  if (!peerAccount?.avatarDataUrl) return false;
  const visibility = peerAccount.privacySettings?.avatar ?? 'everyone';
  if (visibility === 'nobody') return false;
  if (visibility === 'contacts') return isSavedContact;
  return true;
}

function canViewPeerLastSeen(
  peerAccount: PhoneAccountDoc | null | undefined,
  isSavedContact: boolean,
): boolean {
  if (!peerAccount) return false;
  const visibility = peerAccount.privacySettings?.lastSeen ?? 'everyone';
  if (visibility === 'nobody') return false;
  if (visibility === 'contacts') return isSavedContact;
  return true;
}

function getPeerInfo(
  conv: ThreadRecord,
  myPhoneHash: string,
  myPhoneE164: string,
  phoneMap: Record<string, string>,
  savedContactsByHash?: Map<string, SavedContact>,
  peerAccountsMap?: Record<string, PhoneAccountDoc>,
) {
  if (conv.isSelf) {
    return {
      phoneHash: myPhoneHash,
      name: 'ملاحظاتي المشفّرة',
      localName: null as string | null,
      publicName: null as string | null,
      isSavedLocally: false,
      phoneDisplay: formatPhoneDisplay(myPhoneE164),
      publicKey: conv.aPublicKey,
      fingerprint: conv.aFingerprint,
      myLastReadMs: conv.aLastReadAt?.toMillis?.() ?? 0,
      peerLastReadMs: Number.MAX_SAFE_INTEGER,
      peerLastDeliveredMs: Number.MAX_SAFE_INTEGER,
      peerTypingMs: 0,
      peerRecordingMs: 0,
      isSelf: true,
    };
  }
  const isMeA = conv.aPhoneHash === myPhoneHash;
  const phoneHash = isMeA ? conv.bPhoneHash : conv.aPhoneHash;
  const saved = savedContactsByHash?.get(phoneHash);
  const remoteAccount = peerAccountsMap?.[phoneHash];
  const cachedPhone = phoneMap[phoneHash] ?? saved?.e164;
  const phoneDisplay = cachedPhone ? formatPhoneDisplay(cachedPhone) : null;
  const convPublicName = isMeA ? conv.bName : conv.aName;
  const publicName =
    remoteAccount?.displayName?.trim() ||
    saved?.publicName?.trim() ||
    convPublicName?.trim() ||
    (!saved?.localName ? saved?.displayName?.trim() : undefined) ||
    null;
  const localName = saved?.localName?.trim() || null;
  const name = resolveContactDisplayName({
    localName,
    publicName,
    fallbackPublicName: convPublicName,
    phoneDisplay,
  });
  return {
    phoneHash,
    name,
    localName,
    publicName,
    isSavedLocally: Boolean(saved),
    phoneDisplay,
    publicKey: isMeA ? conv.bPublicKey : conv.aPublicKey,
    fingerprint: isMeA ? conv.bFingerprint : conv.aFingerprint,
    myLastReadMs: (isMeA ? conv.aLastReadAt : conv.bLastReadAt)?.toMillis?.() ?? 0,
    peerLastReadMs: (isMeA ? conv.bLastReadAt : conv.aLastReadAt)?.toMillis?.() ?? 0,
    peerLastDeliveredMs: (isMeA ? conv.bLastDeliveredAt : conv.aLastDeliveredAt)?.toMillis?.() ?? 0,
    peerTypingMs: (isMeA ? conv.bTypingAt : conv.aTypingAt)?.toMillis?.() ?? 0,
    peerRecordingMs: (isMeA ? conv.bRecordingAt : conv.aRecordingAt)?.toMillis?.() ?? 0,
    isSelf: false,
  };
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

function formatPresenceLabel(
  peerAccount: PhoneAccountDoc | null,
  nowMs: number,
  isSavedContact = false,
): string {
  if (!peerAccount) return 'تشفير تام بين الطرفين';
  if (!canViewPeerLastSeen(peerAccount, isSavedContact)) return 'تشفير تام بين الطرفين';
  const lastMs = peerAccount.lastActiveAt?.toMillis?.() ?? 0;
  if (peerAccount.isOnline && lastMs > 0 && nowMs - lastMs < 3 * 60 * 1000) {
    return 'متصل الآن';
  }
  if (!lastMs) return 'تشفير تام بين الطرفين';
  const diffMin = Math.floor((nowMs - lastMs) / 60000);
  if (diffMin < 1) return 'آخر ظهور الآن';
  if (diffMin < 60) return `آخر ظهور قبل ${diffMin} د`;
  const day = formatDayLabel(lastMs);
  const time = formatTimeArabic(lastMs);
  return day && time ? `آخر ظهور ${day} ${time}` : 'غير متصل';
}

function buildPreviewLabel(msg: PlainMessage): string {
  if (msg.deletedForEveryone) return 'تم حذف هذه الرسالة';
  if (msg.failedToDecrypt) return 'رسالة مشفّرة';
  switch (msg.msgType) {
    case 'image':
      return msg.caption ? `صورة: ${msg.caption}` : 'صورة';
    case 'album':
      return msg.caption ? `ألبوم: ${msg.caption}` : `ألبوم (${msg.album?.length ?? 0} صور)`;
    case 'audio':
      return 'رسالة صوتية';
    case 'video':
      return msg.caption ? `فيديو: ${msg.caption}` : 'مقطع فيديو';
    case 'file':
      return msg.media?.fileName ? `ملف: ${msg.media.fileName}` : 'مستند';
    case 'contact':
      return `جهة اتصال: ${msg.contactCard?.displayName ?? ''}`;
    case 'location':
      return 'موقع جغرافي';
    case 'sticker':
      return msg.sticker?.label ? `ملصق: ${msg.sticker.label}` : 'ملصق';
    default:
      return msg.text;
  }
}

const OP_CHIPS = ['÷', '×', '−', '+'];

export const VaultWorkspace: React.FC<VaultWorkspaceProps> = ({
  identity,
  accountDoc,
  myPrivateKey,
  conversations,
  conversationsSynced = true,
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
  onRegisterBackHandler,
}) => {
  const [actName, setActName] = useState('');
  const [actDial, setActDial] = useState('+967');
  const [actPhone, setActPhone] = useState('');
  const [actCode, setActCode] = useState('');
  const [localActError, setLocalActError] = useState<string | null>(null);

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

  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTickMs(Date.now()), 2000);
    return () => window.clearInterval(id);
  }, []);

  const [selectedId, setSelectedId] = useState<string | null>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768
      ? (conversations[0]?.id ?? null)
      : null,
  );
  const [mobileShowChat, setMobileShowChat] = useState(false);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('chats');
  const [chatFilter, setChatFilter] = useState<ChatFilter>('all');
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [phoneMap, setPhoneMap] = useState<Record<string, string>>(() => readLocalPhoneMap());
  const [savedContacts, setSavedContacts] = useState<SavedContact[]>(() => readSavedContacts());
  const [lastSeenMap, setLastSeenMap] = useState<Record<string, number>>(() => readLastSeenMap());
  const [pinnedConvIds, setPinnedConvIds] = useState<string[]>(() => readPinnedConvIds());
  const [archivedConvIds, setArchivedConvIds] = useState<string[]>(() => readArchivedConvIds());
  const [mutedConvIds, setMutedConvIds] = useState<string[]>(() => readMutedConvIds());
  const [mutedUntilMap, setMutedUntilMap] = useState<Record<string, number>>(() => readMutedUntilMap());
  const seenGroupMsgMsRef = useRef<Record<string, number> | null>(null);
  const notifiedDirectEventKeysRef = useRef<Set<string>>(new Set());
  const notifiedGroupEventKeysRef = useRef<Set<string>>(new Set());
  const notifiedForegroundPushIdsRef = useRef<Set<string>>(new Set());
  const [pendingOpenTarget, setPendingOpenTarget] = useState<PushNotificationOpenTarget | null>(
    () => {
      if (typeof window === 'undefined') return null;
      return parseNotificationOpenUrl(window.location.search);
    },
  );
  const [starredMsgIds, setStarredMsgIds] = useState<string[]>(() => readStarredMsgIds());
  const [hiddenConvsMap, setHiddenConvsMap] = useState<Record<string, number>>(() => readHiddenConvsMap());
  const [lastPreviewsMap, setLastPreviewsMap] = useState<Record<string, CachedLastPreview>>(() =>
    readLastPreviewsMap(),
  );

  const [contactsError, setContactsError] = useState<string | null>(null);
  const [contactsFilter, setContactsFilter] = useState<'all' | 'favorites' | 'invite'>('all');
  const [unregisteredContacts, setUnregisteredContacts] = useState<UnregisteredPhoneContact[]>(() =>
    readUnregisteredContacts(),
  );
  const [syncingContacts, setSyncingContacts] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{ done: number; total: number } | null>(null);
  const [contactsConsentOpen, setContactsConsentOpen] = useState(false);
  const [contactsPermDenied, setContactsPermDenied] = useState(false);
  const [mediaRationale, setMediaRationale] = useState<null | {
    kind: 'camera' | 'microphone' | 'camera_and_microphone';
    permanentlyDenied: boolean;
    onGranted: () => void;
  }>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
  );
  const pullRefreshStartYRef = useRef<number | null>(null);
  const [pullRefreshOffset, setPullRefreshOffset] = useState(0);
  const contactsCloudPushTimerRef = useRef<number | null>(null);
  const autoPhoneSyncedHashRef = useRef<string | null>(null);
  const [startingPeerHash, setStartingPeerHash] = useState<string | null>(null);
  const [peerAccount, setPeerAccount] = useState<PhoneAccountDoc | null>(null);
  const [peerAccountsMap, setPeerAccountsMap] = useState<Record<string, PhoneAccountDoc>>({});
  const fetchedPeerHashesRef = useRef<Set<string>>(new Set());
  const [globalWallpaper, setGlobalWallpaper] = useState<ChatWallpaperConfig>(() => readGlobalWallpaper());
  const [chatWallpapersMap, setChatWallpapersMap] = useState<Record<string, ChatWallpaperConfig>>(() =>
    readChatWallpapersMap(),
  );
  const [wallpaperModalTarget, setWallpaperModalTarget] = useState<null | {
    kind: 'chat' | 'group';
    id: string;
    title: string;
  }>(null);
  const [chatInfoOpen, setChatInfoOpen] = useState(false);
  const [infoModalMsg, setInfoModalMsg] = useState<PlainMessage | null>(null);
  const [contactShareOpen, setContactShareOpen] = useState(false);

  // Status updates, Groups & Channels
  const [statuses, setStatuses] = useState<StatusUpdateDoc[]>([]);
  const [statusOutboxItems, setStatusOutboxItems] = useState<StatusUpdateDoc[]>([]);
  const [serverSeenStatusIds, setServerSeenStatusIds] = useState<string[]>([]);
  const [mutedStatusAuthors, setMutedStatusAuthors] = useState<string[]>([]);
  const [statusPrivacy, setStatusPrivacy] = useState<StatusPrivacyConfig>(() => ({
    ...DEFAULT_STATUS_PRIVACY,
    excludedHashes: [],
    includedHashes: [],
  }));
  const [statusesSync, setStatusesSync] = useState<{ state: LocalSyncState; lastSyncedAtMs: number }>({
    state: 'local',
    lastSyncedAtMs: 0,
  });
  const [groups, setGroups] = useState<GroupDoc[]>([]);
  const [groupsSync, setGroupsSync] = useState<{ state: LocalSyncState; lastSyncedAtMs: number }>({
    state: 'local',
    lastSyncedAtMs: 0,
  });
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [channels, setChannels] = useState<ChannelDoc[]>([]);
  const [channelsSync, setChannelsSync] = useState<{ state: LocalSyncState; lastSyncedAtMs: number }>({
    state: 'local',
    lastSyncedAtMs: 0,
  });
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [createChannelOpen, setCreateChannelOpen] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);

  // Calls history
  const [callHistory, setCallHistory] = useState<CallHistoryEntry[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(false);

  // Messages
  const [rawMessages, setRawMessages] = useState<CipherMessage[]>([]);
  const [messages, setMessages] = useState<PlainMessage[]>([]);
  const [failedOutbox, setFailedOutbox] = useState<FailedOutboxItem[]>([]);
  const [convKey, setConvKey] = useState<CryptoKey | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingPhase, setSendingPhase] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [showCipherIds, setShowCipherIds] = useState<Set<string>>(new Set());
  const [unreadDividerAfterMs, setUnreadDividerAfterMs] = useState(0);

  // In-chat search & pinned cycling
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatQuery, setInChatQuery] = useState('');
  const [inChatMatchIdx, setInChatMatchIdx] = useState(0);
  const [pinnedCycleIdx, setPinnedCycleIdx] = useState(0);

  // Actions / Emoji / Multi-select
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [actionMenuMsgId, setActionMenuMsgId] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyQuote | null>(null);
  const [editingMsg, setEditingMsg] = useState<PlainMessage | null>(null);
  const [forwardMsg, setForwardMsg] = useState<PlainMessage | null>(null);
  const [bulkForwardMsgs, setBulkForwardMsgs] = useState<PlainMessage[] | null>(null);
  const [forwarding, setForwarding] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);
  const lastTapRef = useRef<{ id: string; at: number } | null>(null);

  const lastTypingSentRef = useRef(0);
  const typingClearTimerRef = useRef<number | null>(null);

  const [newIncomingBelow, setNewIncomingBelow] = useState(0);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const prevMsgCountRef = useRef(0);
  const mediaUrlCacheRef = useRef<Map<string, { sig: string; url: string }>>(new Map());
  const albumUrlCacheRef = useRef<Map<string, { sig: string; urls: string[] }>>(new Map());
  const lastRemoteReadMarkedRef = useRef<Record<string, number>>({});
  const lastRemoteDeliveredMarkedRef = useRef<Record<string, number>>({});
  const seenConvMsgMsRef = useRef<Record<string, number> | null>(null);

  useEffect(() => {
    const accountHash = identity?.phoneHash;
    setSavedContacts(readSavedContacts(accountHash));
    setUnregisteredContacts(readUnregisteredContacts(accountHash));
    setContactsFilter('all');
    setContactsError(null);
    setSyncProgress(null);
    setPhoneMap(readLocalPhoneMap(accountHash));
    setPeerAccountsMap({});
    fetchedPeerHashesRef.current.clear();
    autoPhoneSyncedHashRef.current = null;
    return () => {
      if (contactsCloudPushTimerRef.current !== null) {
        window.clearTimeout(contactsCloudPushTimerRef.current);
        contactsCloudPushTimerRef.current = null;
      }
    };
  }, [identity?.phoneHash]);

  useEffect(() => {
    if (contactsVersion === 0) return;
    setSavedContacts(readSavedContacts(identity?.phoneHash));
    setUnregisteredContacts(readUnregisteredContacts(identity?.phoneHash));
    setPhoneMap(readLocalPhoneMap(identity?.phoneHash));
  }, [contactsVersion, identity?.phoneHash]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!uiSettings.showCipherInspectButton) setShowCipherIds(new Set());
  }, [uiSettings.showCipherInspectButton]);

  useEffect(() => {
    const syncWallpaper = () => {
      setGlobalWallpaper(readGlobalWallpaper());
      setChatWallpapersMap(readChatWallpapersMap());
    };
    window.addEventListener('calcnote-wallpaper-changed', syncWallpaper);
    return () => window.removeEventListener('calcnote-wallpaper-changed', syncWallpaper);
  }, []);

  // Attachments & Voice Recording
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [attachmentCaption, setAttachmentCaption] = useState('');
  const [preparingMedia, setPreparingMedia] = useState(false);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [isRecordLocked, setIsRecordLocked] = useState(false);
  const [isRecordPaused, setIsRecordPaused] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [liveBars, setLiveBars] = useState<number[]>(() => Array(20).fill(0.18));
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordHeartbeatRef = useRef<number | null>(null);
  const recordConvRef = useRef<ThreadRecord | null>(null);
  const recordElapsedMsRef = useRef(0);
  const recordLastTickRef = useRef(0);
  const recordCancelFlagRef = useRef(false);
  const recordPausedRef = useRef(false);
  const recordMimeRef = useRef('audio/webm');
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRafRef = useRef<number | null>(null);
  const waveformSamplesRef = useRef<number[]>([]);

  // New conversation modal
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [peerDial, setPeerDial] = useState('+966');
  const [peerLocalPhone, setPeerLocalPhone] = useState('');
  const [peerLocalName, setPeerLocalName] = useState('');
  const [checkingPeer, setCheckingPeer] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [editingContact, setEditingContact] = useState<null | {
    phoneHash: string;
    e164: string;
    publicName: string;
    localName: string;
    publicKeySpki: string;
    keyFingerprint: string;
    isSavedLocally: boolean;
  }>(null);
  const [editingLocalNameInput, setEditingLocalNameInput] = useState('');
  const [peerStatus, setPeerStatus] = useState<
    | { state: 'idle' }
    | { state: 'found'; account: PhoneAccountDoc; e164: string }
    | { state: 'not_found'; e164: string }
    | { state: 'error'; message: string }
  >({ state: 'idle' });

  const [verifyOpen, setVerifyOpen] = useState(false);
  const [safetyNumber, setSafetyNumber] = useState('');
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [copiedSelfPhone, setCopiedSelfPhone] = useState(false);

  const endRef = useRef<HTMLDivElement | null>(null);
  const isActivated = Boolean(identity && accountDoc && myPrivateKey);

  const savedContactsByHash = useMemo(() => {
    const map = new Map<string, SavedContact>();
    for (const sc of savedContacts) {
      map.set(sc.phoneHash, sc);
    }
    return map;
  }, [savedContacts]);

  // Unified Contacts list (localName always takes strict priority over publicName / conversation name)
  const mergedContacts = useMemo(() => {
    if (!identity) return [];
    const byHash = new Map<
      string,
      {
        phoneHash: string;
        displayName: string;
        localName?: string;
        publicName?: string;
        source?: SavedContact['source'];
        lastSyncedAt?: number;
        e164: string | null;
        phoneDisplay: string | null;
        publicKeySpki: string;
        keyFingerprint: string;
        isSavedLocally: boolean;
        hasConversation: boolean;
        isFavorite: boolean;
        isOnline: boolean;
        sortAt: number;
      }
    >();

    const nowMs = Date.now();
    for (const sc of savedContacts) {
      if (sc.phoneHash === identity.phoneHash) continue;
      const remoteAcc = peerAccountsMap[sc.phoneHash];
      const phoneDisplay = sc.e164 ? formatPhoneDisplay(sc.e164) : null;
      const publicName =
        remoteAcc?.displayName?.trim() ||
        sc.publicName?.trim() ||
        (!sc.localName ? sc.displayName?.trim() : undefined) ||
        undefined;
      const displayName = resolveContactDisplayName({
        localName: sc.localName,
        publicName,
        fallbackPublicName: !sc.localName ? sc.displayName : undefined,
        phoneDisplay,
      });
      const lastMs = remoteAcc?.lastActiveAt?.toMillis?.() ?? 0;
      const peerIsOnline =
        canViewPeerLastSeen(remoteAcc, true) &&
        Boolean(remoteAcc?.isOnline) &&
        lastMs > 0 &&
        nowMs - lastMs < 3 * 60 * 1000;
      byHash.set(sc.phoneHash, {
        phoneHash: sc.phoneHash,
        displayName,
        localName: sc.localName,
        publicName,
        source: sc.source,
        lastSyncedAt: sc.lastSyncedAt,
        e164: sc.e164,
        phoneDisplay,
        publicKeySpki: sc.publicKeySpki,
        keyFingerprint: sc.keyFingerprint,
        isSavedLocally: true,
        hasConversation: false,
        isFavorite: Boolean(sc.isFavorite),
        isOnline: peerIsOnline,
        sortAt: sc.savedAt || 0,
      });
    }

    for (const conv of conversations) {
      if (conv.isSelf) continue;
      const peer = getPeerInfo(
        conv,
        identity.phoneHash,
        identity.phoneNumber,
        phoneMap,
        savedContactsByHash,
        peerAccountsMap,
      );
      const existing = byHash.get(peer.phoneHash);
      const saved = savedContactsByHash.get(peer.phoneHash);
      const remoteAcc = peerAccountsMap[peer.phoneHash];
      const convPublicName = conv.aPhoneHash === identity.phoneHash ? conv.bName : conv.aName;
      const cachedPhone = phoneMap[peer.phoneHash] ?? existing?.e164 ?? null;
      const phoneDisplay = cachedPhone ? formatPhoneDisplay(cachedPhone) : null;
      const publicName =
        remoteAcc?.displayName?.trim() ||
        saved?.publicName?.trim() ||
        existing?.publicName?.trim() ||
        convPublicName?.trim() ||
        undefined;
      const localName = saved?.localName ?? existing?.localName;
      const displayName = resolveContactDisplayName({
        localName,
        publicName,
        fallbackPublicName: convPublicName,
        phoneDisplay,
      });
      const lastMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      const activeMs = remoteAcc?.lastActiveAt?.toMillis?.() ?? 0;
      const isSaved = existing?.isSavedLocally ?? false;
      const peerIsOnline =
        canViewPeerLastSeen(remoteAcc, isSaved) &&
        Boolean(remoteAcc?.isOnline) &&
        activeMs > 0 &&
        nowMs - activeMs < 3 * 60 * 1000;
      byHash.set(peer.phoneHash, {
        phoneHash: peer.phoneHash,
        displayName,
        localName,
        publicName,
        source: saved?.source ?? existing?.source,
        lastSyncedAt: saved?.lastSyncedAt ?? existing?.lastSyncedAt,
        e164: cachedPhone,
        phoneDisplay,
        publicKeySpki: peer.publicKey || existing?.publicKeySpki || '',
        keyFingerprint: peer.fingerprint || existing?.keyFingerprint || '',
        isSavedLocally: isSaved,
        hasConversation: true,
        isFavorite: Boolean(saved?.isFavorite ?? existing?.isFavorite),
        isOnline: peerIsOnline,
        sortAt: Math.max(existing?.sortAt ?? 0, lastMs),
      });
    }

    return Array.from(byHash.values()).sort((a, b) => {
      if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
      return a.displayName.localeCompare(b.displayName, 'ar', { sensitivity: 'base' });
    });
  }, [conversations, identity, peerAccountsMap, phoneMap, savedContacts, savedContactsByHash]);

  // Subscribe to 24h WhatsApp Status updates from self + contacts
  const allowedStatusHashes = useMemo(() => {
    if (!identity) return [];
    return [identity.phoneHash, ...mergedContacts.map((c) => c.phoneHash)];
  }, [identity, mergedContacts]);

  useEffect(() => {
    if (!isActivated || !identity) {
      setStatuses([]);
      setStatusOutboxItems([]);
      setServerSeenStatusIds([]);
      setMutedStatusAuthors([]);
      setStatusesSync({ state: 'local', lastSyncedAtMs: 0 });
      return;
    }

    let cancelled = false;
    let hasLocal = false;
    let lastSyncedAtMs = 0;
    const phoneHash = identity.phoneHash;

    // Account-scoped status preferences
    setStatusPrivacy(readStatusPrivacy(phoneHash));
    setMutedStatusAuthors(readMutedStatusAuthors(phoneHash));
    setServerSeenStatusIds(readSeenStatusIds(phoneHash));

    // Sync trusted server clock & flush pending status queues on connect
    void syncServerTimeOffset(phoneHash);
    void flushStatusOutbox(phoneHash);
    void flushPendingStatusViews(phoneHash);
    void flushPendingStatusReactions(phoneHash);

    // 1. Local-first hydration immediately without waiting for Firestore
    void loadStatusSeenMapLocal(phoneHash).then((map) => {
      if (cancelled) return;
      const ids = Object.keys(map);
      if (ids.length > 0) {
        const merged = mergeSeenStatusIds(ids, phoneHash);
        setServerSeenStatusIds(merged);
      }
    });

    const contactsSet = new Set(allowedStatusHashes);
    void loadStatusesLocal(phoneHash, allowedStatusHashes, getTrustedNowMs()).then((cached) => {
      if (cancelled) return;
      if (cached.hasLocalSnapshot) {
        const visible = cached.items.filter((st) => canUserViewStatus(st, phoneHash, contactsSet));
        hasLocal = visible.length > 0;
        lastSyncedAtMs = cached.lastSyncedAtMs;
        setStatuses(visible);
        setStatusesSync({
          state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'local',
          lastSyncedAtMs: cached.lastSyncedAtMs,
        });
      }
    });

    // 2. Background cloud sync with privacy/expiry filtering
    const unsub = subscribeActiveStatuses(
      allowedStatusHashes,
      (items, meta) => {
        if (cancelled) return;
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (meta?.fromCache) {
          if (items.length > 0) {
            setStatuses(items);
            hasLocal = true;
          } else if (hasLocal || isOffline) {
            setStatusesSync((prev) => ({ ...prev, state: isOffline ? 'offline' : prev.state }));
            return;
          }
          setStatusesSync((prev) => ({
            state: isOffline ? 'offline' : 'local',
            lastSyncedAtMs: prev.lastSyncedAtMs || lastSyncedAtMs,
          }));
          return;
        }
        const now = getTrustedNowMs();
        hasLocal = items.length > 0;
        lastSyncedAtMs = now;
        setStatuses(items);
        setStatusesSync({ state: 'synced', lastSyncedAtMs: now });
        void saveStatusesLocal(phoneHash, items, now, now);
      },
      () => {
        if (cancelled) return;
        setStatusesSync((prev) => ({ ...prev, state: 'offline' }));
      },
      phoneHash,
    );

    // 3. Cross-device seen status sync (`phones/{phoneHash}/statusMeta/seen`)
    const unsubSeen = subscribeMySeenStatusMap(phoneHash, (viewedMap) => {
      if (cancelled) return;
      const ids = Object.keys(viewedMap);
      if (ids.length > 0) {
        const merged = mergeSeenStatusIds(ids, phoneHash);
        setServerSeenStatusIds(merged);
        void saveStatusSeenMapLocal(phoneHash, viewedMap, getTrustedNowMs());
      }
    });

    // 4. Durable per-account Status Outbox subscription
    const unsubOutbox = subscribeStatusOutbox(phoneHash, (items) => {
      if (cancelled) return;
      setStatusOutboxItems(items.map(outboxItemToStatusDoc));
    });

    // 5. Periodic 60s expiry pruning so expired statuses vanish immediately without reload
    const expiryTimer = window.setInterval(() => {
      const now = getTrustedNowMs();
      setStatuses((prev) => {
        const filtered = prev.filter((st) => !isStatusExpired(st, now));
        return filtered.length === prev.length ? prev : filtered;
      });
    }, 60 * 1000);

    const onOnline = () => {
      if (cancelled) return;
      setStatusesSync((prev) => ({ ...prev, state: 'syncing' }));
      void syncServerTimeOffset(phoneHash);
      void flushStatusOutbox(phoneHash);
      void flushPendingStatusViews(phoneHash);
      void flushPendingStatusReactions(phoneHash);
    };
    const onOffline = () => {
      if (!cancelled) setStatusesSync((prev) => ({ ...prev, state: 'offline' }));
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.clearInterval(expiryTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsub();
      unsubSeen();
      unsubOutbox();
    };
  }, [allowedStatusHashes, identity, isActivated]);

  // Flush queued status views/reactions/outbox whenever user switches to the Status tab online
  useEffect(() => {
    if (!isActivated || !identity || sidebarTab !== 'status') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    void flushStatusOutbox(identity.phoneHash);
    void flushPendingStatusViews(identity.phoneHash);
    void flushPendingStatusReactions(identity.phoneHash);
  }, [identity, isActivated, sidebarTab]);

  // Subscribe to Groups & Channels (local-first hydration + background sync)
  useEffect(() => {
    if (!isActivated || !identity) {
      setGroups([]);
      setChannels([]);
      setGroupsSync({ state: 'local', lastSyncedAtMs: 0 });
      setChannelsSync({ state: 'local', lastSyncedAtMs: 0 });
      return;
    }

    let cancelled = false;
    let hasLocalGroups = false;
    let hasLocalChannels = false;
    let groupsLastSynced = 0;
    let channelsLastSynced = 0;
    const phoneHash = identity.phoneHash;

    // 1. Local-first hydration immediately without waiting for Firestore
    void loadGroupsLocal(phoneHash).then((cached) => {
      if (cancelled || !cached.hasLocalSnapshot) return;
      hasLocalGroups = cached.items.length > 0;
      groupsLastSynced = cached.lastSyncedAtMs;
      setGroups(cached.items);
      setGroupsSync({
        state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'local',
        lastSyncedAtMs: cached.lastSyncedAtMs,
      });
    });

    void loadChannelsLocal(phoneHash).then((cached) => {
      if (cancelled || !cached.hasLocalSnapshot) return;
      hasLocalChannels = cached.items.length > 0;
      channelsLastSynced = cached.lastSyncedAtMs;
      setChannels(cached.items);
      setChannelsSync({
        state: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'local',
        lastSyncedAtMs: cached.lastSyncedAtMs,
      });
    });

    // 2. Background cloud sync (preserves local cache on offline/error)
    const unsubGroups = subscribeMyGroups(
      phoneHash,
      (items, meta) => {
        if (cancelled) return;
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (meta?.fromCache) {
          if (items.length > 0) {
            setGroups(items);
            hasLocalGroups = true;
          } else if (hasLocalGroups || isOffline) {
            setGroupsSync((prev) => ({ ...prev, state: isOffline ? 'offline' : prev.state }));
            return;
          }
          setGroupsSync((prev) => ({
            state: isOffline ? 'offline' : 'local',
            lastSyncedAtMs: prev.lastSyncedAtMs || groupsLastSynced,
          }));
          return;
        }
        const now = Date.now();
        hasLocalGroups = items.length > 0;
        groupsLastSynced = now;
        setGroups(items);
        setGroupsSync({ state: 'synced', lastSyncedAtMs: now });
        void saveGroupsLocal(phoneHash, items, now);
      },
      () => {
        if (cancelled) return;
        setGroupsSync((prev) => ({ ...prev, state: 'offline' }));
      },
    );

    const unsubChannels = subscribeAllChannels(
      (items, meta) => {
        if (cancelled) return;
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (meta?.fromCache) {
          if (items.length > 0) {
            setChannels(items);
            hasLocalChannels = true;
          } else if (hasLocalChannels || isOffline) {
            setChannelsSync((prev) => ({ ...prev, state: isOffline ? 'offline' : prev.state }));
            return;
          }
          setChannelsSync((prev) => ({
            state: isOffline ? 'offline' : 'local',
            lastSyncedAtMs: prev.lastSyncedAtMs || channelsLastSynced,
          }));
          return;
        }
        const now = Date.now();
        hasLocalChannels = items.length > 0;
        channelsLastSynced = now;
        setChannels(items);
        setChannelsSync({ state: 'synced', lastSyncedAtMs: now });
        void saveChannelsLocal(phoneHash, items, now);
      },
      () => {
        if (cancelled) return;
        setChannelsSync((prev) => ({ ...prev, state: 'offline' }));
      },
    );

    const onOnline = () => {
      if (cancelled) return;
      setGroupsSync((prev) => ({ ...prev, state: 'syncing' }));
      setChannelsSync((prev) => ({ ...prev, state: 'syncing' }));
    };
    const onOffline = () => {
      if (cancelled) return;
      setGroupsSync((prev) => ({ ...prev, state: 'offline' }));
      setChannelsSync((prev) => ({ ...prev, state: 'offline' }));
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      unsubGroups();
      unsubChannels();
    };
  }, [identity, isActivated]);

  // Refresh call history
  const refreshCallHistory = useCallback(async () => {
    if (!identity) {
      setCallHistory([]);
      return;
    }
    const targets = conversations.filter((c) => !c.isSelf);
    if (targets.length === 0) {
      setCallHistory([]);
      return;
    }
    setLoadingCalls(true);
    try {
      const results = await Promise.all(
        targets.map(async (conv) => {
          const docs = await fetchCallHistoryForConv(conv.id);
          const peer = getPeerInfo(
            conv,
            identity.phoneHash,
            identity.phoneNumber,
            phoneMap,
            savedContactsByHash,
            peerAccountsMap,
          );
          return docs.map(
            (d): CallHistoryEntry => {
              const acc = peerAccountsMap[peer.phoneHash];
              const peerAvatarUrl = canViewPeerAvatar(acc, peer.isSavedLocally, peer.isSelf)
                ? acc?.avatarDataUrl
                : undefined;
              return {
                doc: d,
                conv,
                peerName: peer.name,
                peerAvatarUrl,
                isOutgoing: d.callerHash === identity.phoneHash,
              };
            },
          );
        }),
      );
      setCallHistory(
        results
          .flat()
          .sort(
            (a, b) =>
              (b.doc.createdAt?.toMillis?.() ?? 0) - (a.doc.createdAt?.toMillis?.() ?? 0),
          ),
      );
    } finally {
      setLoadingCalls(false);
    }
  }, [conversations, identity, peerAccountsMap, phoneMap, savedContactsByHash]);

  useEffect(() => {
    if (sidebarTab === 'calls' && isActivated) {
      void refreshCallHistory();
    }
  }, [isActivated, refreshCallHistory, sidebarTab]);

  const call = useDirectCall({
    identity,
    myPublicKeySpki: accountDoc?.publicKeySpki ?? null,
    myPrivateKey,
    conversations,
    incomingCallsEnabled: conversationsSynced,
    phoneMap,
    mutedConvIds,
    notificationsEnabled: uiSettings.browserNotifications,
    hideNotificationPreview: uiSettings.hideNotificationPreview,
    onCallActiveChange,
    onCallCompleted: () => {
      void refreshCallHistory();
    },
  });

  // Incoming chimes, delivery receipts, private notifications (respects timed mutes + dedup)
  useEffect(() => {
    if (!identity) {
      seenConvMsgMsRef.current = null;
      notifiedDirectEventKeysRef.current.clear();
      return;
    }
    const prevMap = seenConvMsgMsRef.current;
    const nextMap: Record<string, number> = {};
    let notifyConv: ThreadRecord | null = null;
    let notifyMsgMs = 0;

    for (const conv of conversations) {
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      nextMap[conv.id] = msgMs;
      const isFromPeer = !conv.isSelf && conv.lastSenderHash !== identity.phoneHash;
      const isBlocked = Boolean(conv.blockedBy && conv.blockedBy.length > 0);
      if (isFromPeer && msgMs > 0) {
        const isMeA = conv.aPhoneHash === identity.phoneHash;
        const remoteDelivered =
          (isMeA ? conv.aLastDeliveredAt : conv.bLastDeliveredAt)?.toMillis?.() ?? 0;
        const alreadyMarked = lastRemoteDeliveredMarkedRef.current[conv.id] ?? 0;
        if (msgMs > Math.max(remoteDelivered, alreadyMarked)) {
          lastRemoteDeliveredMarkedRef.current[conv.id] = msgMs;
          void markConversationDeliveredRemote(conv, identity.phoneHash);
        }
      }
      if (
        prevMap !== null &&
        msgMs > (prevMap[conv.id] ?? 0) &&
        isFromPeer &&
        !isBlocked &&
        !isChatMutedNow(conv.id, mutedConvIds, mutedUntilMap)
      ) {
        const eventKey = `${conv.id}:${msgMs}`;
        if (!notifiedDirectEventKeysRef.current.has(eventKey)) {
          notifiedDirectEventKeysRef.current.add(eventKey);
          notifyConv = conv;
          notifyMsgMs = msgMs;
        }
      }
    }

    seenConvMsgMsRef.current = nextMap;
    if (notifyConv) {
      if (uiSettings.enableSounds) callTonePlayer.playMessageChime();
      const peer = getPeerInfo(
        notifyConv,
        identity.phoneHash,
        identity.phoneNumber,
        phoneMap,
        savedContactsByHash,
        peerAccountsMap,
      );
      const eventId = `${notifyConv.id}_${notifyMsgMs}`;
      showPrivateNotification({
        enabled: uiSettings.browserNotifications,
        hidePreview: uiSettings.hideNotificationPreview,
        title: peer.name,
        body: 'رسالة جديدة',
        tag: buildPushEventTag({ targetKind: 'direct', targetId: notifyConv.id, eventId }),
        data: { targetKind: 'direct', targetId: notifyConv.id, eventId },
      });
    }
  }, [
    conversations,
    identity,
    mutedConvIds,
    mutedUntilMap,
    peerAccountsMap,
    phoneMap,
    savedContactsByHash,
    uiSettings.browserNotifications,
    uiSettings.enableSounds,
    uiSettings.hideNotificationPreview,
  ]);

  // Duplicate-free group notifications (new message, @mention, system/admin events) respecting mute duration
  useEffect(() => {
    if (!identity) {
      seenGroupMsgMsRef.current = null;
      notifiedGroupEventKeysRef.current.clear();
      return;
    }
    const prevMap = seenGroupMsgMsRef.current;
    const nextMap: Record<string, number> = {};
    for (const grp of groups) {
      const msgMs = grp.lastMessageAt?.toMillis?.() ?? 0;
      nextMap[grp.id] = msgMs;
      if (prevMap === null) continue;
      const prevMs = prevMap[grp.id] ?? 0;
      if (msgMs <= prevMs || grp.lastSenderHash === identity.phoneHash) continue;

      const eventKey = `${grp.id}:${msgMs}:${grp.lastPreview ?? ''}`;
      if (notifiedGroupEventKeysRef.current.has(eventKey)) continue;
      notifiedGroupEventKeysRef.current.add(eventKey);

      const chatKey = `grp:${grp.id}`;
      const isMutedNow = isChatMutedNow(chatKey, mutedConvIds, mutedUntilMap);
      const preview = grp.lastPreview ?? '';
      const isMention = Boolean(identity.displayName && preview.includes(`@${identity.displayName}`));
      const isCurrentlyOpen = selectedGroupId === grp.id && document.visibilityState === 'visible';
      if (isCurrentlyOpen) {
        setLastSeenMap(markConversationSeen(chatKey, msgMs, identity.phoneHash));
        continue;
      }
      if (isMutedNow && !isMention) continue;

      if (uiSettings.enableSounds) callTonePlayer.playMessageChime();
      const eventId = `${grp.id}_${msgMs}`;
      showPrivateNotification({
        enabled: uiSettings.browserNotifications,
        hidePreview: uiSettings.hideNotificationPreview,
        title: isMention ? `تم ذكرك في ${grp.name}` : grp.name,
        body: preview || 'رسالة جديدة في المجموعة',
        tag: buildPushEventTag({ targetKind: 'group', targetId: grp.id, eventId }),
        data: { targetKind: 'group', targetId: grp.id, eventId },
      });
    }
    seenGroupMsgMsRef.current = nextMap;
  }, [
    groups,
    identity,
    mutedConvIds,
    mutedUntilMap,
    selectedGroupId,
    uiSettings.browserNotifications,
    uiSettings.enableSounds,
    uiSettings.hideNotificationPreview,
  ]);

  // Sync non-sensitive notification & active mute keys to the existing Service Worker.
  useEffect(() => {
    const activeMutedKeys = Array.from(new Set([...mutedConvIds, ...Object.keys(mutedUntilMap)])).filter(
      (key) => isChatMutedNow(key, mutedConvIds, mutedUntilMap),
    );
    void syncPushPrefsToSW({
      enabled: uiSettings.browserNotifications,
      hidePreview: uiSettings.hideNotificationPreview,
      mutedKeys: activeMutedKeys,
    });
  }, [
    mutedConvIds,
    mutedUntilMap,
    uiSettings.browserNotifications,
    uiSettings.hideNotificationPreview,
  ]);

  // Clear notification query params once captured into React state (never before vault unlock).
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search) return;
    const parsed = parseNotificationOpenUrl(window.location.search);
    if (parsed) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Listen for notification clicks routed from the active Service Worker and native Android FCM.
  useEffect(() => {
    const unsubWeb = subscribePushOpenTarget((target) => {
      setPendingOpenTarget(target);
    });
    const unsubNative = subscribeNativePushOpenTarget((target) => {
      setPendingOpenTarget(target);
    });
    return () => {
      unsubWeb();
      unsubNative();
    };
  }, []);

  // Open the requested conversation/group only after the vault is unlocked and activated.
  useEffect(() => {
    if (!isActivated || !pendingOpenTarget) return;
    if (pendingOpenTarget.targetKind === 'direct') {
      const targetConv = conversations.find((c) => c.id === pendingOpenTarget.targetId);
      if (targetConv) {
        setSelectedGroupId(null);
        setSelectedChannelId(null);
        setSelectedId(targetConv.id);
        setSidebarTab('chats');
        setMobileShowChat(true);
        setPendingOpenTarget(null);
      }
      return;
    }
    if (pendingOpenTarget.targetKind === 'group') {
      const targetGroup = groups.find((g) => g.id === pendingOpenTarget.targetId);
      if (targetGroup) {
        setSelectedId(null);
        setSelectedChannelId(null);
        setSelectedGroupId(targetGroup.id);
        setSidebarTab('chats');
        setMobileShowChat(true);
        setPendingOpenTarget(null);
      }
      return;
    }
    setPendingOpenTarget(null);
  }, [conversations, groups, isActivated, pendingOpenTarget]);

  // Wire sanitized foreground FCM push messages through the same mute & dedup rules.
  useEffect(() => {
    if (!isActivated || !identity) return;
    let active = true;
    let unsub: (() => void) | null = null;
    void subscribeForegroundPush((payload) => {
      if (!active) return;
      const muteKey = buildPushMuteKey(payload.targetKind, payload.targetId);
      if (isChatMutedNow(muteKey, mutedConvIds, mutedUntilMap)) return;
      if (notifiedForegroundPushIdsRef.current.has(payload.eventId)) return;
      notifiedForegroundPushIdsRef.current.add(payload.eventId);

      const display = resolveNotificationDisplay(payload, uiSettings.hideNotificationPreview);
      showPrivateNotification({
        enabled: uiSettings.browserNotifications,
        hidePreview: uiSettings.hideNotificationPreview,
        title: display.title,
        body: display.body,
        tag: buildPushEventTag(payload),
        data: {
          targetKind: payload.targetKind,
          targetId: payload.targetId,
          eventId: payload.eventId,
        },
      });
    }).then((fn) => {
      if (active) unsub = fn;
      else fn();
    });
    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, [
    identity,
    isActivated,
    mutedConvIds,
    mutedUntilMap,
    uiSettings.browserNotifications,
    uiSettings.hideNotificationPreview,
  ]);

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

  useEffect(() => {
    return () => {
      mediaUrlCacheRef.current.forEach((e) => URL.revokeObjectURL(e.url));
      mediaUrlCacheRef.current.clear();
      albumUrlCacheRef.current.forEach((e) => e.urls.forEach((u) => URL.revokeObjectURL(u)));
      albumUrlCacheRef.current.clear();
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (analyserRafRef.current !== null) cancelAnimationFrame(analyserRafRef.current);
      if (audioCtxRef.current) void audioCtxRef.current.close().catch(() => {});
      if (recordStreamRef.current) recordStreamRef.current.getTracks().forEach((t) => t.stop());
      if (typingClearTimerRef.current !== null) window.clearTimeout(typingClearTimerRef.current);
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  // Phone discovery lookup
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
        if (account) setPeerStatus({ state: 'found', account, e164 });
        else setPeerStatus({ state: 'not_found', e164 });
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

  const isConversationUnread = useCallback(
    (conv: ThreadRecord): boolean => {
      if (!identity || conv.isSelf) return false;
      if (conv.lastSenderHash === identity.phoneHash) return false;
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs <= 0) return false;
      const isMeA = conv.aPhoneHash === identity.phoneHash;
      const remoteSeenMs = (isMeA ? conv.aLastReadAt : conv.bLastReadAt)?.toMillis?.() ?? 0;
      const localSeenMs = lastSeenMap[conv.id] ?? 0;
      return msgMs > Math.max(remoteSeenMs, localSeenMs);
    },
    [identity, lastSeenMap],
  );

  const visibleConversations = useMemo(() => {
    if (!identity) return [];
    const notHidden = conversations.filter((conv) => {
      const hiddenAt = hiddenConvsMap[conv.id];
      if (!hiddenAt) return true;
      return (conv.lastMessageAt?.toMillis?.() ?? 0) > hiddenAt;
    });
    const pinnedSet = new Set(pinnedConvIds);
    return [...notHidden].sort((a, b) => {
      const aPin = pinnedSet.has(a.id) ? 1 : 0;
      const bPin = pinnedSet.has(b.id) ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      return (b.lastMessageAt?.toMillis?.() ?? 0) - (a.lastMessageAt?.toMillis?.() ?? 0);
    });
  }, [conversations, hiddenConvsMap, identity, pinnedConvIds]);

  const archivedCount = useMemo(
    () => visibleConversations.filter((c) => archivedConvIds.includes(c.id)).length,
    [archivedConvIds, visibleConversations],
  );

  const filteredConversations = useMemo(() => {
    if (!identity) return [];
    let base = showArchived
      ? visibleConversations.filter((c) => archivedConvIds.includes(c.id))
      : visibleConversations.filter((c) => !archivedConvIds.includes(c.id));

    if (!showArchived) {
      if (chatFilter === 'unread') base = base.filter((c) => isConversationUnread(c));
      else if (chatFilter === 'pinned') base = base.filter((c) => pinnedConvIds.includes(c.id));
    }

    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((conv) => {
      const peer = getPeerInfo(
        conv,
        identity.phoneHash,
        identity.phoneNumber,
        phoneMap,
        savedContactsByHash,
        peerAccountsMap,
      );
      const preview = lastPreviewsMap[conv.id]?.text?.toLowerCase() ?? '';
      return (
        peer.name.toLowerCase().includes(q) ||
        (peer.publicName && peer.publicName.toLowerCase().includes(q)) ||
        preview.includes(q) ||
        (peer.phoneDisplay && peer.phoneDisplay.replace(/\s+/g, '').includes(q.replace(/\s+/g, '')))
      );
    });
  }, [
    archivedConvIds,
    chatFilter,
    identity,
    isConversationUnread,
    lastPreviewsMap,
    peerAccountsMap,
    phoneMap,
    pinnedConvIds,
    savedContactsByHash,
    searchQuery,
    showArchived,
    visibleConversations,
  ]);

  const favoriteContactsCount = useMemo(
    () => mergedContacts.filter((c) => c.isFavorite).length,
    [mergedContacts],
  );

  const filteredContacts = useMemo(() => {
    const base =
      contactsFilter === 'favorites'
        ? mergedContacts.filter((c) => c.isFavorite)
        : mergedContacts;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    const compactQ = q.replace(/\s+/g, '');
    return base.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        (c.localName && c.localName.toLowerCase().includes(q)) ||
        (c.publicName && c.publicName.toLowerCase().includes(q)) ||
        (c.phoneDisplay && c.phoneDisplay.replace(/\s+/g, '').includes(compactQ)) ||
        c.keyFingerprint.toLowerCase().includes(q),
    );
  }, [contactsFilter, mergedContacts, searchQuery]);

  const filteredUnregisteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...unregisteredContacts].sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'ar', { sensitivity: 'base' }),
    );
    if (!q) return sorted;
    const compactQ = q.replace(/\s+/g, '');
    return sorted.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        formatPhoneDisplay(c.e164).replace(/\s+/g, '').includes(compactQ) ||
        c.e164.includes(compactQ),
    );
  }, [searchQuery, unregisteredContacts]);

  const isGroupUnread = useCallback(
    (grp: GroupDoc): boolean => {
      if (!identity) return false;
      if (grp.lastSenderHash === identity.phoneHash) return false;
      const msgMs = grp.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs <= 0) return false;
      const localSeenMs = lastSeenMap[`grp:${grp.id}`] ?? 0;
      const remoteSeenMs = grp.memberLastReadMap?.[identity.phoneHash]?.toMillis?.() ?? 0;
      return msgMs > Math.max(localSeenMs, remoteSeenMs);
    },
    [identity, lastSeenMap],
  );

  const unreadCount = useMemo(
    () =>
      visibleConversations.filter(
        (conv) => !archivedConvIds.includes(conv.id) && isConversationUnread(conv),
      ).length + groups.filter((g) => isGroupUnread(g)).length,
    [archivedConvIds, groups, isConversationUnread, isGroupUnread, visibleConversations],
  );

  const activeConv = useMemo(
    () => conversations.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const activePeer = useMemo(
    () =>
      activeConv && identity
        ? getPeerInfo(
            activeConv,
            identity.phoneHash,
            identity.phoneNumber,
            phoneMap,
            savedContactsByHash,
            peerAccountsMap,
          )
        : null,
    [activeConv, identity, peerAccountsMap, phoneMap, savedContactsByHash],
  );

  const isBlockedByMe = Boolean(
    activeConv && identity && activeConv.blockedBy?.includes(identity.phoneHash),
  );
  const isBlockedByPeer = Boolean(
    activeConv && activePeer && !activePeer.isSelf && activeConv.blockedBy?.includes(activePeer.phoneHash),
  );
  const isBlockedAny = isBlockedByMe || isBlockedByPeer;
  const isPeerRecording = Boolean(
    activePeer && !activePeer.isSelf && activePeer.peerRecordingMs > 0 && nowTickMs - activePeer.peerRecordingMs < 6500,
  );
  const isPeerTyping = Boolean(
    activePeer && !activePeer.isSelf && activePeer.peerTypingMs > 0 && nowTickMs - activePeer.peerTypingMs < 5500,
  );
  const selectedGroup = useMemo(
    () => (selectedGroupId ? groups.find((g) => g.id === selectedGroupId) ?? null : null),
    [groups, selectedGroupId],
  );
  const selectedChannel = useMemo(
    () => (selectedChannelId ? channels.find((c) => c.id === selectedChannelId) ?? null : null),
    [channels, selectedChannelId],
  );
  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) => g.name.toLowerCase().includes(q) || (g.lastPreview ?? '').toLowerCase().includes(q),
    );
  }, [groups, searchQuery]);

  // Fetch and cache peer profiles (publicName + privacy-checked avatars) once per unique hash without overwriting localName
  useEffect(() => {
    if (!isActivated || !identity) return;
    const hashes = new Set<string>();
    for (const c of conversations) {
      if (!c.isSelf) {
        const peerHash = c.aPhoneHash === identity.phoneHash ? c.bPhoneHash : c.aPhoneHash;
        if (peerHash) hashes.add(peerHash);
      }
    }
    for (const sc of savedContacts) {
      if (sc.phoneHash && sc.phoneHash !== identity.phoneHash) hashes.add(sc.phoneHash);
    }
    for (const g of groups) {
      for (const mh of g.memberHashes ?? []) {
        if (mh && mh !== identity.phoneHash) hashes.add(mh);
      }
    }
    const missing = Array.from(hashes).filter((h) => !fetchedPeerHashesRef.current.has(h));
    if (missing.length === 0) return;
    missing.forEach((h) => fetchedPeerHashesRef.current.add(h));
    const currentAccountHash = identity.phoneHash;
    void Promise.all(
      missing.slice(0, 30).map(async (h) => {
        try {
          const docData = await fetchPhoneAccountByHash(h);
          if (!docData) return null;
          setPeerAccountsMap((prev) => ({ ...prev, [h]: docData }));
          const isSaved = savedContactsByHash.has(h);
          if (canViewPeerAvatar(docData, isSaved) && docData.avatarDataUrl) {
            void saveLocalAsset({
              phoneHash: currentAccountHash,
              category: 'avatars',
              mediaId: `avatar_${h}`,
              mime: 'image/webp',
              dataUrlOrBase64: docData.avatarDataUrl,
              pinned: true,
            });
          }
          return {
            phoneHash: h,
            publicName: docData.displayName,
            syncedAt: Date.now(),
          };
        } catch {
          return null;
        }
      }),
    ).then((results) => {
      const updates = results.filter((r): r is NonNullable<typeof r> => r !== null);
      if (updates.length === 0) return;
      const synced = syncSavedContactsPublicProfiles(updates, currentAccountHash);
      if (synced.changed) {
        setSavedContacts(synced.contacts);
      }
    });
  }, [conversations, groups, identity, isActivated, savedContacts, savedContactsByHash]);

  useEffect(() => {
    setPeerAccount(null);
    if (!activePeer || activePeer.isSelf || !isActivated || !identity) return;
    // Pre-populate instantly from cache so avatar never flashes empty
    const cached = peerAccountsMap[activePeer.phoneHash];
    if (cached) setPeerAccount(cached);
    const currentAccountHash = identity.phoneHash;
    return subscribePhoneAccount(activePeer.phoneHash, (acc) => {
      setPeerAccount(acc);
      if (acc) {
        setPeerAccountsMap((prev) => ({ ...prev, [acc.phoneHash]: acc }));
        const synced = syncSavedContactsPublicProfiles(
          [
            {
              phoneHash: acc.phoneHash,
              publicName: acc.displayName,
              syncedAt: Date.now(),
            },
          ],
          currentAccountHash,
        );
        if (synced.changed) {
          setSavedContacts(synced.contacts);
        }
      }
    });
  }, [activePeer?.isSelf, activePeer?.phoneHash, identity?.phoneHash, isActivated]);

  // Cross-device encrypted contacts sync (`phones/{phoneHash}/contactsMeta/sync`)
  useEffect(() => {
    if (!isActivated || !identity || !accountDoc || !myPrivateKey || !isOnline) return;
    let cancelled = false;
    void pullAndMergeEncryptedContactsSnapshot({
      phoneHash: identity.phoneHash,
      myPrivateKey,
      myPublicKeySpki: accountDoc.publicKeySpki,
    }).then((res) => {
      if (!cancelled && res.changed) {
        setSavedContacts(res.contacts);
      }
    });
    const unsubscribe = subscribeEncryptedContactsSnapshot({
      phoneHash: identity.phoneHash,
      myPrivateKey,
      myPublicKeySpki: accountDoc.publicKeySpki,
      onMerged: (merged) => {
        if (!cancelled) setSavedContacts(merged);
      },
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [accountDoc?.publicKeySpki, identity?.phoneHash, isActivated, isOnline, myPrivateKey]);

  // Auto-sync native Android phonebook on unlock ONLY after explicit prior consent
  useEffect(() => {
    if (!isActivated || !identity || !isOnline || !isNativeContactsSupported()) return;
    if (autoPhoneSyncedHashRef.current === identity.phoneHash) return;
    const meta = readContactsSyncMeta(identity.phoneHash);
    if (!meta.phoneSyncConsent) return;
    autoPhoneSyncedHashRef.current = identity.phoneHash;
    void syncDevicePhoneContacts({
      accountPhoneHash: identity.phoneHash,
      myE164: identity.phoneNumber,
      forceRefresh: false,
      requestPermission: false,
    }).then((res) => {
      if (res.status === 'ok') {
        setSavedContacts(res.savedContacts);
        setUnregisteredContacts(res.unregisteredContacts);
        if (res.discoveredCount > 0 && accountDoc && myPrivateKey) {
          void pushEncryptedContactsSnapshot({
            phoneHash: identity.phoneHash,
            myPrivateKey,
            myPublicKeySpki: accountDoc.publicKeySpki,
            contacts: res.savedContacts,
          });
        }
      }
    });
  }, [accountDoc, identity, isActivated, isOnline, myPrivateKey]);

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

  useEffect(() => {
    setRawMessages([]);
    setMessages([]);
    setShowCipherIds(new Set());
    setActionMenuMsgId(null);
    setReplyTo(null);
    setEditingMsg(null);
    setEmojiPickerOpen(false);
    setSelectMode(false);
    setSelectedMsgIds(new Set());
    setInChatSearchOpen(false);
    setInChatQuery('');
    setAttachMenuOpen(false);
    setHighlightedMsgId(null);
    setNewIncomingBelow(0);
    setPinnedCycleIdx(0);
    prevMsgCountRef.current = 0;
    isNearBottomRef.current = true;
    msgRefs.current = {};

    mediaUrlCacheRef.current.forEach((e) => URL.revokeObjectURL(e.url));
    mediaUrlCacheRef.current.clear();
    albumUrlCacheRef.current.forEach((e) => e.urls.forEach((u) => URL.revokeObjectURL(u)));
    albumUrlCacheRef.current.clear();

    if (!activeConv || !identity || !isActivated) {
      setUnreadDividerAfterMs(0);
      return;
    }

    const isMeA = activeConv.aPhoneHash === identity.phoneHash;
    const remoteSeenMs = (isMeA ? activeConv.aLastReadAt : activeConv.bLastReadAt)?.toMillis?.() ?? 0;
    const localSeenMs = lastSeenMap[activeConv.id] ?? 0;
    const effectiveSeen = Math.max(remoteSeenMs, localSeenMs);
    const lastMs = activeConv.lastMessageAt?.toMillis?.() ?? 0;
    setUnreadDividerAfterMs(
      !activeConv.isSelf && activeConv.lastSenderHash !== identity.phoneHash && lastMs > effectiveSeen
        ? effectiveSeen
        : 0,
    );

    let cancelled = false;
    const phoneHash = identity.phoneHash;
    const convId = activeConv.id;

    // 1. Local-first hydration: show cached encrypted messages immediately (works offline & after restart)
    void loadMessagesLocal(phoneHash, convId).then((cached) => {
      if (cancelled || cached.length === 0) return;
      setRawMessages((prev) => (prev.length > 0 ? prev : cached));
    });

    // 2. Subscribe to live Firestore updates and persist encrypted copies locally
    const unsub = subscribeMessages(
      convId,
      (items) => {
        setRawMessages(items);
        void saveMessagesLocal(phoneHash, convId, items);
        for (const m of items) {
          if (
            m.msgType === 'image' ||
            m.msgType === 'album' ||
            m.msgType === 'audio' ||
            m.msgType === 'video' ||
            m.msgType === 'file' ||
            m.msgType === 'sticker'
          ) {
            void saveEncryptedChatMedia({ phoneHash, convId, msg: m });
          }
        }
      },
      (err) =>
        setChatError(
          err.message ? `تعذر تحميل الرسائل: ${err.message}` : 'تعذر تحميل الرسائل.',
        ),
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [activeConv?.id, isActivated]);

  // Account-level durable outbox hydration & auto-flush (works without opening a specific conversation)
  useEffect(() => {
    const phoneHash = identity?.phoneHash;
    if (!phoneHash || !isActivated) {
      setFailedOutbox([]);
      return;
    }

    let cancelled = false;

    const refreshOutboxFromDb = () => {
      void listPendingOutboxForAccount(phoneHash).then((queued) => {
        if (cancelled) return;
        setFailedOutbox(queued.map(mapOutboxToFailedItem));
      });
    };

    const runAccountFlush = () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void flushOutboxForAccount(phoneHash).then(() => {
        if (!cancelled) refreshOutboxFromDb();
      });
    };

    refreshOutboxFromDb();
    runAccountFlush();

    const unsubOutbox = subscribeOutboxChanges((changedHash) => {
      if (cancelled) return;
      if (!changedHash || changedHash === phoneHash) {
        refreshOutboxFromDb();
      }
    });

    const onOnline = () => runAccountFlush();
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      unsubOutbox();
      window.removeEventListener('online', onOnline);
    };
  }, [identity?.phoneHash, isActivated]);

  const markConvReadNow = useCallback(
    (conv: ThreadRecord) => {
      if (!identity || conv.isSelf) return;
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs > 0) setLastSeenMap(markConversationSeen(conv.id, msgMs));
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
    if (!(isDesktop || mobileShowChat)) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (activeConv.lastSenderHash === identity.phoneHash) return;
    const msgMs = activeConv.lastMessageAt?.toMillis?.() ?? 0;
    const isMeA = activeConv.aPhoneHash === identity.phoneHash;
    const remoteSeenMs = (isMeA ? activeConv.aLastReadAt : activeConv.bLastReadAt)?.toMillis?.() ?? 0;
    const localSeenMs = lastSeenMap[activeConv.id] ?? 0;
    if (msgMs > Math.max(remoteSeenMs, localSeenMs)) markConvReadNow(activeConv);
  }, [activeConv, identity, isDesktop, lastSeenMap, markConvReadNow, mobileShowChat, rawMessages.length]);

  // Decrypt all message types (text, image, audio, video, file, album, contact, location)
  useEffect(() => {
    let cancelled = false;
    if (!convKey || !identity || rawMessages.length === 0) {
      setMessages([]);
      return;
    }

    const activeIds = new Set(rawMessages.map((m) => m.id));
    mediaUrlCacheRef.current.forEach((entry, key) => {
      if (!activeIds.has(key)) {
        URL.revokeObjectURL(entry.url);
        mediaUrlCacheRef.current.delete(key);
      }
    });
    albumUrlCacheRef.current.forEach((entry, key) => {
      if (!activeIds.has(key)) {
        entry.urls.forEach((u) => URL.revokeObjectURL(u));
        albumUrlCacheRef.current.delete(key);
      }
    });

    const visibleRaw = rawMessages.filter(
      (m) => !(m.deletedFor && m.deletedFor.includes(identity.phoneHash)),
    );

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
          try {
            const emoji = await decryptMessageText(
              convKey,
              packed.slice(sepIdx + 1),
              packed.slice(0, sepIdx),
            );
            if (emoji && emoji.length <= 16) out[memberHash] = emoji;
          } catch {
            // Skip invalid reaction
          }
        }),
      );
      return Object.keys(out).length > 0 ? out : undefined;
    };

    Promise.all(
      visibleRaw.map(async (m): Promise<PlainMessage> => {
        const createdAtMs = m.createdAt?.toMillis?.() ?? Date.now();
        const editedAtMs = m.editedAt?.toMillis?.();
        const msgType = m.msgType ?? 'text';

        if (m.deletedForEveryone) {
          return {
            id: m.id,
            senderHash: m.senderHash,
            msgType,
            text: 'تم حذف هذه الرسالة',
            deletedForEveryone: true,
            deletedFor: m.deletedFor,
            ciphertext: m.ciphertext,
            iv: m.iv,
            createdAtMs,
            pending: m.pending,
          };
        }

        const reactions = await decryptReactionMap(m.reactions);
        try {
          // Prefer local encrypted media payload if stored in permanent local store
          let effectiveCiphertext = m.ciphertext;
          let effectiveIv = m.iv;
          if (
            activeConv &&
            (!effectiveCiphertext || !effectiveIv) &&
            (msgType === 'image' ||
              msgType === 'album' ||
              msgType === 'audio' ||
              msgType === 'video' ||
              msgType === 'file' ||
              msgType === 'sticker')
          ) {
            const localEnc = await getEncryptedChatMedia(identity.phoneHash, activeConv.id, m.id);
            if (localEnc) {
              effectiveCiphertext = localEnc.ciphertext;
              effectiveIv = localEnc.iv;
            }
          }
          const decrypted = await decryptMessageText(convKey, effectiveCiphertext, effectiveIv);

          if (msgType === 'contact') {
            const parsed = JSON.parse(decrypted) as ContactCardPayload;
            return {
              id: m.id,
              senderHash: m.senderHash,
              msgType: 'contact',
              text: parsed.displayName || 'جهة اتصال',
              contactCard: parsed,
              replyTo: parsed.replyTo,
              forwarded: Boolean(parsed.forwarded),
              reactions,
              deletedFor: m.deletedFor,
              ciphertext: m.ciphertext,
              iv: m.iv,
              createdAtMs,
              pending: m.pending,
            };
          }

          if (msgType === 'location') {
            const parsed = JSON.parse(decrypted) as LocationPayload;
            return {
              id: m.id,
              senderHash: m.senderHash,
              msgType: 'location',
              text: parsed.label || 'موقع جغرافي',
              location: parsed,
              replyTo: parsed.replyTo,
              forwarded: Boolean(parsed.forwarded),
              reactions,
              deletedFor: m.deletedFor,
              ciphertext: m.ciphertext,
              iv: m.iv,
              createdAtMs,
              pending: m.pending,
            };
          }

          if (msgType === 'sticker') {
            const parsed = JSON.parse(decrypted) as StickerPayload;
            return {
              id: m.id,
              senderHash: m.senderHash,
              msgType: 'sticker',
              text: parsed.label || 'ملصق',
              sticker: parsed,
              replyTo: parsed.replyTo,
              forwarded: Boolean(parsed.forwarded),
              reactions,
              deletedFor: m.deletedFor,
              ciphertext: m.ciphertext,
              iv: m.iv,
              createdAtMs,
              pending: m.pending,
            };
          }

          if (msgType === 'album') {
            const parsed = JSON.parse(decrypted) as EncryptedMediaPayload;
            const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
            const sig = `${m.iv}:${rawItems.length}:${rawItems.reduce((s, it) => s + it.data.length, 0)}`;
            let cached = albumUrlCacheRef.current.get(m.id);
            if (!cached || cached.sig !== sig) {
              if (cached) cached.urls.forEach((u) => URL.revokeObjectURL(u));
              const urls = rawItems.map((it) => base64ToBlobUrl(it.data, it.mime));
              cached = { sig, urls };
              albumUrlCacheRef.current.set(m.id, cached);
            }
            const album: DecodedAlbumItem[] = rawItems.map((it, idx) => ({
              mime: it.mime,
              base64: it.data,
              url: cached!.urls[idx],
              width: it.width,
              height: it.height,
            }));
            return {
              id: m.id,
              senderHash: m.senderHash,
              msgType: 'album',
              text: parsed.caption ?? '',
              caption: parsed.caption,
              replyTo: parsed.replyTo,
              forwarded: Boolean(parsed.forwarded),
              reactions,
              album,
              listenedBy: m.listenedBy,
              deletedFor: m.deletedFor,
              ciphertext: m.ciphertext,
              iv: m.iv,
              createdAtMs,
              pending: m.pending,
            };
          }

          if (
            msgType === 'image' ||
            msgType === 'audio' ||
            msgType === 'video' ||
            msgType === 'file'
          ) {
            const parsed = JSON.parse(decrypted) as EncryptedMediaPayload;
            const data = parsed.data ?? '';
            const mime = parsed.mime ?? 'application/octet-stream';
            const sig = `${m.iv}:${data.length}`;
            let cached = mediaUrlCacheRef.current.get(m.id);
            if (!cached || cached.sig !== sig) {
              if (cached) URL.revokeObjectURL(cached.url);
              const url = base64ToBlobUrl(data, mime);
              cached = { sig, url };
              mediaUrlCacheRef.current.set(m.id, cached);
            }
            return {
              id: m.id,
              senderHash: m.senderHash,
              msgType,
              text: parsed.caption ?? '',
              caption: parsed.caption,
              replyTo: parsed.replyTo,
              forwarded: Boolean(parsed.forwarded),
              reactions,
              listenedBy: m.listenedBy,
              deletedFor: m.deletedFor,
              media: {
                mime,
                base64: data,
                url: cached.url,
                width: parsed.width,
                height: parsed.height,
                durationSec: parsed.durationSec,
                waveform: parsed.waveform,
                fileName: parsed.fileName,
                sizeBytes: parsed.sizeBytes,
              },
              ciphertext: m.ciphertext,
              iv: m.iv,
              createdAtMs,
              pending: m.pending,
            };
          }

          let plainText = decrypted;
          let replyQuote: ReplyQuote | undefined;
          let isForwarded = false;
          let isEdited = Boolean(editedAtMs);
          if (decrypted.startsWith('{')) {
            try {
              const maybeEnv = JSON.parse(decrypted) as Partial<EncryptedTextPayload>;
              if (maybeEnv && maybeEnv.v === 1 && maybeEnv.type === 'text' && typeof maybeEnv.text === 'string') {
                plainText = maybeEnv.text;
                replyQuote = maybeEnv.replyTo;
                isForwarded = Boolean(maybeEnv.forwarded);
                isEdited = isEdited || Boolean(maybeEnv.edited);
              }
            } catch {
              // Legacy raw text starting with '{'
            }
          }
          return {
            id: m.id,
            senderHash: m.senderHash,
            msgType: 'text',
            text: plainText,
            replyTo: replyQuote,
            forwarded: isForwarded,
            edited: isEdited,
            editedAtMs,
            reactions,
            deletedFor: m.deletedFor,
            ciphertext: m.ciphertext,
            iv: m.iv,
            createdAtMs,
            pending: m.pending,
          };
        } catch {
          return {
            id: m.id,
            senderHash: m.senderHash,
            msgType,
            text: 'تعذر فك تشفير هذه الرسالة.',
            reactions,
            deletedFor: m.deletedFor,
            ciphertext: m.ciphertext,
            iv: m.iv,
            createdAtMs,
            pending: m.pending,
            failedToDecrypt: true,
          };
        }
      }),
    ).then((decoded) => {
      if (cancelled) return;
      setMessages(decoded);
      if (activeConv && decoded.length > 0) {
        const last = decoded[decoded.length - 1];
        if (!last.pending && !last.failedToDecrypt) {
          setLastPreviewsMap(
            saveLastPreview(activeConv.id, {
              text: buildPreviewLabel(last).slice(0, 80),
              senderHash: last.senderHash,
              msgType: last.msgType,
              atMs: last.createdAtMs,
              isDeleted: Boolean(last.deletedForEveryone),
            }),
          );
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activeConv?.id, convKey, identity, rawMessages]);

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

  const inChatMatches = useMemo(() => {
    const q = inChatQuery.trim().toLowerCase();
    if (!q) return [];
    return messages
      .filter((m) => {
        if (m.deletedForEveryone || m.failedToDecrypt) return false;
        return (
          m.text.toLowerCase().includes(q) ||
          (m.caption && m.caption.toLowerCase().includes(q)) ||
          (m.media?.fileName && m.media.fileName.toLowerCase().includes(q))
        );
      })
      .map((m) => m.id);
  }, [inChatQuery, messages]);

  useEffect(() => {
    setInChatMatchIdx(inChatMatches.length > 0 ? inChatMatches.length - 1 : 0);
  }, [inChatQuery, inChatMatches.length]);

  const pinnedMessages = useMemo(() => {
    const ids = activeConv?.pinnedMessageIds ?? [];
    return ids.map((id) => messages.find((m) => m.id === id)).filter((m): m is PlainMessage => Boolean(m));
  }, [activeConv?.pinnedMessageIds, messages]);

  const starredMessagesInChat = useMemo(() => {
    const set = new Set(starredMsgIds);
    return messages.filter((m) => set.has(m.id));
  }, [messages, starredMsgIds]);

  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToastText(text);
    toastTimerRef.current = window.setTimeout(() => setToastText(null), 2200);
  }, []);

  const handleJumpToMessage = useCallback(
    (msgId: string) => {
      if (msgId.startsWith('status:')) {
        showToast('هذا رد على حالة');
        return;
      }
      const el = msgRefs.current[msgId];
      if (!el) {
        showToast('الرسالة خارج النطاق المحمّل حالياً');
        return;
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(msgId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => setHighlightedMsgId(null), 1750);
    },
    [showToast],
  );

  const sendWithDurableOutbox = useCallback(
    async (params: {
      convId: string;
      msgType: MessageType;
      ciphertext: string;
      iv: string;
      previewLabel: string;
      mediaMime?: string;
      offlineMessage?: string;
    }): Promise<{ msgId: string; status: 'sent' | 'queued'; errorText?: string }> => {
      if (!identity) {
        throw new Error('الحساب غير جاهز لإرسال الرسالة.');
      }
      const msgId = generateDocId('m');
      if (
        params.msgType === 'image' ||
        params.msgType === 'album' ||
        params.msgType === 'audio' ||
        params.msgType === 'video' ||
        params.msgType === 'file' ||
        params.msgType === 'sticker'
      ) {
        await saveEncryptedChatMedia({
          phoneHash: identity.phoneHash,
          convId: params.convId,
          msg: {
            id: msgId,
            senderHash: identity.phoneHash,
            ciphertext: params.ciphertext,
            iv: params.iv,
            msgType: params.msgType,
          },
          mime: params.mediaMime,
        });
      }

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const offlineText =
        params.offlineMessage ??
        'أنت غير متصل حالياً — حُفظت الرسالة وسيتم إرسالها عند عودة الإنترنت.';

      const queued = await enqueueOutboxMessage({
        id: msgId,
        phoneHash: identity.phoneHash,
        convId: params.convId,
        senderHash: identity.phoneHash,
        msgType: params.msgType,
        ciphertext: params.ciphertext,
        iv: params.iv,
        previewLabel: params.previewLabel,
        status: isOffline ? 'failed' : 'pending',
        lastError: isOffline ? offlineText : undefined,
      });

      if (isOffline) {
        setFailedOutbox((prev) => [
          ...prev.filter((x) => x.id !== msgId),
          mapOutboxToFailedItem(queued),
        ]);
        return { msgId, status: 'queued', errorText: offlineText };
      }

      const result = await dispatchOutboxItem(queued);
      if (result === 'sent') {
        setFailedOutbox((prev) => prev.filter((x) => x.id !== msgId));
        return { msgId, status: 'sent' };
      }

      const remaining = await listPendingOutboxForAccount(identity.phoneHash);
      setFailedOutbox(remaining.map(mapOutboxToFailedItem));
      const stored = remaining.find((q) => q.id === msgId);
      const errorText = stored?.lastError ?? 'تعذر الإرسال — حُفظت الرسالة في قائمة الانتظار.';
      return { msgId, status: 'queued', errorText };
    },
    [identity],
  );

  const handleReplyToStatus = useCallback(
    async (status: StatusUpdateDoc, replyText: string) => {
      if (!identity || !accountDoc || !myPrivateKey) {
        throw new Error('الحساب غير جاهز لإرسال الرد.');
      }
      const cleanReply = replyText.trim();
      if (!cleanReply) return;

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const peerAcc =
        peerAccountsMap[status.authorHash] ??
        (isOffline ? null : await fetchPhoneAccountByHash(status.authorHash));
      if (!peerAcc) {
        throw new Error(
          isOffline
            ? 'لا تتوفر مفاتيح صاحب الحالة محلياً أثناء انقطاع الإنترنت.'
            : 'تعذر العثور على صاحب الحالة.',
        );
      }

      const existingConv =
        conversations.find(
          (c) => !c.isSelf && c.members.includes(status.authorHash),
        ) ?? null;

      if (!existingConv && isOffline) {
        throw new Error('لا يمكن بدء محادثة جديدة أثناء انقطاع الإنترنت.');
      }

      const targetConv =
        existingConv ??
        (await startOrOpenConversation(
          {
            phoneHash: identity.phoneHash,
            displayName: identity.displayName,
            publicKeySpki: accountDoc.publicKeySpki,
            keyFingerprint: accountDoc.keyFingerprint,
          },
          {
            phoneHash: peerAcc.phoneHash,
            displayName: peerAcc.displayName,
            publicKeySpki: peerAcc.publicKeySpki,
            keyFingerprint: peerAcc.keyFingerprint,
          },
        ));
      if (!existingConv) onConversationCreated?.(targetConv);

      const targetKey = await deriveConversationKey(
        myPrivateKey,
        peerAcc.publicKeySpki,
        targetConv.id,
      );

      const statusPreview =
        status.kind === 'image'
          ? status.caption?.trim() || 'صورة'
          : status.kind === 'video'
            ? status.caption?.trim() || 'فيديو'
            : (status.text ?? '').trim().slice(0, 90) || 'حالة نصية';

      const replyQuote: ReplyQuote = {
        id: `status:${status.id}`,
        senderHash: status.authorHash,
        senderName: status.authorName,
        msgType: status.kind === 'image' ? 'image' : status.kind === 'video' ? 'video' : 'text',
        preview: statusPreview,
      };

      const payload: EncryptedTextPayload = {
        v: 1,
        type: 'text',
        text: cleanReply,
        replyTo: replyQuote,
      };
      const { ciphertext, iv } = await encryptMessageText(targetKey, JSON.stringify(payload));
      const outcome = await sendWithDurableOutbox({
        convId: targetConv.id,
        msgType: 'text',
        ciphertext,
        iv,
        previewLabel: cleanReply,
        offlineMessage: 'أنت غير متصل — حُفظ ردك في قائمة الانتظار وسيُرسل عند عودة الاتصال.',
      });
      if (outcome.status === 'queued') {
        return { convId: targetConv.id, queued: true };
      }
      return targetConv.id;
    },
    [accountDoc, conversations, identity, myPrivateKey, onConversationCreated, peerAccountsMap, sendWithDurableOutbox],
  );

  const stepInChatSearch = (dir: -1 | 1) => {
    if (inChatMatches.length === 0) return;
    const nextIdx = (inChatMatchIdx + dir + inChatMatches.length) % inChatMatches.length;
    setInChatMatchIdx(nextIdx);
    handleJumpToMessage(inChatMatches[nextIdx]);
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
    await onActivatePhone({ displayName: actName.trim() || 'مستخدم', phoneE164: e164 });
  };

  const clearTypingNow = useCallback(() => {
    if (typingClearTimerRef.current !== null) {
      window.clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = null;
    }
    if (activeConv && identity && !activeConv.isSelf && lastTypingSentRef.current > 0) {
      lastTypingSentRef.current = 0;
      void setConversationTyping(activeConv, identity.phoneHash, false);
    }
  }, [activeConv, identity]);

  const signalTyping = useCallback(() => {
    if (!activeConv || !identity || activeConv.isSelf || isBlockedAny) return;
    const now = Date.now();
    if (now - lastTypingSentRef.current > 2500) {
      lastTypingSentRef.current = now;
      void setConversationTyping(activeConv, identity.phoneHash, true);
    }
    if (typingClearTimerRef.current !== null) window.clearTimeout(typingClearTimerRef.current);
    typingClearTimerRef.current = window.setTimeout(() => clearTypingNow(), 3500);
  }, [activeConv, clearTypingNow, identity, isBlockedAny]);

  const handleStartReply = useCallback(
    (msg: PlainMessage) => {
      if (!identity) return;
      setEditingMsg(null);
      const isMineMsg = msg.senderHash === identity.phoneHash;
      setReplyTo({
        id: msg.id,
        senderHash: msg.senderHash,
        senderName: isMineMsg ? 'أنت' : activePeer?.name || 'مستخدم',
        msgType: msg.msgType,
        preview: buildPreviewLabel(msg).trim().slice(0, 110),
      });
      window.setTimeout(() => composerInputRef.current?.focus(), 60);
    },
    [activePeer?.name, identity],
  );

  const handleStartEdit = useCallback((msg: PlainMessage) => {
    setReplyTo(null);
    setEditingMsg(msg);
    setDraft(msg.text);
    window.setTimeout(() => composerInputRef.current?.focus(), 60);
  }, []);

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
        // Ignore
      }
    },
    [showToast],
  );

  const handleDeleteForMe = useCallback(
    async (msgId: string) => {
      if (!activeConv || !identity) return;
      try {
        await deleteMessageForMe(activeConv.id, msgId, identity.phoneHash);
        if (replyTo?.id === msgId) setReplyTo(null);
        showToast('تم حذف الرسالة لديك');
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر حذف الرسالة.');
      }
    },
    [activeConv, identity, replyTo?.id, showToast],
  );

  const handleDeleteForEveryone = useCallback(
    async (msg: PlainMessage) => {
      if (!activeConv || !convKey) return;
      try {
        const tombstone: EncryptedTextPayload = { v: 1, type: 'text', text: '', deleted: true };
        const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(tombstone));
        await deleteMessageForEveryone({ convId: activeConv.id, msgId: msg.id, ciphertext, iv });
        if (replyTo?.id === msg.id) setReplyTo(null);
        if (editingMsg?.id === msg.id) {
          setEditingMsg(null);
          setDraft('');
        }
        showToast('تم حذف الرسالة لدى الجميع');
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر الحذف لدى الجميع.');
      }
    },
    [activeConv, convKey, editingMsg?.id, replyTo?.id, showToast],
  );

  const handleTogglePinMessage = useCallback(
    async (msgId: string) => {
      if (!activeConv) return;
      const current = activeConv.pinnedMessageIds ?? [];
      const exists = current.includes(msgId);
      const next = exists
        ? current.filter((id) => id !== msgId)
        : [msgId, ...current].slice(0, APP_LIMITS.maxPinnedMessages);
      try {
        await updatePinnedMessages(activeConv.id, next);
        showToast(exists ? 'تم إلغاء التثبيت' : 'تم تثبيت الرسالة');
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر تحديث التثبيت.');
      }
    },
    [activeConv, showToast],
  );

  const handleToggleStarMessage = useCallback(
    (msgId: string) => {
      const next = toggleStarredMsgId(msgId);
      setStarredMsgIds(next);
      showToast(next.includes(msgId) ? 'تم تمييز الرسالة بنجمة' : 'تمت إزالة النجمة');
    },
    [showToast],
  );

  const togglePinChat = useCallback((convId: string) => {
    setPinnedConvIds((prev) => {
      const next = prev.includes(convId) ? prev.filter((id) => id !== convId) : [convId, ...prev];
      writePinnedConvIds(next);
      return next;
    });
  }, []);

  const setChatMuteDuration = useCallback(
    (chatKey: string, duration: MuteDurationOption) => {
      const res = setChatMutedUntil(chatKey, duration, identity?.phoneHash);
      setMutedConvIds(res.mutedIds);
      setMutedUntilMap(res.mutedUntilMap);
      showToast(
        duration === 'unmute'
          ? 'تم تفعيل الإشعارات'
          : duration === '8h'
            ? 'تم الكتم لمدة 8 ساعات'
            : duration === '1w'
              ? 'تم الكتم لمدة أسبوع'
              : 'تم الكتم دائماً',
      );
    },
    [identity?.phoneHash, showToast],
  );

  const toggleMuteChat = useCallback(
    (convId: string) => {
      const currentlyMuted = isChatMutedNow(convId, mutedConvIds, mutedUntilMap);
      setChatMuteDuration(convId, currentlyMuted ? 'unmute' : 'forever');
    },
    [mutedConvIds, mutedUntilMap, setChatMuteDuration],
  );

  const toggleArchiveChat = useCallback(
    (convId: string) => {
      setArchivedConvIds((prev) => {
        const next = prev.includes(convId) ? prev.filter((id) => id !== convId) : [...prev, convId];
        writeArchivedConvIds(next);
        showToast(next.includes(convId) ? 'تمت الأرشفة' : 'تم إلغاء الأرشفة');
        return next;
      });
    },
    [showToast],
  );

  const handleToggleBlock = useCallback(async () => {
    if (!activeConv || !identity || activeConv.isSelf) return;
    const blocking = !isBlockedByMe;
    try {
      await setConversationBlocked(activeConv.id, identity.phoneHash, blocking);
      showToast(blocking ? 'تم حظر المستخدم' : 'تم إلغاء الحظر');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تحديث حالة الحظر.');
    }
  }, [activeConv, identity, isBlockedByMe, showToast]);

  const handleDeleteChatLocally = useCallback(() => {
    if (!activeConv) return;
    const lastMs = Math.max(Date.now(), activeConv.lastMessageAt?.toMillis?.() ?? 0);
    const next = { ...hiddenConvsMap, [activeConv.id]: lastMs };
    setHiddenConvsMap(next);
    writeHiddenConvsMap(next);
    setSelectedId(null);
    setMobileShowChat(false);
    showToast('تم إخفاء المحادثة من القائمة');
  }, [activeConv, hiddenConvsMap, showToast]);

  // Share location (free browser Geolocation API, E2EE encrypted!)
  const handleShareLocation = () => {
    setAttachMenuOpen(false);
    if (!activeConv || !convKey || !identity || isBlockedAny) return;
    if (!navigator.geolocation) {
      setChatError('المتصفح الحالي لا يدعم مشاركة الموقع.');
      return;
    }
    setPreparingMedia(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const loc: LocationPayload = {
            v: 1,
            type: 'location',
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            label: 'موقعي الحالي',
            replyTo: replyTo ?? undefined,
          };
          const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(loc));
          const outcome = await sendWithDurableOutbox({
            convId: activeConv.id,
            msgType: 'location',
            ciphertext,
            iv,
            previewLabel: 'موقع جغرافي',
            offlineMessage: 'أنت غير متصل — حُفظ الموقع في قائمة الانتظار وسيُرسل عند عودة الاتصال.',
          });
          setReplyTo(null);
          if (outcome.status === 'sent') {
            showToast('تم إرسال الموقع');
          } else {
            setChatError(outcome.errorText ?? 'حُفظ الموقع في قائمة الانتظار.');
          }
        } catch (err) {
          setChatError(err instanceof Error ? err.message : 'تعذر إرسال الموقع.');
        } finally {
          setPreparingMedia(false);
        }
      },
      () => {
        setPreparingMedia(false);
        setChatError('تعذر تحديد موقعك. يرجى السماح بصلاحية الموقع.');
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  // Share contact card
  const handleSendContactCard = async (contact: (typeof mergedContacts)[number]) => {
    setContactShareOpen(false);
    if (!activeConv || !convKey || !identity || isBlockedAny) return;
    setSending(true);
    try {
      const card: ContactCardPayload = {
        v: 1,
        type: 'contact',
        phoneHash: contact.phoneHash,
        displayName: contact.displayName,
        publicKeySpki: contact.publicKeySpki,
        keyFingerprint: contact.keyFingerprint,
        phoneDisplay: contact.phoneDisplay ?? undefined,
        replyTo: replyTo ?? undefined,
      };
      const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(card));
      const outcome = await sendWithDurableOutbox({
        convId: activeConv.id,
        msgType: 'contact',
        ciphertext,
        iv,
        previewLabel: contact.displayName || 'جهة اتصال',
        offlineMessage: 'أنت غير متصل — حُفظت جهة الاتصال في قائمة الانتظار وستُرسل عند عودة الاتصال.',
      });
      setReplyTo(null);
      if (outcome.status === 'sent') {
        showToast('تمت مشاركة جهة الاتصال');
      } else {
        setChatError(outcome.errorText ?? 'حُفظت جهة الاتصال في قائمة الانتظار.');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر مشاركة جهة الاتصال.');
    } finally {
      setSending(false);
    }
  };

  // Send encrypted WhatsApp-style sticker
  const handleSendSticker = async (stk: SelectedSticker) => {
    setEmojiPickerOpen(false);
    if (!activeConv || !convKey || !identity || isBlockedAny || sending) return;
    setSending(true);
    setChatError(null);
    try {
      const payload: StickerPayload = {
        v: 1,
        type: 'sticker',
        kind: stk.kind,
        emoji: stk.emoji,
        label: stk.label,
        bg: stk.bg,
        mime: stk.mime,
        data: stk.data,
        replyTo: replyTo ?? undefined,
      };
      const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(payload));
      const outcome = await sendWithDurableOutbox({
        convId: activeConv.id,
        msgType: 'sticker',
        ciphertext,
        iv,
        previewLabel: stk.label || stk.emoji || 'ملصق',
        mediaMime: stk.mime,
        offlineMessage: 'أنت غير متصل — حُفظ الملصق المشفّر محلياً وسيُرسل عند عودة الاتصال.',
      });
      setReplyTo(null);
      if (outcome.status === 'queued') {
        setChatError(outcome.errorText ?? 'حُفظ الملصق في قائمة الانتظار.');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر إرسال الملصق.');
    } finally {
      setSending(false);
    }
  };

  // Multi-select bulk actions
  const toggleSelectedMsg = (msgId: string) => {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
      return next;
    });
  };

  const selectedMessagesList = useMemo(
    () => messages.filter((m) => selectedMsgIds.has(m.id)),
    [messages, selectedMsgIds],
  );

  const handleBulkCopy = async () => {
    const joined = selectedMessagesList
      .filter((m) => !m.deletedForEveryone && !m.failedToDecrypt)
      .map((m) => (m.msgType === 'text' ? m.text : m.caption || '').trim())
      .filter(Boolean)
      .join('\n');
    if (!joined) return;
    try {
      await navigator.clipboard.writeText(joined);
      showToast(`تم نسخ ${selectedMessagesList.length} رسائل`);
    } catch {
      // Ignore
    }
    setSelectMode(false);
    setSelectedMsgIds(new Set());
  };

  const handleBulkDeleteForMe = async () => {
    if (!activeConv || !identity || selectedMessagesList.length === 0) return;
    try {
      await Promise.all(
        selectedMessagesList.map((m) => deleteMessageForMe(activeConv.id, m.id, identity.phoneHash)),
      );
      showToast(`تم حذف ${selectedMessagesList.length} رسائل لديك`);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر حذف الرسائل.');
    }
    setSelectMode(false);
    setSelectedMsgIds(new Set());
  };

  // Forwarding
  const forwardTargets = useMemo<ForwardTarget[]>(() => {
    if (!identity) return [];
    const list: ForwardTarget[] = [];
    const seenPeers = new Set<string>();
    for (const conv of conversations) {
      const peer = getPeerInfo(
        conv,
        identity.phoneHash,
        identity.phoneNumber,
        phoneMap,
        savedContactsByHash,
        peerAccountsMap,
      );
      seenPeers.add(peer.phoneHash);
      list.push({
        key: `conv:${conv.id}`,
        convId: conv.id,
        peerPhoneHash: peer.phoneHash,
        displayName: peer.name,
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
        phoneDisplay: c.phoneDisplay,
        publicKeySpki: c.publicKeySpki,
        keyFingerprint: c.keyFingerprint,
        isSelf: false,
      });
    }
    return list;
  }, [conversations, identity, mergedContacts, peerAccountsMap, phoneMap, savedContactsByHash]);

  const serializeMessageForForward = (msg: PlainMessage): string => {
    if (msg.msgType === 'contact' && msg.contactCard) {
      return JSON.stringify({ ...msg.contactCard, replyTo: undefined, forwarded: true });
    }
    if (msg.msgType === 'location' && msg.location) {
      return JSON.stringify({ ...msg.location, replyTo: undefined, forwarded: true });
    }
    if (msg.msgType === 'sticker' && msg.sticker) {
      return JSON.stringify({ ...msg.sticker, replyTo: undefined, forwarded: true });
    }
    if (msg.msgType === 'album' && msg.album) {
      const payload: EncryptedMediaPayload = {
        v: 1,
        type: 'album',
        items: msg.album.map((it) => ({ mime: it.mime, data: it.base64, width: it.width, height: it.height })),
        caption: msg.caption,
        forwarded: true,
      };
      return JSON.stringify(payload);
    }
    if ((msg.msgType === 'image' || msg.msgType === 'audio' || msg.msgType === 'video' || msg.msgType === 'file') && msg.media) {
      const payload: EncryptedMediaPayload = {
        v: 1,
        type: msg.msgType,
        mime: msg.media.mime,
        data: msg.media.base64,
        width: msg.media.width,
        height: msg.media.height,
        durationSec: msg.media.durationSec,
        waveform: msg.media.waveform,
        fileName: msg.media.fileName,
        sizeBytes: msg.media.sizeBytes,
        caption: msg.caption,
        forwarded: true,
      };
      return JSON.stringify(payload);
    }
    const payload: EncryptedTextPayload = { v: 1, type: 'text', text: msg.text, forwarded: true };
    return JSON.stringify(payload);
  };

  const handleConfirmForward = useCallback(
    async (selected: ForwardTarget[]) => {
      const msgsToForward = bulkForwardMsgs ?? (forwardMsg ? [forwardMsg] : []);
      if (msgsToForward.length === 0 || !identity || !accountDoc || !myPrivateKey || selected.length === 0) return;
      setForwarding(true);
      setChatError(null);
      try {
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        let lastOpenedConv: ThreadRecord | null = null;
        let sentCount = 0;
        let queuedCount = 0;
        let skippedNewOfflineCount = 0;
        let lastQueuedError: string | null = null;

        for (const target of selected) {
          let targetConv = target.convId
            ? conversations.find((c) => c.id === target.convId) ?? null
            : null;
          if (!targetConv) {
            if (isOffline) {
              skippedNewOfflineCount += 1;
              continue;
            }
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
          const targetKey = await deriveConversationKey(myPrivateKey, target.publicKeySpki, targetConv.id);
          for (const m of msgsToForward) {
            const { ciphertext, iv } = await encryptMessageText(targetKey, serializeMessageForForward(m));
            const outcome = await sendWithDurableOutbox({
              convId: targetConv.id,
              msgType: m.msgType,
              ciphertext,
              iv,
              previewLabel: buildForwardPreviewLabel(m),
              mediaMime: m.media?.mime ?? m.album?.[0]?.mime ?? m.sticker?.mime,
              offlineMessage: 'أنت غير متصل — حُفظت الرسالة المحوّلة في قائمة الانتظار وستُرسل عند عودة الاتصال.',
            });
            if (outcome.status === 'sent') {
              sentCount += 1;
            } else {
              queuedCount += 1;
              lastQueuedError = outcome.errorText ?? lastQueuedError;
            }
          }
          lastOpenedConv = targetConv;
        }

        if (sentCount === 0 && queuedCount === 0 && skippedNewOfflineCount > 0) {
          setChatError('لا يمكن بدء محادثة جديدة أثناء انقطاع الإنترنت.');
          return;
        }

        setForwardMsg(null);
        setBulkForwardMsgs(null);
        setSelectMode(false);
        setSelectedMsgIds(new Set());

        if (queuedCount > 0 || skippedNewOfflineCount > 0) {
          const msg =
            lastQueuedError ??
            'حُفظت الرسائل المحوّلة في قائمة الانتظار وستُرسل عند عودة الاتصال.';
          setChatError(
            skippedNewOfflineCount > 0
              ? `${msg} (تم تخطي ${skippedNewOfflineCount} محادثة جديدة لعدم توفر الاتصال)`
              : msg,
          );
          showToast(
            sentCount > 0
              ? `أُرسل ${sentCount} وحُفظ ${queuedCount} بالانتظار`
              : `حُفظ ${queuedCount} بالانتظار للإرسال`,
          );
        } else {
          showToast(selected.length === 1 ? 'تم التحويل بنجاح' : `تم التحويل إلى ${selected.length} جهات`);
        }

        if (selected.length === 1 && lastOpenedConv && lastOpenedConv.id !== activeConv?.id) {
          setSelectedId(lastOpenedConv.id);
          setSidebarTab('chats');
          setMobileShowChat(true);
        }
      } catch (err) {
        setChatError(err instanceof Error ? err.message : 'تعذر التحويل.');
      } finally {
        setForwarding(false);
      }
    },
    [accountDoc, activeConv?.id, bulkForwardMsgs, conversations, forwardMsg, identity, myPrivateKey, onConversationCreated, sendWithDurableOutbox, showToast],
  );

  // Send / Edit text
  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !activeConv || !convKey || !identity || sending || isBlockedAny) return;
    if (trimmed.length > APP_LIMITS.maxPlaintextLength) {
      setChatError('النص طويل جداً (الحد الأقصى 2000 حرف).');
      return;
    }
    clearTypingNow();
    setEmojiPickerOpen(false);
    setSending(true);
    setSendingPhase('encrypting');
    setChatError(null);
    try {
      if (editingMsg) {
        const editedPayload: EncryptedTextPayload = {
          v: 1,
          type: 'text',
          text: trimmed,
          replyTo: editingMsg.replyTo,
          edited: true,
        };
        const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(editedPayload));
        setSendingPhase('sending');
        await editEncryptedMessage({ convId: activeConv.id, msgId: editingMsg.id, ciphertext, iv });
        setEditingMsg(null);
        setDraft('');
        showToast('تم تعديل الرسالة');
      } else {
        const payloadToEncrypt = replyTo
          ? JSON.stringify({ v: 1, type: 'text', text: trimmed, replyTo } satisfies EncryptedTextPayload)
          : trimmed;
        const msgId = generateDocId('m');
        const { ciphertext, iv } = await encryptMessageText(convKey, payloadToEncrypt);
        const queued = await enqueueOutboxMessage({
          id: msgId,
          phoneHash: identity.phoneHash,
          convId: activeConv.id,
          senderHash: identity.phoneHash,
          msgType: 'text',
          ciphertext,
          iv,
          previewLabel: trimmed,
          status: 'pending',
        });
        try {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            throw new Error('أنت غير متصل حالياً — حُفظت الرسالة وسيتم إرسالها عند عودة الإنترنت.');
          }
          setSendingPhase('sending');
          await sendEncryptedMessage({
            msgId,
            convId: activeConv.id,
            senderHash: identity.phoneHash,
            ciphertext,
            iv,
            msgType: 'text',
            pushRecipientIds: activeConv.members.filter((h) => h !== identity.phoneHash),
          });
          await removeOutboxItem(msgId);
          setDraft('');
          setReplyTo(null);
        } catch (err) {
          const errText = err instanceof Error ? err.message : 'فشل الإرسال — حُفظت في قائمة الانتظار.';
          await enqueueOutboxMessage({
            ...queued,
            status: 'failed',
            lastError: errText,
          });
          setFailedOutbox((prev) => [
            ...prev.filter((x) => x.id !== msgId),
            {
              id: msgId,
              convId: activeConv.id,
              msgType: 'text',
              text: trimmed,
              payloadToEncrypt,
              ciphertext,
              iv,
              createdAtMs: queued.createdAtMs,
              status: 'failed',
              errorText: errText,
            },
          ]);
          setDraft('');
          setReplyTo(null);
          setChatError(errText);
        }
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تنفيذ العملية.');
    } finally {
      setSending(false);
      setSendingPhase(null);
    }
  };

  const handleRetryFailedItem = async (item: FailedOutboxItem) => {
    if (!convKey || !identity || sending || item.convId !== activeConv?.id) return;
    setSending(true);
    setChatError(null);
    try {
      let ciphertext = item.ciphertext;
      let iv = item.iv;
      if ((!ciphertext || !iv) && item.payloadToEncrypt) {
        const enc = await encryptMessageText(convKey, item.payloadToEncrypt);
        ciphertext = enc.ciphertext;
        iv = enc.iv;
      }
      if (!ciphertext || !iv) {
        throw new Error('تعذر استعادة بيانات الرسالة المشفّرة.');
      }
      const queued = await enqueueOutboxMessage({
        id: item.id,
        phoneHash: identity.phoneHash,
        convId: item.convId,
        senderHash: identity.phoneHash,
        msgType: item.msgType,
        ciphertext,
        iv,
        previewLabel: item.text,
        status: 'pending',
      });
      const result = await dispatchOutboxItem(queued);
      if (result === 'sent') {
        setFailedOutbox((prev) => prev.filter((x) => x.id !== item.id));
        showToast('تمت إعادة الإرسال بنجاح');
      } else {
        setChatError('ما زال الإرسال غير متاح — بقيت الرسالة محفوظة في الانتظار.');
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'ما زال الإرسال غير متاح.');
    } finally {
      setSending(false);
    }
  };

  // Attachments
  const clearPendingAttachment = () => {
    if (pendingAttachment?.previewUrl) URL.revokeObjectURL(pendingAttachment.previewUrl);
    if (pendingAttachment?.items) pendingAttachment.items.forEach((it) => URL.revokeObjectURL(it.previewUrl));
    setPendingAttachment(null);
    setAttachmentCaption('');
    [imageInputRef, cameraInputRef, albumInputRef, videoInputRef, docInputRef].forEach((r) => {
      if (r.current) r.current.value = '';
    });
  };

  const handleSingleImageSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachMenuOpen(false);
    setChatError(null);
    setPreparingMedia(true);
    try {
      const compressed = await compressImageForE2ee(file);
      clearPendingAttachment();
      setPendingAttachment({
        kind: 'image',
        ...compressed,
        previewUrl: base64ToBlobUrl(compressed.base64, compressed.mime),
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تجهيز الصورة.');
    } finally {
      setPreparingMedia(false);
      e.target.value = '';
    }
  };

  const handleAlbumSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, APP_LIMITS.maxAlbumImages);
    if (files.length === 0) return;
    setAttachMenuOpen(false);
    setChatError(null);
    setPreparingMedia(true);
    try {
      if (files.length === 1) {
        const compressed = await compressImageForE2ee(files[0]);
        clearPendingAttachment();
        setPendingAttachment({
          kind: 'image',
          ...compressed,
          previewUrl: base64ToBlobUrl(compressed.base64, compressed.mime),
        });
        return;
      }
      const budget = Math.floor(APP_LIMITS.maxRawMediaBytes / files.length);
      const prepared = await Promise.all(
        files.map(async (f) => {
          const c = await compressImageForE2ee(f, budget, 680);
          return { ...c, previewUrl: base64ToBlobUrl(c.base64, c.mime) };
        }),
      );
      clearPendingAttachment();
      setPendingAttachment({ kind: 'album', items: prepared, sizeBytes: prepared.reduce((s, it) => s + it.sizeBytes, 0) });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تجهيز الألبوم.');
    } finally {
      setPreparingMedia(false);
      e.target.value = '';
    }
  };

  const handleVideoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachMenuOpen(false);
    setChatError(null);
    setPreparingMedia(true);
    try {
      const prepared = await prepareVideoForE2ee(file);
      clearPendingAttachment();
      setPendingAttachment({
        kind: 'video',
        ...prepared,
        previewUrl: base64ToBlobUrl(prepared.base64, prepared.mime),
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تجهيز الفيديو.');
    } finally {
      setPreparingMedia(false);
      e.target.value = '';
    }
  };

  const handleDocSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAttachMenuOpen(false);
    setChatError(null);
    setPreparingMedia(true);
    try {
      const prepared = await prepareDocumentForE2ee(file);
      clearPendingAttachment();
      setPendingAttachment({ kind: 'file', ...prepared });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر تجهيز المستند.');
    } finally {
      setPreparingMedia(false);
      e.target.value = '';
    }
  };

  const handleSendPendingAttachment = async () => {
    if (!pendingAttachment || !activeConv || !convKey || !identity || sending || isBlockedAny) return;
    setSending(true);
    setSendingPhase('encrypting');
    setChatError(null);
    try {
      let payload: EncryptedMediaPayload;
      if (pendingAttachment.kind === 'album' && pendingAttachment.items) {
        const items: AlbumMediaItem[] = pendingAttachment.items.map((it) => ({
          mime: it.mime,
          data: it.base64,
          width: it.width,
          height: it.height,
        }));
        payload = { v: 1, type: 'album', items, caption: attachmentCaption.trim() || undefined, replyTo: replyTo ?? undefined };
      } else {
        payload = {
          v: 1,
          type: pendingAttachment.kind,
          mime: pendingAttachment.mime,
          data: pendingAttachment.base64,
          width: pendingAttachment.width,
          height: pendingAttachment.height,
          fileName: pendingAttachment.fileName,
          sizeBytes: pendingAttachment.sizeBytes,
          caption: attachmentCaption.trim() || undefined,
          replyTo: replyTo ?? undefined,
        };
      }
      const msgId = generateDocId('m');
      const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(payload));
      const previewLabel =
        pendingAttachment.kind === 'image'
          ? 'صورة'
          : pendingAttachment.kind === 'album'
            ? 'ألبوم صور'
            : pendingAttachment.kind === 'video'
              ? 'فيديو'
              : pendingAttachment.fileName || 'مستند';
      await saveEncryptedChatMedia({
        phoneHash: identity.phoneHash,
        convId: activeConv.id,
        msg: {
          id: msgId,
          senderHash: identity.phoneHash,
          ciphertext,
          iv,
          msgType: pendingAttachment.kind,
        },
        mime: pendingAttachment.mime,
      });
      const queued = await enqueueOutboxMessage({
        id: msgId,
        phoneHash: identity.phoneHash,
        convId: activeConv.id,
        senderHash: identity.phoneHash,
        msgType: pendingAttachment.kind,
        ciphertext,
        iv,
        previewLabel,
        status: 'pending',
      });
      try {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          throw new Error('أنت غير متصل — حُفظ المرفق المشفّر محلياً وسيُرسل عند عودة الاتصال.');
        }
        setSendingPhase('sending');
        await sendEncryptedMessage({
          msgId,
          convId: activeConv.id,
          senderHash: identity.phoneHash,
          ciphertext,
          iv,
          msgType: pendingAttachment.kind,
          pushRecipientIds: activeConv.members.filter((h) => h !== identity.phoneHash),
        });
        await removeOutboxItem(msgId);
        clearPendingAttachment();
        setReplyTo(null);
      } catch (sendErr) {
        const errText = sendErr instanceof Error ? sendErr.message : 'تعذر إرسال المرفق.';
        await enqueueOutboxMessage({ ...queued, status: 'failed', lastError: errText });
        setFailedOutbox((prev) => [
          ...prev.filter((x) => x.id !== msgId),
          {
            id: msgId,
            convId: activeConv.id,
            msgType: pendingAttachment.kind,
            text: previewLabel,
            ciphertext,
            iv,
            createdAtMs: queued.createdAtMs,
            status: 'failed',
            errorText: errText,
          },
        ]);
        clearPendingAttachment();
        setReplyTo(null);
        setChatError(errText);
      }
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'تعذر إرسال المرفق.');
    } finally {
      setSending(false);
      setSendingPhase(null);
    }
  };

  // Voice Note Live Waveform Recording
  const stopAudioResources = () => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recordHeartbeatRef.current !== null) {
      window.clearInterval(recordHeartbeatRef.current);
      recordHeartbeatRef.current = null;
    }
    if (recordConvRef.current && identity) {
      void setConversationRecording(recordConvRef.current, identity.phoneHash, false);
      recordConvRef.current = null;
    }
    if (analyserRafRef.current !== null) {
      cancelAnimationFrame(analyserRafRef.current);
      analyserRafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (recordStreamRef.current) {
      recordStreamRef.current.getTracks().forEach((t) => t.stop());
      recordStreamRef.current = null;
    }
  };

  const beginVoiceRecordInternal = async () => {
    if (!activeConv || !convKey || !identity || isRecording || sending || isBlockedAny) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setChatError('المتصفح لا يدعم التسجيل الصوتي.');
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
      waveformSamplesRef.current = [];
      recordCancelFlagRef.current = false;
      recordPausedRef.current = false;
      recordElapsedMsRef.current = 0;
      recordLastTickRef.current = Date.now();
      recorderRef.current = recorder;

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          let lastSampleAt = 0;
          const pump = (ts: number) => {
            if (!recordStreamRef.current) return;
            if (!recordPausedRef.current && ts - lastSampleAt > 90) {
              lastSampleAt = ts;
              analyser.getByteFrequencyData(dataArray);
              let sum = 0;
              for (let i = 0; i < dataArray.length; i += 1) sum += dataArray[i];
              const level = Math.min(1, Math.max(0.14, sum / (dataArray.length * 145)));
              waveformSamplesRef.current.push(level);
              setLiveBars((prev) => [...prev.slice(1), level]);
            }
            analyserRafRef.current = requestAnimationFrame(pump);
          };
          analyserRafRef.current = requestAnimationFrame(pump);
        }
      } catch {
        // Fallback
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const cancelled = recordCancelFlagRef.current;
        const durationSec = Math.max(1, Math.round(recordElapsedMsRef.current / 1000));
        const chunks = recordChunksRef.current;
        const mime = recordMimeRef.current;
        const rawSamples = waveformSamplesRef.current;
        stopAudioResources();
        setIsRecording(false);
        setIsRecordLocked(false);
        setIsRecordPaused(false);
        setRecordingSec(0);
        setLiveBars(Array(20).fill(0.18));
        recorderRef.current = null;
        if (cancelled || chunks.length === 0) return;
        void (async () => {
          const blob = new Blob(chunks, { type: mime });
          if (blob.size > APP_LIMITS.maxRawMediaBytes) {
            setChatError('التسجيل أكبر من 480 KB. يرجى تسجيل رسالة أقصر.');
            return;
          }
          setSending(true);
          setSendingPhase('encrypting');
          try {
            const base64 = await blobToBase64(blob);
            const payload: EncryptedMediaPayload = {
              v: 1,
              type: 'audio',
              mime: blob.type || mime,
              data: base64,
              durationSec,
              waveform: normalizeWaveformBars(rawSamples, 24),
              replyTo: replyTo ?? undefined,
            };
            const msgId = generateDocId('m');
            const { ciphertext, iv } = await encryptMessageText(convKey, JSON.stringify(payload));
            await saveEncryptedChatMedia({
              phoneHash: identity.phoneHash,
              convId: activeConv.id,
              msg: {
                id: msgId,
                senderHash: identity.phoneHash,
                ciphertext,
                iv,
                msgType: 'audio',
              },
              mime: blob.type || mime,
            });
            const queued = await enqueueOutboxMessage({
              id: msgId,
              phoneHash: identity.phoneHash,
              convId: activeConv.id,
              senderHash: identity.phoneHash,
              msgType: 'audio',
              ciphertext,
              iv,
              previewLabel: 'رسالة صوتية',
              status: 'pending',
            });
            try {
              if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                throw new Error('أنت غير متصل — حُفظ التسجيل المشفّر محلياً وسيُرسل عند عودة الاتصال.');
              }
              setSendingPhase('sending');
              await sendEncryptedMessage({
                msgId,
                convId: activeConv.id,
                senderHash: identity.phoneHash,
                ciphertext,
                iv,
                msgType: 'audio',
                pushRecipientIds: activeConv.members.filter((h) => h !== identity.phoneHash),
              });
              await removeOutboxItem(msgId);
              setReplyTo(null);
            } catch (sendErr) {
              const errText = sendErr instanceof Error ? sendErr.message : 'تعذر إرسال التسجيل.';
              await enqueueOutboxMessage({ ...queued, status: 'failed', lastError: errText });
              setFailedOutbox((prev) => [
                ...prev.filter((x) => x.id !== msgId),
                {
                  id: msgId,
                  convId: activeConv.id,
                  msgType: 'audio',
                  text: 'رسالة صوتية',
                  ciphertext,
                  iv,
                  createdAtMs: queued.createdAtMs,
                  status: 'failed',
                  errorText: errText,
                },
              ]);
              setReplyTo(null);
              setChatError(errText);
            }
          } catch (err) {
            setChatError(err instanceof Error ? err.message : 'تعذر إرسال التسجيل.');
          } finally {
            setSending(false);
            setSendingPhase(null);
          }
        })();
      };

      recorder.start(250);
      setIsRecording(true);
      setIsRecordPaused(false);
      setRecordingSec(0);
      clearTypingNow();
      recordConvRef.current = activeConv;
      void setConversationRecording(activeConv, identity.phoneHash, true);
      recordHeartbeatRef.current = window.setInterval(() => {
        if (!recordPausedRef.current && recordConvRef.current) {
          void setConversationRecording(recordConvRef.current, identity.phoneHash, true);
        }
      }, 3000);
      recordTimerRef.current = window.setInterval(() => {
        const now = Date.now();
        if (!recordPausedRef.current) recordElapsedMsRef.current += now - recordLastTickRef.current;
        recordLastTickRef.current = now;
        const elapsedSec = Math.floor(recordElapsedMsRef.current / 1000);
        setRecordingSec(elapsedSec);
        if (elapsedSec >= APP_LIMITS.maxAudioDurationSec) recorderRef.current?.stop();
      }, 200);
    } catch {
      stopAudioResources();
      setChatError('يرجى السماح بالوصول إلى الميكروفون.');
    }
  };

  const handleOpenCameraPicker = async () => {
    setAttachMenuOpen(false);
    if (!isCapacitorAndroid()) {
      cameraInputRef.current?.click();
      return;
    }
    const permsState = await checkNativeMediaPermissions();
    if (permsState.camera === 'granted') {
      cameraInputRef.current?.click();
      return;
    }
    setMediaRationale({
      kind: 'camera',
      permanentlyDenied: permsState.camera === 'permanently_denied',
      onGranted: () => cameraInputRef.current?.click(),
    });
  };

  const handleStartVoiceRecord = async () => {
    if (!activeConv || !convKey || !identity || isRecording || sending || isBlockedAny) return;
    if (isCapacitorAndroid()) {
      const permsState = await checkNativeMediaPermissions();
      if (permsState.microphone !== 'granted') {
        setMediaRationale({
          kind: 'microphone',
          permanentlyDenied: permsState.microphone === 'permanently_denied',
          onGranted: () => void beginVoiceRecordInternal(),
        });
        return;
      }
    }
    await beginVoiceRecordInternal();
  };

  const handleStartCallWithPermissions = async (conv: ThreadRecord, callType: CallType) => {
    if (!isCapacitorAndroid()) {
      await call.startCall(conv, callType);
      return;
    }
    const permsState = await checkNativeMediaPermissions();
    const needMic = permsState.microphone !== 'granted';
    const needCam = callType === 'video' && permsState.camera !== 'granted';
    if (!needMic && !needCam) {
      await call.startCall(conv, callType);
      return;
    }
    const kind =
      callType === 'video' && needCam && needMic
        ? 'camera_and_microphone'
        : needCam
          ? 'camera'
          : 'microphone';
    const permanentlyDenied =
      (needMic && permsState.microphone === 'permanently_denied') ||
      (needCam && permsState.camera === 'permanently_denied');
    setMediaRationale({
      kind,
      permanentlyDenied,
      onGranted: () => void call.startCall(conv, callType),
    });
  };

  const handleConfirmMediaRationale = async () => {
    const target = mediaRationale;
    setMediaRationale(null);
    if (!target) return;
    if (target.kind === 'camera') {
      const res = await requestNativeCameraPermission();
      if (res === 'granted') {
        target.onGranted();
      } else {
        showToast(
          res === 'permanently_denied'
            ? 'تم رفض إذن الكاميرا نهائياً — يمكنك تفعيله من إعدادات التطبيق.'
            : 'لم يتم منح إذن الكاميرا.',
        );
      }
      return;
    }
    if (target.kind === 'microphone') {
      const res = await requestNativeMicrophonePermission();
      if (res === 'granted') {
        target.onGranted();
      } else {
        showToast(
          res === 'permanently_denied'
            ? 'تم رفض إذن الميكروفون نهائياً — يمكنك تفعيله من إعدادات التطبيق.'
            : 'لم يتم منح إذن الميكروفون.',
        );
      }
      return;
    }
    const micRes = await requestNativeMicrophonePermission();
    if (micRes !== 'granted') {
      showToast(
        micRes === 'permanently_denied'
          ? 'تم رفض إذن الميكروفون نهائياً — يمكنك تفعيله من إعدادات التطبيق.'
          : 'لم يتم منح إذن الميكروفون لبدء المكالمة.',
      );
      return;
    }
    const camRes = await requestNativeCameraPermission();
    if (camRes !== 'granted') {
      showToast(
        camRes === 'permanently_denied'
          ? 'تم رفض إذن الكاميرا نهائياً — يمكنك تفعيله من إعدادات التطبيق.'
          : 'لم يتم منح إذن الكاميرا لمكالمة الفيديو.',
      );
      return;
    }
    target.onGranted();
  };

  const handleTogglePauseRecord = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (recordPausedRef.current) {
      recordPausedRef.current = false;
      recordLastTickRef.current = Date.now();
      if (rec.state === 'paused') rec.resume();
      if (recordConvRef.current && identity) {
        void setConversationRecording(recordConvRef.current, identity.phoneHash, true);
      }
      setIsRecordPaused(false);
    } else {
      recordPausedRef.current = true;
      if (rec.state === 'recording') rec.pause();
      if (recordConvRef.current && identity) {
        void setConversationRecording(recordConvRef.current, identity.phoneHash, false);
      }
      setIsRecordPaused(true);
    }
  };

  const handleStopAndSendVoice = () => {
    recordCancelFlagRef.current = false;
    setIsRecordLocked(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      // Permission still pending; lock hands-free so user can stop/send once ready
      setIsRecordLocked(true);
    }
  };

  const handleCancelVoice = () => {
    recordCancelFlagRef.current = true;
    setIsRecordLocked(false);
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      stopAudioResources();
      setIsRecording(false);
      setIsRecordLocked(false);
      setIsRecordPaused(false);
      setRecordingSec(0);
    }
  };

  // Contacts & New Chat
  const scheduleContactsCloudPush = useCallback(() => {
    if (!identity || !accountDoc || !myPrivateKey) return;
    if (contactsCloudPushTimerRef.current !== null) {
      window.clearTimeout(contactsCloudPushTimerRef.current);
    }
    const targetHash = identity.phoneHash;
    const targetSpki = accountDoc.publicKeySpki;
    const targetPriv = myPrivateKey;
    contactsCloudPushTimerRef.current = window.setTimeout(() => {
      contactsCloudPushTimerRef.current = null;
      void pushEncryptedContactsSnapshot({
        phoneHash: targetHash,
        myPrivateKey: targetPriv,
        myPublicKeySpki: targetSpki,
      });
    }, 650);
  }, [accountDoc, identity, myPrivateKey]);

  const runNativePhoneSync = useCallback(
    async (forceRefresh: boolean) => {
      if (!identity) return;
      if (!isOnline) {
        showToast('لا يوجد اتصال بالإنترنت — يتم عرض الجهات المحفوظة محلياً');
        return;
      }
      setSyncingContacts(true);
      setContactsError(null);
      setSyncProgress({ done: 0, total: 0 });
      try {
        const res = await syncDevicePhoneContacts({
          accountPhoneHash: identity.phoneHash,
          myE164: identity.phoneNumber,
          forceRefresh,
          requestPermission: true,
          onProgress: (done, total) => setSyncProgress({ done, total }),
        });
        if (res.status === 'ok') {
          setContactsPermDenied(false);
          setSavedContacts(res.savedContacts);
          setUnregisteredContacts(res.unregisteredContacts);
          if (accountDoc && myPrivateKey && res.discoveredCount > 0) {
            void pushEncryptedContactsSnapshot({
              phoneHash: identity.phoneHash,
              myPrivateKey,
              myPublicKeySpki: accountDoc.publicKeySpki,
              contacts: res.savedContacts,
            });
          }
          showToast(
            res.discoveredCount > 0
              ? `تم اكتشاف ${res.discoveredCount} حساب جديد من جهات الاتصال`
              : `تمت المزامنة (${res.savedContacts.length} مسجّل، ${res.unregisteredCount} لدعوتهم)`,
          );
        } else if (res.status === 'permission_denied') {
          setContactsPermDenied(true);
          setContactsConsentOpen(true);
          if (res.errorMessage) {
            setContactsError(res.errorMessage);
            showToast(res.errorMessage);
          }
        } else if (res.errorMessage) {
          setContactsError(res.errorMessage);
          showToast(res.errorMessage);
        }
      } finally {
        setSyncingContacts(false);
        setSyncProgress(null);
      }
    },
    [accountDoc, identity, isOnline, myPrivateKey, showToast],
  );

  const handleRequestPhoneSync = useCallback(() => {
    if (!identity) return;
    if (!isNativeContactsSupported()) {
      showToast('قراءة دفتر الهاتف متاحة داخل تطبيق Android APK — يمكنك الإضافة يدوياً بالرقم هنا');
      return;
    }
    const meta = readContactsSyncMeta(identity.phoneHash);
    if (!meta.phoneSyncConsent) {
      setContactsConsentOpen(true);
      return;
    }
    void runNativePhoneSync(true);
  }, [identity, runNativePhoneSync, showToast]);

  const handleConfirmPhoneSyncConsent = useCallback(() => {
    if (!identity) return;
    const meta = readContactsSyncMeta(identity.phoneHash);
    writeContactsSyncMeta({ ...meta, phoneSyncConsent: true }, identity.phoneHash);
    setContactsConsentOpen(false);
    void runNativePhoneSync(true);
  }, [identity, runNativePhoneSync]);

  const handleRefreshContacts = useCallback(async () => {
    if (!identity) return;
    if (!isOnline) {
      showToast('لا يوجد اتصال بالإنترنت — يتم عرض الجهات المحفوظة محلياً');
      return;
    }
    setSyncingContacts(true);
    setContactsError(null);
    try {
      // 1. Refresh public profiles (name/avatar) without overwriting local aliases
      const targetHashes = Array.from(
        new Set(mergedContacts.map((c) => c.phoneHash).filter((h) => h !== identity.phoneHash)),
      ).slice(0, 60);
      targetHashes.forEach((h) => fetchedPeerHashesRef.current.delete(h));
      const updates: { phoneHash: string; publicName: string; syncedAt: number }[] = [];
      for (let i = 0; i < targetHashes.length; i += 5) {
        const chunk = targetHashes.slice(i, i + 5);
        await Promise.all(
          chunk.map(async (h) => {
            try {
              const acc = await fetchPhoneAccountByHash(h);
              if (!acc) return;
              setPeerAccountsMap((prev) => ({ ...prev, [h]: acc }));
              updates.push({
                phoneHash: h,
                publicName: acc.displayName,
                syncedAt: Date.now(),
              });
            } catch {
              // Keep cached profile on error
            }
          }),
        );
      }
      if (updates.length > 0) {
        const synced = syncSavedContactsPublicProfiles(updates, identity.phoneHash);
        if (synced.changed) {
          setSavedContacts(synced.contacts);
        }
      }

      // 2. Pull & merge encrypted cross-device snapshot
      if (accountDoc && myPrivateKey) {
        const cloud = await pullAndMergeEncryptedContactsSnapshot({
          phoneHash: identity.phoneHash,
          myPrivateKey,
          myPublicKeySpki: accountDoc.publicKeySpki,
        });
        if (cloud.changed) setSavedContacts(cloud.contacts);
      }

      // 3. Re-read native phonebook if previously consented
      if (isNativeContactsSupported() && readContactsSyncMeta(identity.phoneHash).phoneSyncConsent) {
        const res = await syncDevicePhoneContacts({
          accountPhoneHash: identity.phoneHash,
          myE164: identity.phoneNumber,
          forceRefresh: true,
          requestPermission: false,
        });
        if (res.status === 'ok') {
          setSavedContacts(res.savedContacts);
          setUnregisteredContacts(res.unregisteredContacts);
        }
      }
      showToast('تم تحديث جهات الاتصال');
    } finally {
      setSyncingContacts(false);
    }
  }, [accountDoc, identity, isOnline, mergedContacts, myPrivateKey, showToast]);

  // Step-by-step Android hardware back button handling inside the vault workspace.
  useEffect(() => {
    if (!onRegisterBackHandler) return undefined;
    const handleBack = (): boolean => {
      if (mediaRationale) {
        setMediaRationale(null);
        return true;
      }
      if (contactsConsentOpen) {
        setContactsConsentOpen(false);
        return true;
      }
      if (verifyOpen) {
        setVerifyOpen(false);
        return true;
      }
      if (confirmClearOpen) {
        setConfirmClearOpen(false);
        return true;
      }
      if (editingContact) {
        setEditingContact(null);
        return true;
      }
      if (wallpaperModalTarget) {
        setWallpaperModalTarget(null);
        return true;
      }
      if (createChannelOpen) {
        setCreateChannelOpen(false);
        return true;
      }
      if (createGroupOpen) {
        setCreateGroupOpen(false);
        return true;
      }
      if (newChatOpen) {
        setNewChatOpen(false);
        return true;
      }
      if (contactShareOpen) {
        setContactShareOpen(false);
        return true;
      }
      if (infoModalMsg) {
        setInfoModalMsg(null);
        return true;
      }
      if (chatInfoOpen) {
        setChatInfoOpen(false);
        return true;
      }
      if (emojiPickerOpen) {
        setEmojiPickerOpen(false);
        return true;
      }
      if (attachMenuOpen) {
        setAttachMenuOpen(false);
        return true;
      }
      if (newMenuOpen) {
        setNewMenuOpen(false);
        return true;
      }
      if (inChatSearchOpen) {
        setInChatSearchOpen(false);
        return true;
      }
      if (!isDesktop && mobileShowChat) {
        setMobileShowChat(false);
        setSelectedGroupId(null);
        setSelectedChannelId(null);
        return true;
      }
      if (showArchived) {
        setShowArchived(false);
        return true;
      }
      if (sidebarTab !== 'chats') {
        setSidebarTab('chats');
        return true;
      }
      return false;
    };
    onRegisterBackHandler(handleBack);
    return () => onRegisterBackHandler(null);
  }, [
    attachMenuOpen,
    chatInfoOpen,
    confirmClearOpen,
    contactShareOpen,
    contactsConsentOpen,
    createChannelOpen,
    createGroupOpen,
    editingContact,
    emojiPickerOpen,
    inChatSearchOpen,
    infoModalMsg,
    isDesktop,
    mediaRationale,
    mobileShowChat,
    newChatOpen,
    newMenuOpen,
    onRegisterBackHandler,
    showArchived,
    sidebarTab,
    verifyOpen,
    wallpaperModalTarget,
  ]);

  const handleToggleContactFavorite = useCallback(
    (contact: {
      phoneHash: string;
      e164: string | null;
      displayName: string;
      localName?: string;
      publicName?: string;
      publicKeySpki: string;
      keyFingerprint: string;
      isSavedLocally: boolean;
      isFavorite: boolean;
    }) => {
      if (!identity) return;
      const nextFav = !contact.isFavorite;
      if (contact.isSavedLocally) {
        setSavedContacts(
          toggleSavedContactFavorite(contact.phoneHash, nextFav, identity.phoneHash),
        );
      } else {
        const next = upsertSavedContact(
          {
            phoneHash: contact.phoneHash,
            e164: contact.e164 ?? '',
            displayName: contact.displayName,
            localName: contact.localName,
            publicName: contact.publicName,
            source: 'manual',
            isFavorite: nextFav,
            lastSyncedAt: Date.now(),
            publicKeySpki: contact.publicKeySpki,
            keyFingerprint: contact.keyFingerprint,
            savedAt: Date.now(),
          },
          identity.phoneHash,
          { preserveLocalName: true },
        );
        setSavedContacts(next);
      }
      scheduleContactsCloudPush();
      showToast(nextFav ? 'تمت الإضافة إلى المفضلة' : 'تمت الإزالة من المفضلة');
    },
    [identity, scheduleContactsCloudPush, showToast],
  );

  const handleInviteContact = useCallback(
    async (phoneDisplay?: string) => {
      const outcome = await shareOrCopyInvite({ phoneDisplay });
      if (outcome === 'shared') {
        showToast('تم فتح قائمة المشاركة لإرسال الدعوة');
      } else if (outcome === 'copied') {
        showToast('تم نسخ رسالة الدعوة إلى الحافظة');
      } else {
        showToast('تعذرت مشاركة الدعوة — يمكنك نسخ الرابط يدوياً');
      }
    },
    [showToast],
  );

  const savePeerLocally = (account: PhoneAccountDoc, e164: string, customLocalName?: string) => {
    const accountHash = identity?.phoneHash;
    const trimmedAlias = customLocalName?.trim() || undefined;
    const next = upsertSavedContact(
      {
        phoneHash: account.phoneHash,
        e164,
        displayName: trimmedAlias || account.displayName,
        localName: trimmedAlias,
        publicName: account.displayName,
        source: 'manual',
        lastSyncedAt: Date.now(),
        publicKeySpki: account.publicKeySpki,
        keyFingerprint: account.keyFingerprint,
        savedAt: Date.now(),
      },
      accountHash,
      { preserveLocalName: !trimmedAlias },
    );
    setSavedContacts(next);
    rememberLocalPhone(account.phoneHash, e164, accountHash);
    setPhoneMap((prev) => ({ ...prev, [account.phoneHash]: e164 }));
    scheduleContactsCloudPush();
  };

  const handleSaveContactOnly = () => {
    if (peerStatus.state !== 'found') return;
    savePeerLocally(peerStatus.account, peerStatus.e164, peerLocalName);
    setSavedFeedback(true);
    setPeerLocalName('');
    setSidebarTab('contacts');
    showToast('تم حفظ جهة الاتصال');
  };

  const openEditLocalNameModal = (target: {
    phoneHash: string;
    e164: string | null;
    publicName?: string | null;
    localName?: string | null;
    publicKeySpki: string;
    keyFingerprint: string;
    isSavedLocally: boolean;
  }) => {
    setEditingContact({
      phoneHash: target.phoneHash,
      e164: target.e164 ?? '',
      publicName: target.publicName?.trim() || '',
      localName: target.localName?.trim() || '',
      publicKeySpki: target.publicKeySpki,
      keyFingerprint: target.keyFingerprint,
      isSavedLocally: target.isSavedLocally,
    });
    setEditingLocalNameInput(target.localName?.trim() || '');
  };

  const handleSaveEditedLocalName = (clearAlias = false) => {
    if (!editingContact || !identity) return;
    const nextAlias = clearAlias ? '' : editingLocalNameInput.trim();
    if (editingContact.isSavedLocally) {
      setSavedContacts(
        updateSavedContactLocalName(editingContact.phoneHash, nextAlias, identity.phoneHash),
      );
      scheduleContactsCloudPush();
    } else if (nextAlias) {
      const next = upsertSavedContact(
        {
          phoneHash: editingContact.phoneHash,
          e164: editingContact.e164,
          displayName: nextAlias,
          localName: nextAlias,
          publicName: editingContact.publicName || undefined,
          source: 'manual',
          lastSyncedAt: Date.now(),
          publicKeySpki: editingContact.publicKeySpki,
          keyFingerprint: editingContact.keyFingerprint,
          savedAt: Date.now(),
        },
        identity.phoneHash,
        { preserveLocalName: false },
      );
      setSavedContacts(next);
      scheduleContactsCloudPush();
    }
    setEditingContact(null);
    setEditingLocalNameInput('');
    showToast(clearAlias ? 'تم مسح الاسم المحلي واستعادة اسم الحساب' : 'تم حفظ الاسم المحلي');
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
      savePeerLocally(peerStatus.account, peerStatus.e164, peerLocalName);
      onConversationCreated?.(conv);
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs > 0) setLastSeenMap(markConversationSeen(conv.id, msgMs));
      setSelectedId(conv.id);
      setSidebarTab('chats');
      setShowArchived(false);
      setMobileShowChat(true);
      setNewChatOpen(false);
      setPeerLocalPhone('');
      setPeerLocalName('');
      setPeerStatus({ state: 'idle' });
      setSavedFeedback(false);
    } catch (err) {
      setPeerStatus({ state: 'error', message: err instanceof Error ? err.message : 'تعذر إنشاء المحادثة.' });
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
        contact,
      );
      onConversationCreated?.(conv);
      const msgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
      if (msgMs > 0) setLastSeenMap(markConversationSeen(conv.id, msgMs));
      setSelectedId(conv.id);
      setSidebarTab('chats');
      setMobileShowChat(true);
    } catch (err) {
      setContactsError(err instanceof Error ? err.message : 'تعذر فتح المحادثة.');
    } finally {
      setStartingPeerHash(null);
    }
  };

  const handleOpenVerify = async () => {
    if (!activePeer || !accountDoc) return;
    setSafetyNumber(await computeSafetyNumber(accountDoc.publicKeySpki, activePeer.publicKey));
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
      // Ignore
    }
  };

  const startLongPress = (msgId: string) => {
    longPressTriggeredRef.current = false;
    if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setActionMenuMsgId(msgId);
    }, 450);
  };

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const shownActError = localActError || activationError;
  const msgFontSizeClass =
    uiSettings.fontSize === 'sm'
      ? 'text-[13.5px]'
      : uiSettings.fontSize === 'lg'
        ? 'text-[16px]'
        : 'text-[14.5px]';

  const showPeerAvatar =
    Boolean(activePeer && !activePeer.isSelf) &&
    canViewPeerAvatar(peerAccount, Boolean(activePeer?.isSavedLocally), Boolean(activePeer?.isSelf));

  const getAvatarForHash = useCallback(
    (hash: string): string | undefined => {
      const acc = peerAccountsMap[hash];
      if (!canViewPeerAvatar(acc, savedContactsByHash.has(hash))) return undefined;
      return acc?.avatarDataUrl;
    },
    [peerAccountsMap, savedContactsByHash],
  );

  const privacyFilteredPeerAccountsMap = useMemo(() => {
    const out: Record<string, PhoneAccountDoc> = {};
    for (const [hash, acc] of Object.entries(peerAccountsMap)) {
      if (canViewPeerAvatar(acc, savedContactsByHash.has(hash))) {
        out[hash] = acc;
      } else {
        out[hash] = { ...acc, avatarDataUrl: undefined };
      }
    }
    return out;
  }, [peerAccountsMap, savedContactsByHash]);

  const activeChatWallpaper = useMemo(() => {
    if (activeConv && chatWallpapersMap[activeConv.id]) return chatWallpapersMap[activeConv.id];
    return globalWallpaper;
  }, [activeConv, chatWallpapersMap, globalWallpaper]);

  const activeChatWallpaperStyle = useMemo(
    () => resolveWallpaperStyle(activeChatWallpaper),
    [activeChatWallpaper],
  );

  const activeGroupWallpaper = useMemo(() => {
    if (selectedGroup && chatWallpapersMap[`grp:${selectedGroup.id}`]) {
      return chatWallpapersMap[`grp:${selectedGroup.id}`];
    }
    return globalWallpaper;
  }, [chatWallpapersMap, globalWallpaper, selectedGroup]);

  const contactsWithAvatars = useMemo(
    () =>
      mergedContacts.map((c) => ({
        ...c,
        avatarUrl: getAvatarForHash(c.phoneHash),
      })),
    [getAvatarForHash, mergedContacts],
  );

  const presenceLabel = useMemo(
    () => formatPresenceLabel(peerAccount, nowTickMs, Boolean(activePeer?.isSavedLocally)),
    [activePeer?.isSavedLocally, nowTickMs, peerAccount],
  );

  const activeFailedOutbox = useMemo(
    () => (activeConv ? failedOutbox.filter((f) => f.convId === activeConv.id) : []),
    [activeConv, failedOutbox],
  );

  const firstUnreadMsgId = useMemo(() => {
    if (!unreadDividerAfterMs || !identity) return null;
    return (
      messages.find(
        (m) => m.senderHash !== identity.phoneHash && !m.pending && m.createdAtMs > unreadDividerAfterMs,
      )?.id ?? null
    );
  }, [identity, messages, unreadDividerAfterMs]);

  const hasPeerStatusUpdates = useMemo(() => {
    if (!identity) return false;
    const seenSet = new Set(serverSeenStatusIds);
    const mutedSet = new Set(mutedStatusAuthors);
    return statuses.some(
      (s) =>
        s.authorHash !== identity.phoneHash &&
        !isStatusExpired(s) &&
        !mutedSet.has(s.authorHash) &&
        !seenSet.has(s.id),
    );
  }, [identity, mutedStatusAuthors, serverSeenStatusIds, statuses]);

  return (
    <div
      className="flex h-dvh w-full overflow-hidden bg-[var(--wa-bg)] text-[var(--wa-text)] animate-view-in"
      data-statuses-sync={statusesSync.state}
      data-statuses-last-synced={statusesSync.lastSyncedAtMs || ''}
      data-groups-sync={groupsSync.state}
      data-groups-last-synced={groupsSync.lastSyncedAtMs || ''}
      data-channels-sync={channelsSync.state}
      data-channels-last-synced={channelsSync.lastSyncedAtMs || ''}
    >
      {/* Sidebar (WhatsApp Web Left/Right Column + Mobile Fullscreen with Bottom Nav) */}
      <aside
        className={`relative flex h-full w-full flex-col border-l border-[var(--wa-border)] bg-[var(--wa-sidebar)] md:w-[360px] md:shrink-0 lg:w-[395px] ${
          mobileShowChat ? 'hidden md:flex' : 'flex'
        }`}
      >
        {/* Top WhatsApp-style Header */}
        <header className="flex items-center justify-between bg-[var(--wa-header)] px-4 py-3 border-b border-[var(--wa-border)]">
          <div className="flex items-center gap-2.5">
            {isActivated && (
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="الملف الشخصي والإعدادات"
                className="shrink-0"
              >
                {accountDoc?.avatarDataUrl ? (
                  <img
                    src={accountDoc.avatarDataUrl}
                    alt={identity?.displayName || 'حسابي'}
                    className="h-9 w-9 rounded-full object-cover ring-1 ring-[var(--wa-border)]"
                  />
                ) : (
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-sm font-semibold text-[var(--wa-accent-text)]">
                    {(identity?.displayName || 'م').slice(0, 1)}
                  </span>
                )}
              </button>
            )}
            <h1 className="text-[19px] font-bold tracking-tight text-[var(--wa-text)] whitespace-nowrap">
              {sidebarTab === 'status'
                ? 'المستجدات'
                : sidebarTab === 'calls'
                  ? 'المكالمات'
                  : sidebarTab === 'contacts'
                    ? 'جهات الاتصال'
                    : showArchived
                      ? 'المؤرشفة'
                      : 'الدردشات'}
            </h1>
          </div>

          <div className="flex items-center gap-0.5">
            {isActivated && (
              <button
                type="button"
                onClick={() => setNewMenuOpen(true)}
                aria-label="دردشة أو مجموعة أو قناة جديدة"
                title="جديد"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
              >
                <MessageSquarePlus className="h-[19px] w-[19px]" />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="الإعدادات"
              title="الإعدادات"
              className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
            >
              <Settings className="h-[19px] w-[19px]" />
            </button>
            <button
              type="button"
              onClick={onLockNow}
              aria-label="قفل سريع"
              title="قفل والعودة للآلة الحاسبة"
              className="flex h-9 items-center gap-1 rounded-full bg-[var(--wa-hover)] px-2.5 text-xs font-medium text-[var(--wa-accent-text)] hover:bg-[var(--wa-accent-soft)] whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>قفل</span>
            </button>
          </div>
        </header>

        {/* Inline Phone Activation */}
        {!isActivated ? (
          <div className="flex-1 overflow-y-auto p-4">
            <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-panel)] p-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]">
                  <Phone className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[var(--wa-text)]">
                    {needsUnlockCodeForPhone ? 'فتح رقم مسجّل' : 'فعّل رقمك للبدء'}
                  </h2>
                  <p className="text-[11px] text-[var(--wa-text-sec)]">
                    {needsUnlockCodeForPhone
                      ? formatPhoneDisplay(needsUnlockCodeForPhone)
                      : 'بدون كود تحقق وبدون حساب Google'}
                  </p>
                </div>
              </div>

              {shownActError && (
                <div className="mt-3 rounded-xl bg-[var(--wa-danger-soft)] px-3 py-2 text-xs text-[var(--wa-danger)]">
                  {shownActError}
                </div>
              )}

              <form onSubmit={(e) => void submitActivatePhone(e)} className="mt-4 space-y-3">
                {needsUnlockCodeForPhone ? (
                  <>
                    <p className="text-xs leading-relaxed text-[var(--wa-text-sec)]">
                      هذا الرقم مسجّل بالفعل بكود سري مختلف. أدخل الكود السري لاستعادة محادثاتك المشفّرة.
                    </p>
                    <div className="flex items-center justify-end gap-1" dir="ltr">
                      {OP_CHIPS.map((op) => (
                        <button
                          key={op}
                          type="button"
                          onClick={() => setActCode((v) => v + op)}
                          className="rounded-md bg-[var(--wa-input)] px-2 py-0.5 font-mono text-xs text-[var(--wa-accent-text)]"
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
                      className="h-11 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-input)] px-3.5 font-mono text-sm text-[var(--wa-text)] focus:border-[var(--wa-accent)] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={activating}
                        className="h-10 flex-1 rounded-full bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)] disabled:opacity-60"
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
                        className="h-10 rounded-full bg-[var(--wa-hover)] px-4 text-xs text-[var(--wa-text)]"
                      >
                        رجوع
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="space-y-1">
                      <label htmlFor="act-name" className="block text-xs font-medium text-[var(--wa-text-sec)]">
                        الاسم
                      </label>
                      <input
                        id="act-name"
                        type="text"
                        maxLength={64}
                        value={actName}
                        onChange={(e) => setActName(e.target.value)}
                        placeholder="مثال: أحمد"
                        className="h-11 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-input)] px-3.5 text-sm text-[var(--wa-text)] focus:border-[var(--wa-accent)] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="act-phone" className="block text-xs font-medium text-[var(--wa-text-sec)]">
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
                      className="flex h-11 w-full items-center justify-center rounded-full bg-[var(--wa-accent)] text-sm font-semibold text-white hover:bg-[var(--wa-accent-hover)] disabled:opacity-60"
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
            {/* Compact Desktop 4-tab switcher */}
            <div className="hidden grid-cols-4 border-b border-[var(--wa-border)] bg-[var(--wa-header)] md:grid">
              {(
                [
                  { id: 'chats', label: 'الدردشات', Icon: MessageSquare },
                  { id: 'status', label: 'المستجدات', Icon: CircleDashed },
                  { id: 'calls', label: 'المكالمات', Icon: PhoneCall },
                  { id: 'contacts', label: 'جهات', Icon: Users },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = sidebarTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSidebarTab(id)}
                    className={`relative flex h-10 items-center justify-center gap-1.5 text-[11.5px] font-medium transition-colors ${
                      active
                        ? 'border-b-2 border-[var(--wa-accent)] text-[var(--wa-accent-text)]'
                        : 'text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                    {id === 'chats' && unreadCount > 0 && (
                      <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--wa-accent)] px-1 text-[10px] font-bold text-white tabular-nums">
                        {unreadCount}
                      </span>
                    )}
                    {id === 'status' && hasPeerStatusUpdates && (
                      <span className="h-2 w-2 rounded-full bg-[var(--wa-accent)]" />
                    )}
                  </button>
                );
              })}
            </div>

            {syncError && (
              <div className="mx-3 mt-2 rounded-xl bg-[var(--wa-danger-soft)] px-3 py-2 text-xs text-[var(--wa-danger)]">
                {syncError}
              </div>
            )}

            {/* Rounded WhatsApp Search + Filter Chips (Chats & Contacts) */}
            {(sidebarTab === 'chats' || sidebarTab === 'contacts') && (
              <div className="border-b border-[var(--wa-border)] px-3 py-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--wa-text-sec)]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      sidebarTab === 'contacts' ? 'بحث في جهات الاتصال...' : 'بحث أو بدء دردشة جديدة'
                    }
                    className="h-9 w-full rounded-full bg-[var(--wa-panel)] pr-9 pl-3 text-xs text-[var(--wa-text)] placeholder:text-[var(--wa-text-sec)] focus:outline-none focus:ring-1 focus:ring-[var(--wa-accent)]/60"
                  />
                </div>

                {sidebarTab === 'chats' && !showArchived && (
                  <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    {(
                      [
                        { id: 'all', label: 'الكل' },
                        { id: 'unread', label: unreadCount > 0 ? `غير مقروءة (${unreadCount})` : 'غير مقروءة' },
                        { id: 'pinned', label: 'المفضلة' },
                        { id: 'groups', label: groups.length > 0 ? `المجموعات (${groups.length})` : 'المجموعات' },
                      ] as const
                    ).map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setChatFilter(chip.id)}
                        className={`shrink-0 rounded-full px-3 py-1 text-[11.5px] font-medium transition-colors ${
                          chatFilter === chip.id
                            ? 'bg-[var(--wa-chip-active-bg)] text-[var(--wa-chip-active-text)]'
                            : 'bg-[var(--wa-chip-bg)] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                        }`}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Main Sidebar Content Area */}
            {sidebarTab === 'chats' ? (
              <div className="flex-1 overflow-y-auto pb-20 md:pb-2">
                {(archivedCount > 0 || showArchived) && (
                  <button
                    type="button"
                    onClick={() => setShowArchived((v) => !v)}
                    className="flex w-full items-center justify-between border-b border-[var(--wa-border)] px-4 py-3 text-sm font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <span className="flex items-center gap-3">
                      <Archive className="h-[18px] w-[18px] text-[var(--wa-accent-text)]" />
                      <span>{showArchived ? 'العودة للدردشات' : 'المؤرشفة'}</span>
                    </span>
                    {!showArchived && (
                      <span className="text-xs font-semibold text-[var(--wa-accent-text)] tabular-nums">
                        {archivedCount}
                      </span>
                    )}
                  </button>
                )}

                {/* Unified Groups & Chats List (WhatsApp style) */}
                {!showArchived && (chatFilter === 'all' || chatFilter === 'groups') && filteredGroups.length > 0 && (
                  <ul className="divide-y divide-[var(--wa-border)]/70">
                    {filteredGroups.map((grp) => {
                      const isActive = selectedGroupId === grp.id;
                      const grpRecName = (() => {
                        for (const [h, ts] of Object.entries(grp.recordingMap ?? {})) {
                          if (h !== identity!.phoneHash && (ts?.toMillis?.() ?? 0) > 0 && nowTickMs - ts.toMillis() < 6500) {
                            return grp.membersMap?.[h] || 'عضو';
                          }
                        }
                        return null;
                      })();
                      const grpTypName = (() => {
                        for (const [h, ts] of Object.entries(grp.typingMap ?? {})) {
                          if (h !== identity!.phoneHash && (ts?.toMillis?.() ?? 0) > 0 && nowTickMs - ts.toMillis() < 5500) {
                            return grp.membersMap?.[h] || 'عضو';
                          }
                        }
                        return null;
                      })();
                      const isGrpUnread = isGroupUnread(grp);
                      const isGrpMuted = isChatMutedNow(`grp:${grp.id}`, mutedConvIds, mutedUntilMap);
                      return (
                        <li key={`grp:${grp.id}`}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedChannelId(null);
                              setSelectedId(null);
                              setSelectedGroupId(grp.id);
                              setMobileShowChat(true);
                              if (identity?.phoneHash) {
                                const seenMs = Math.max(Date.now(), grp.lastMessageAt?.toMillis?.() ?? 0);
                                setLastSeenMap(markConversationSeen(`grp:${grp.id}`, seenMs, identity.phoneHash));
                              }
                            }}
                            className={`flex w-full items-center gap-3 px-3.5 py-3 text-right transition-colors ${
                              isActive ? 'bg-[var(--wa-active)]' : 'hover:bg-[var(--wa-hover)]'
                            }`}
                          >
                            {grp.avatarDataUrl ? (
                              <img
                                src={grp.avatarDataUrl}
                                alt={grp.name}
                                className="h-12 w-12 shrink-0 rounded-full object-cover"
                              />
                            ) : (
                              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]">
                                <Users className="h-5 w-5" />
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className={`truncate text-[15px] ${isGrpUnread ? 'font-bold text-[var(--wa-text)]' : 'font-medium text-[var(--wa-text)]'}`}>
                                  {grp.name}
                                </span>
                                <span className={`shrink-0 text-[11px] tabular-nums ${isGrpUnread ? 'font-semibold text-[var(--wa-accent-text)]' : 'text-[var(--wa-text-sec)]'}`}>
                                  {formatTimeArabic(grp.lastMessageAt?.toMillis?.() ?? 0)}
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center justify-between gap-2">
                                <div className="min-w-0 flex-1 truncate text-[13px] text-[var(--wa-text-sec)]">
                                  {grpRecName ? (
                                    <span className="inline-flex items-center gap-1 font-medium text-[var(--wa-accent-text)]">
                                      <Mic className="h-3.5 w-3.5 animate-pulse" />
                                      <span>{grpRecName} يسجّل مقطعاً صوتياً...</span>
                                    </span>
                                  ) : grpTypName ? (
                                    <span className="inline-flex items-center gap-1.5 font-medium text-[var(--wa-accent-text)]">
                                      <span>{grpTypName} يكتب</span>
                                      <span className="inline-flex items-center gap-0.5">
                                        <span className="wa-typing-dot h-1 w-1 rounded-full bg-[var(--wa-accent)]" />
                                        <span className="wa-typing-dot h-1 w-1 rounded-full bg-[var(--wa-accent)]" />
                                        <span className="wa-typing-dot h-1 w-1 rounded-full bg-[var(--wa-accent)]" />
                                      </span>
                                    </span>
                                  ) : (
                                    grp.lastPreview || `${grp.memberHashes.length} أعضاء`
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {isGrpMuted && <BellOff className="h-3.5 w-3.5 text-[var(--wa-text-muted)]" />}
                                  {isGrpUnread && (
                                    <span className="flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[var(--wa-accent)] px-1 text-[10px] font-bold text-white">
                                      •
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {chatFilter === 'groups' ? (
                  filteredGroups.length === 0 ? (
                    <div className="px-4 py-14 text-center text-sm text-[var(--wa-text-sec)]">
                      <Users className="mx-auto mb-2 h-8 w-8 text-[var(--wa-text-muted)]" />
                      <p>لا توجد مجموعات بعد</p>
                      <button
                        type="button"
                        onClick={() => setCreateGroupOpen(true)}
                        className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--wa-accent)] px-4 text-xs font-semibold text-white"
                      >
                        إنشاء مجموعة جديدة
                      </button>
                    </div>
                  ) : null
                ) : filteredConversations.length === 0 && filteredGroups.length === 0 ? (
                  <div className="px-4 py-14 text-center text-sm text-[var(--wa-text-sec)]">
                    {searchQuery.trim()
                      ? 'لا توجد نتائج مطابقة'
                      : chatFilter === 'unread'
                        ? 'لا توجد رسائل غير مقروءة'
                        : chatFilter === 'pinned'
                          ? 'لا توجد دردشات مثبّتة'
                          : 'لا توجد دردشات بعد. اضغط زر + للبدء.'}
                  </div>
                ) : (
                  <ul className="divide-y divide-[var(--wa-border)]/70">
                    {filteredConversations.map((conv) => {
                      const peer = getPeerInfo(
                        conv,
                        identity!.phoneHash,
                        identity!.phoneNumber,
                        phoneMap,
                        savedContactsByHash,
                        peerAccountsMap,
                      );
                      const isActive = !selectedGroupId && !selectedChannelId && conv.id === selectedId;
                      const unread = isConversationUnread(conv);
                      const isPinned = pinnedConvIds.includes(conv.id);
                      const isMuted = mutedConvIds.includes(conv.id);
                      const isRecordingRow =
                        !peer.isSelf && peer.peerRecordingMs > 0 && nowTickMs - peer.peerRecordingMs < 6500;
                      const isTypingRow =
                        !peer.isSelf && peer.peerTypingMs > 0 && nowTickMs - peer.peerTypingMs < 5500;
                      const lastMsgMs = conv.lastMessageAt?.toMillis?.() ?? 0;
                      const timeStr = formatTimeArabic(lastMsgMs);
                      const preview = lastPreviewsMap[conv.id];
                      const lastIsMine = conv.lastSenderHash === identity!.phoneHash;
                      const lastDelivered =
                        peer.isSelf || (lastMsgMs > 0 && peer.peerLastDeliveredMs >= lastMsgMs - 1500);
                      const lastRead =
                        peer.isSelf || (lastMsgMs > 0 && peer.peerLastReadMs >= lastMsgMs - 1500);

                      return (
                        <li key={conv.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedGroupId(null);
                              setSelectedChannelId(null);
                              setSelectedId(conv.id);
                              setMobileShowChat(true);
                              markConvReadNow(conv);
                            }}
                            className={`flex w-full items-center gap-3 px-3.5 py-3 text-right transition-colors ${
                              isActive ? 'bg-[var(--wa-active)]' : 'hover:bg-[var(--wa-hover)]'
                            }`}
                          >
                            {(() => {
                              const rowAvatar = !peer.isSelf ? getAvatarForHash(peer.phoneHash) : undefined;
                              if (rowAvatar) {
                                return (
                                  <img
                                    src={rowAvatar}
                                    alt={peer.name}
                                    className="h-12 w-12 shrink-0 rounded-full object-cover"
                                  />
                                );
                              }
                              return (
                                <div
                                  className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-base font-semibold ${
                                    peer.isSelf
                                      ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                                      : 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                                  }`}
                                >
                                  {peer.isSelf ? <Lock className="h-5 w-5" /> : peer.name.slice(0, 1)}
                                </div>
                              );
                            })()}

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="truncate text-[15px] font-medium text-[var(--wa-text)]">
                                  {peer.name}
                                </span>
                                {timeStr && (
                                  <span
                                    className={`shrink-0 text-[11px] tabular-nums ${
                                      unread
                                        ? 'font-semibold text-[var(--wa-accent-text)]'
                                        : 'text-[var(--wa-text-sec)]'
                                    }`}
                                  >
                                    {timeStr}
                                  </span>
                                )}
                              </div>

                              <div className="mt-0.5 flex items-center justify-between gap-2 text-[13px]">
                                <div className="flex min-w-0 items-center gap-1 text-[var(--wa-text-sec)]">
                                  {isRecordingRow ? (
                                    <span className="inline-flex items-center gap-1 truncate font-medium text-[var(--wa-accent-text)]">
                                      <Mic className="h-3.5 w-3.5 shrink-0 animate-pulse" />
                                      <span>يسجّل مقطعاً صوتياً...</span>
                                    </span>
                                  ) : isTypingRow ? (
                                    <span className="inline-flex items-center gap-1.5 truncate font-medium text-[var(--wa-accent-text)]">
                                      <span>جاري الكتابة</span>
                                      <span className="inline-flex items-center gap-0.5">
                                        <span className="wa-typing-dot h-1 w-1 rounded-full bg-[var(--wa-accent)]" />
                                        <span className="wa-typing-dot h-1 w-1 rounded-full bg-[var(--wa-accent)]" />
                                        <span className="wa-typing-dot h-1 w-1 rounded-full bg-[var(--wa-accent)]" />
                                      </span>
                                    </span>
                                  ) : (
                                    <>
                                      {lastIsMine && lastMsgMs > 0 && !peer.isSelf && (
                                        lastRead ? (
                                          <CheckCheck className="h-4 w-4 shrink-0 text-[var(--wa-tick-read)]" />
                                        ) : lastDelivered ? (
                                          <CheckCheck className="h-4 w-4 shrink-0 text-[var(--wa-text-sec)]" />
                                        ) : (
                                          <Check className="h-4 w-4 shrink-0 text-[var(--wa-text-sec)]" />
                                        )
                                      )}
                                      <span className="truncate">
                                        {preview?.text ||
                                          (peer.isSelf
                                            ? 'ملاحظاتك الخاصة'
                                            : uiSettings.hidePhoneInList
                                              ? 'رسائل مشفّرة'
                                              : peer.phoneDisplay ?? 'مشفّر')}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {isMuted && <BellOff className="h-3.5 w-3.5 text-[var(--wa-text-sec)]" />}
                                  {isPinned && <Pin className="h-3.5 w-3.5 text-[var(--wa-text-sec)]" />}
                                  {unread && (
                                    <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--wa-accent)] px-1 text-[11px] font-bold text-white">
                                      •
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : sidebarTab === 'status' ? (
              <div className="flex flex-1 flex-col overflow-hidden pb-16 md:pb-0">
                <StatusTab
                  myPhoneHash={identity!.phoneHash}
                  myName={identity!.displayName}
                  myAvatar={accountDoc?.avatarDataUrl}
                  statuses={statuses}
                  outboxStatuses={statusOutboxItems}
                  contacts={mergedContacts.map((c) => ({
                    phoneHash: c.phoneHash,
                    e164: c.e164 || '',
                    displayName: c.displayName,
                    publicKeySpki: c.publicKeySpki,
                    keyFingerprint: c.keyFingerprint,
                    savedAt: c.sortAt,
                  }))}
                  serverSeenIds={serverSeenStatusIds}
                  mutedAuthorHashes={mutedStatusAuthors}
                  statusPrivacy={statusPrivacy}
                  readReceiptsEnabled={uiSettings.sendReadReceipts}
                  channels={channels}
                  selectedChannelId={selectedChannelId}
                  onSelectChannel={(ch) => {
                    setSelectedGroupId(null);
                    setSelectedId(null);
                    setSelectedChannelId(ch.id);
                    setMobileShowChat(true);
                  }}
                  onOpenCreateChannel={() => setCreateChannelOpen(true)}
                  onToggleFollowChannel={async (ch, follow) => {
                    await toggleFollowChannel({
                      channel: ch,
                      myPhoneHash: identity!.phoneHash,
                      follow,
                    });
                    showToast(follow ? 'تمت متابعة القناة' : 'تم إلغاء المتابعة');
                  }}
                  onPublish={async (params) => {
                    const privacyMode = statusPrivacy.mode;
                    const contactHashes = mergedContacts.map((c) => c.phoneHash);
                    const res = await enqueueStatusPublish({
                      authorHash: identity!.phoneHash,
                      authorName: identity!.displayName,
                      authorAvatar: accountDoc?.avatarDataUrl,
                      privacyMode,
                      contactHashes,
                      allowedHashes:
                        privacyMode === 'only' ? statusPrivacy.includedHashes : undefined,
                      excludedHashes:
                        privacyMode === 'except' ? statusPrivacy.excludedHashes : undefined,
                      ...params,
                    });
                    showToast(
                      res.uploaded
                        ? 'تم نشر الحالة'
                        : res.item.status === 'failed'
                          ? 'فشل نشر الحالة — يمكنك إعادة المحاولة من قائمة حالاتي'
                          : 'حُفظت الحالة محلياً وستُنشر عند عودة الاتصال',
                    );
                  }}
                  onDelete={async (id) => {
                    const target = statuses.find((s) => s.id === id);
                    if (target && target.authorHash !== identity!.phoneHash) {
                      showToast('لا يمكنك حذف حالة شخص آخر');
                      return;
                    }
                    await deleteStatusUpdate(id);
                    showToast('تم حذف الحالة');
                  }}
                  onRetryOutboxItem={async (itemId) => {
                    const ok = await retryStatusOutboxItem(identity!.phoneHash, itemId);
                    showToast(ok ? 'تم نشر الحالة' : 'تعذرت إعادة المحاولة حالياً');
                  }}
                  onRemoveOutboxItem={async (itemId) => {
                    await removeStatusOutboxItem(identity!.phoneHash, itemId);
                    showToast('تم حذف الحالة من قائمة الانتظار');
                  }}
                  onReplyToStatus={handleReplyToStatus}
                  onReactToStatus={async (st, emoji) => {
                    await queueStatusReaction({
                      statusId: st.id,
                      reactorHash: identity!.phoneHash,
                      emoji,
                      createdAtMs: getTrustedNowMs(),
                    });
                  }}
                  onMarkStatusSeen={(st) => {
                    if (!identity || st.localOnly || st.authorHash === identity.phoneHash) return;
                    const merged = mergeSeenStatusIds([st.id], identity.phoneHash);
                    setServerSeenStatusIds(merged);
                    void queueStatusView({
                      statusId: st.id,
                      viewerHash: identity.phoneHash,
                      viewerName: identity.displayName,
                      viewerAvatar: accountDoc?.avatarDataUrl,
                      readReceiptsEnabled: uiSettings.sendReadReceipts,
                      viewedAtMs: getTrustedNowMs(),
                    });
                  }}
                  onSaveStatusPrivacy={(nextCfg) => {
                    const saved = writeStatusPrivacy(nextCfg, identity!.phoneHash);
                    setStatusPrivacy(saved);
                    showToast('تم حفظ خصوصية الحالة للحالات القادمة');
                  }}
                  onToggleMuteAuthor={(authorHash, mute) => {
                    const next = toggleMutedStatusAuthor(authorHash, mute, identity!.phoneHash);
                    setMutedStatusAuthors(next);
                    showToast(mute ? 'تم كتم حالات جهة الاتصال' : 'تم إلغاء كتم الحالة');
                  }}
                  onOpenChatWithConvId={(convId) => {
                    setSelectedGroupId(null);
                    setSelectedChannelId(null);
                    setSelectedId(convId);
                    setSidebarTab('chats');
                    setMobileShowChat(true);
                  }}
                />
              </div>
            ) : sidebarTab === 'calls' ? (
              <div className="flex flex-1 flex-col overflow-hidden pb-16 md:pb-0">
                <CallsHistoryTab
                  entries={callHistory}
                  loading={loadingCalls}
                  onRefresh={() => void refreshCallHistory()}
                  onCallBack={(conv, callType: CallType) => void handleStartCallWithPermissions(conv, callType)}
                />
              </div>
            ) : (
              <div className="flex flex-1 flex-col overflow-hidden pb-16 md:pb-0">
                <div className="flex items-center justify-between border-b border-[var(--wa-border)] px-4 py-2 text-xs text-[var(--wa-text-sec)]">
                  <span dir="ltr" className="font-mono tabular-nums">
                    {uiSettings.hidePhoneInList
                      ? 'رقمي مخفي'
                      : formatPhoneDisplay(identity!.phoneNumber)}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySelfPhone()}
                    className="flex items-center gap-1 text-[var(--wa-accent-text)]"
                  >
                    {copiedSelfPhone ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedSelfPhone ? 'تم النسخ' : 'نسخ رقمي'}</span>
                  </button>
                </div>

                <div className="space-y-2 p-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNewChatOpen(true);
                      setPeerStatus({ state: 'idle' });
                      setPeerLocalPhone('');
                      setPeerLocalName('');
                      setSavedFeedback(false);
                    }}
                    className="flex h-11 w-full items-center gap-3 rounded-xl px-3 text-right text-sm font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white">
                      <UserPlus className="h-5 w-5" />
                    </span>
                    <span>جهة اتصال جديدة عبر الرقم</span>
                  </button>

                  <div className="flex items-center gap-2 px-1">
                    <button
                      type="button"
                      disabled={syncingContacts}
                      onClick={handleRequestPhoneSync}
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--wa-input)] px-3 text-xs font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)] disabled:opacity-60"
                    >
                      <Smartphone className="h-3.5 w-3.5 text-[var(--wa-accent-text)]" />
                      <span>
                        {syncingContacts && syncProgress && syncProgress.total > 0
                          ? `جارٍ الفحص (${syncProgress.done}/${syncProgress.total})`
                          : 'مزامنة جهات الهاتف'}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={syncingContacts}
                      onClick={() => void handleRefreshContacts()}
                      aria-label="تحديث جهات الاتصال"
                      title="تحديث جهات الاتصال"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--wa-input)] text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)] disabled:opacity-60"
                    >
                      <RefreshCw className={`h-4 w-4 ${syncingContacts ? 'animate-spin' : ''}`} />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5 overflow-x-auto px-1">
                    <button
                      type="button"
                      onClick={() => setContactsFilter('all')}
                      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                        contactsFilter === 'all'
                          ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                          : 'bg-[var(--wa-input)] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                      }`}
                    >
                      الكل ({mergedContacts.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setContactsFilter('favorites')}
                      className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                        contactsFilter === 'favorites'
                          ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                          : 'bg-[var(--wa-input)] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                      }`}
                    >
                      المفضلة ({favoriteContactsCount})
                    </button>
                    {unregisteredContacts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setContactsFilter('invite')}
                        className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                          contactsFilter === 'invite'
                            ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                            : 'bg-[var(--wa-input)] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                        }`}
                      >
                        دعوة ({unregisteredContacts.length})
                      </button>
                    )}
                  </div>
                </div>

                {!isOnline && (
                  <div className="mx-3 mb-2 flex items-center gap-2 rounded-xl bg-[var(--wa-input)] px-3 py-2 text-[11px] text-[var(--wa-text-sec)]">
                    <WifiOff className="h-3.5 w-3.5 shrink-0" />
                    <span>وضع عدم الاتصال — يتم عرض جهات الاتصال المحفوظة محلياً</span>
                  </div>
                )}

                {contactsError && (
                  <div className="mx-3 mb-2 rounded-xl bg-[var(--wa-danger-soft)] px-3 py-2 text-xs text-[var(--wa-danger)]">
                    {contactsError}
                  </div>
                )}

                <div
                  className="flex-1 overflow-y-auto px-2 pb-4"
                  onTouchStart={(e) => {
                    if (e.currentTarget.scrollTop <= 0 && !syncingContacts) {
                      pullRefreshStartYRef.current = e.touches[0]?.clientY ?? null;
                    } else {
                      pullRefreshStartYRef.current = null;
                    }
                  }}
                  onTouchMove={(e) => {
                    if (pullRefreshStartYRef.current === null) return;
                    const dy = (e.touches[0]?.clientY ?? 0) - pullRefreshStartYRef.current;
                    if (dy > 0) setPullRefreshOffset(Math.min(56, dy * 0.5));
                  }}
                  onTouchEnd={() => {
                    if (pullRefreshOffset >= 40 && !syncingContacts) {
                      void handleRefreshContacts();
                    }
                    pullRefreshStartYRef.current = null;
                    setPullRefreshOffset(0);
                  }}
                >
                  {pullRefreshOffset > 8 && (
                    <div
                      className="flex items-center justify-center py-1 text-[11px] text-[var(--wa-text-sec)]"
                    >
                      {pullRefreshOffset >= 40 ? 'أفلت للتحديث...' : 'اسحب للتحديث'}
                    </div>
                  )}

                  {contactsFilter === 'invite' ? (
                    filteredUnregisteredContacts.length === 0 ? (
                      <div className="px-4 py-10 text-center text-xs text-[var(--wa-text-sec)]">
                        لا توجد جهات غير مسجلة مطابقة للبحث
                      </div>
                    ) : (
                      <ul className="space-y-0.5">
                        {filteredUnregisteredContacts.map((unreg) => {
                          const displayPhone = formatPhoneDisplay(unreg.e164);
                          return (
                            <li
                              key={unreg.phoneHash}
                              className="flex items-center gap-2 rounded-xl px-2 py-2 hover:bg-[var(--wa-hover)]"
                            >
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--wa-input)] text-sm font-semibold text-[var(--wa-text-sec)]">
                                {unreg.displayName.slice(0, 1)}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-medium text-[var(--wa-text)]">
                                  {unreg.displayName}
                                </div>
                                <div
                                  dir="ltr"
                                  className="truncate text-right font-mono text-[11px] text-[var(--wa-text-sec)] tabular-nums"
                                >
                                  {uiSettings.hidePhoneInList ? 'غير مسجّل' : `${displayPhone} · غير مسجّل`}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleInviteContact(displayPhone)}
                                className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-[var(--wa-accent-soft)] px-3 text-[11px] font-medium text-[var(--wa-accent-text)] hover:opacity-90"
                              >
                                <Share2 className="h-3 w-3" />
                                <span>دعوة</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )
                  ) : filteredContacts.length === 0 ? (
                    <div className="px-4 py-10 text-center text-xs text-[var(--wa-text-sec)]">
                      {contactsFilter === 'favorites'
                        ? 'لا توجد جهات اتصال في المفضلة بعد'
                        : 'لا توجد جهات اتصال بعد'}
                    </div>
                  ) : (
                    <ul className="space-y-0.5">
                      {filteredContacts.map((contact) => (
                        <li
                          key={contact.phoneHash}
                          className="flex items-center gap-1.5 rounded-xl px-2 py-2 hover:bg-[var(--wa-hover)]"
                        >
                          <button
                            type="button"
                            disabled={startingPeerHash === contact.phoneHash}
                            onClick={() => void handleOpenContactChat(contact)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-right"
                          >
                            {(() => {
                              const cAvatar = getAvatarForHash(contact.phoneHash);
                              return (
                                <div className="relative h-10 w-10 shrink-0">
                                  {cAvatar ? (
                                    <img
                                      src={cAvatar}
                                      alt={contact.displayName}
                                      className="h-10 w-10 rounded-full object-cover"
                                    />
                                  ) : (
                                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-input)] text-sm font-semibold text-[var(--wa-text)]">
                                      {contact.displayName.slice(0, 1)}
                                    </div>
                                  )}
                                  {contact.isOnline && (
                                    <span
                                      aria-label="متصل الآن"
                                      className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-[var(--wa-sidebar)] bg-[var(--wa-accent)]"
                                    />
                                  )}
                                </div>
                              );
                            })()}
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-[var(--wa-text)]">
                                {contact.displayName}
                              </div>
                              {contact.localName &&
                                contact.publicName &&
                                contact.localName !== contact.publicName && (
                                  <div className="truncate text-[11px] text-[var(--wa-text-sec)]">
                                    الاسم العام: {contact.publicName}
                                  </div>
                                )}
                              <div dir="ltr" className="truncate text-right font-mono text-[11px] text-[var(--wa-text-sec)] tabular-nums">
                                {uiSettings.hidePhoneInList
                                  ? 'مُعرّف مخفي'
                                  : contact.phoneDisplay ?? contact.keyFingerprint.slice(0, 12)}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleContactFavorite(contact)}
                            aria-label={contact.isFavorite ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}
                            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-[var(--wa-input)] ${
                              contact.isFavorite
                                ? 'text-amber-400'
                                : 'text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                            }`}
                          >
                            <Star className={`h-3.5 w-3.5 ${contact.isFavorite ? 'fill-amber-400' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditLocalNameModal(contact)}
                            aria-label="تعديل الاسم المحلي"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-input)] hover:text-[var(--wa-text)]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {contact.isSavedLocally && (
                            <button
                              type="button"
                              onClick={() => {
                                setSavedContacts(
                                  removeSavedContact(contact.phoneHash, identity?.phoneHash),
                                );
                                scheduleContactsCloudPush();
                                showToast('تم حذف جهة الاتصال من قائمتك (تبقى المحادثة محفوظة)');
                              }}
                              aria-label="حذف جهة الاتصال"
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-danger-soft)] hover:text-[var(--wa-danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* Floating Green WhatsApp FAB on Mobile Chats Tab */}
            {sidebarTab === 'chats' && (
              <button
                type="button"
                onClick={() => setNewMenuOpen(true)}
                aria-label="جديد"
                className="fixed bottom-20 left-5 z-20 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--wa-accent)] text-white shadow-xl shadow-black/35 transition-transform active:scale-95 hover:bg-[var(--wa-accent-hover)] md:hidden"
              >
                <MessageSquarePlus className="h-6 w-6" />
              </button>
            )}

            {/* Authentic WhatsApp Mobile Bottom Navigation Bar */}
            <nav className="fixed bottom-0 left-0 right-0 z-10 grid grid-cols-4 border-t border-[var(--wa-border)] bg-[var(--wa-nav-bg)] px-2 py-1.5 md:hidden">
              {(
                [
                  { id: 'chats', label: 'الدردشات', Icon: MessageSquare },
                  { id: 'status', label: 'المستجدات', Icon: CircleDashed },
                  { id: 'calls', label: 'المكالمات', Icon: PhoneCall },
                  { id: 'contacts', label: 'جهات الاتصال', Icon: Users },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = sidebarTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSidebarTab(id)}
                    className="flex flex-col items-center gap-0.5 py-0.5"
                  >
                    <span
                      className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors ${
                        active ? 'bg-[var(--wa-chip-active-bg)] text-[var(--wa-chip-active-text)]' : 'text-[var(--wa-text-sec)]'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                      {id === 'chats' && unreadCount > 0 && (
                        <span className="absolute -top-0.5 left-2.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--wa-accent)] px-1 text-[10px] font-bold text-white tabular-nums">
                          {unreadCount}
                        </span>
                      )}
                      {id === 'status' && hasPeerStatusUpdates && (
                        <span className="absolute top-1 left-3 h-2 w-2 rounded-full bg-[var(--wa-accent)]" />
                      )}
                    </span>
                    <span
                      className={`text-[10.5px] font-medium ${
                        active ? 'text-[var(--wa-text)]' : 'text-[var(--wa-text-sec)]'
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                );
              })}
            </nav>
          </>
        )}
      </aside>

      {/* Main Chat Pane */}
      <main
        className={`flex h-full flex-1 flex-col bg-[var(--wa-bg)] ${
          mobileShowChat ? 'flex' : 'hidden md:flex'
        }`}
      >
        {!isActivated ? (
          <div className="wa-wallpaper flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--wa-panel)] text-[var(--wa-accent-text)] shadow-sm">
              <ShieldCheck className="h-8 w-8" />
            </div>
            <h2 className="mt-4 text-xl font-semibold text-[var(--wa-text)]">
              دردشة مشفّرة تماماً بين الطرفين
            </h2>
            <p className="mt-2 max-w-sm text-sm leading-relaxed text-[var(--wa-text-sec)]">
              أضف رقم هاتفك في القائمة الجانبية لبدء المراسلة والوسائط والمكالمات المشفّرة.
            </p>
          </div>
        ) : selectedChannel && identity ? (
          <ChannelPane
            channel={selectedChannel}
            myPhoneHash={identity.phoneHash}
            myDisplayName={identity.displayName}
            onBackMobile={() => setMobileShowChat(false)}
            onDeleted={() => {
              setSelectedChannelId(null);
              setMobileShowChat(false);
              showToast('تم حذف القناة');
            }}
            showToast={showToast}
          />
        ) : selectedGroup && identity ? (
          <GroupChatPane
            group={selectedGroup}
            myPhoneHash={identity.phoneHash}
            myDisplayName={identity.displayName}
            contacts={contactsWithAvatars}
            peerAccountsMap={privacyFilteredPeerAccountsMap}
            wallpaper={activeGroupWallpaper}
            isMuted={isChatMutedNow(`grp:${selectedGroup.id}`, mutedConvIds, mutedUntilMap)}
            muteStatusLabel={formatMuteRemainingAr(`grp:${selectedGroup.id}`, mutedConvIds, mutedUntilMap)}
            nowTickMs={nowTickMs}
            sendOnEnter={uiSettings.sendOnEnter}
            fontSizeClass={msgFontSizeClass}
            onToggleMute={() => toggleMuteChat(`grp:${selectedGroup.id}`)}
            onSetMuteDuration={(duration) => setChatMuteDuration(`grp:${selectedGroup.id}`, duration)}
            onForwardMessage={(gm) => {
              const parsed = parseGroupMediaData(gm.msgType, gm.mediaData);
              const mapped: PlainMessage = {
                id: gm.id,
                senderHash: gm.senderHash,
                msgType:
                  gm.msgType === 'system'
                    ? 'text'
                    : gm.msgType === 'image' || gm.msgType === 'video' || gm.msgType === 'audio' || gm.msgType === 'file' || gm.msgType === 'album' || gm.msgType === 'location' || gm.msgType === 'contact' || gm.msgType === 'sticker'
                      ? gm.msgType
                      : 'text',
                text: gm.text,
                caption: gm.msgType !== 'text' ? gm.text || undefined : undefined,
                media:
                  parsed && (parsed.kind === 'image' || parsed.kind === 'video' || parsed.kind === 'audio')
                    ? {
                        mime: parsed.mime,
                        base64: parsed.data,
                        url: parsed.dataUrl,
                        fileName: parsed.kind !== 'audio' ? parsed.fileName : undefined,
                        sizeBytes: parsed.kind !== 'audio' ? parsed.sizeBytes : undefined,
                      }
                    : parsed && parsed.kind === 'file'
                      ? {
                          mime: parsed.mime,
                          base64: parsed.data,
                          url: '',
                          fileName: parsed.fileName,
                          sizeBytes: parsed.sizeBytes,
                        }
                      : undefined,
                album:
                  parsed && parsed.kind === 'album'
                    ? parsed.items.map((it) => ({
                        mime: it.mime,
                        base64: it.data,
                        url: it.dataUrl,
                        width: it.width,
                        height: it.height,
                      }))
                    : undefined,
                location:
                  parsed && parsed.kind === 'location'
                    ? { v: 1, type: 'location', lat: parsed.lat, lng: parsed.lng, label: parsed.label }
                    : undefined,
                contactCard:
                  parsed && parsed.kind === 'contact'
                    ? {
                        v: 1,
                        type: 'contact',
                        phoneHash: parsed.phoneHash ?? '',
                        displayName: parsed.displayName,
                        publicKeySpki: parsed.publicKeySpki ?? '',
                        keyFingerprint: parsed.keyFingerprint ?? '',
                        phoneDisplay: parsed.phoneDisplay,
                      }
                    : undefined,
                sticker:
                  parsed && parsed.kind === 'sticker'
                    ? {
                        v: 1,
                        type: 'sticker',
                        kind: parsed.stickerKind,
                        emoji: parsed.emoji,
                        label: parsed.label,
                        bg: parsed.bg,
                        mime: parsed.mime,
                        data: parsed.data,
                      }
                    : undefined,
                forwarded: true,
                ciphertext: '',
                iv: '',
                createdAtMs: gm.createdAt?.toMillis?.() ?? Date.now(),
              };
              setForwardMsg(mapped);
            }}
            onOpenWallpaper={() =>
              setWallpaperModalTarget({
                kind: 'group',
                id: selectedGroup.id,
                title: `خلفية مجموعة ${selectedGroup.name}`,
              })
            }
            onBackMobile={() => setMobileShowChat(false)}
            onLeftOrDeleted={() => {
              setSelectedGroupId(null);
              setMobileShowChat(false);
              showToast('تم الخروج من المجموعة');
            }}
            showToast={showToast}
          />
        ) : activeConv && activePeer ? (
          <>
            {/* Chat Header (or Multi-Select Action Bar) */}
            {selectMode ? (
              <header className="flex items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode(false);
                      setSelectedMsgIds(new Set());
                    }}
                    aria-label="إلغاء التحديد"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                  <span className="text-base font-semibold text-[var(--wa-text)] tabular-nums">
                    {selectedMsgIds.size}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={selectedMsgIds.size === 0}
                    onClick={() => void handleBulkCopy()}
                    aria-label="نسخ"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)] disabled:opacity-40"
                  >
                    <Copy className="h-[18px] w-[18px]" />
                  </button>
                  <button
                    type="button"
                    disabled={selectedMsgIds.size === 0}
                    onClick={() => setBulkForwardMsgs(selectedMessagesList)}
                    aria-label="تحويل"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-accent-text)] hover:bg-[var(--wa-hover)] disabled:opacity-40"
                  >
                    <Forward className="h-[18px] w-[18px]" />
                  </button>
                  <button
                    type="button"
                    disabled={selectedMsgIds.size === 0}
                    onClick={() => void handleBulkDeleteForMe()}
                    aria-label="حذف لديّ"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-danger)] hover:bg-[var(--wa-danger-soft)] disabled:opacity-40"
                  >
                    <Trash2 className="h-[18px] w-[18px]" />
                  </button>
                </div>
              </header>
            ) : (
              <header className="flex items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-header)] px-2.5 py-2.5 sm:px-4">
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    aria-label="العودة"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)] md:hidden"
                  >
                    <ArrowRight className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatInfoOpen(true)}
                    className="flex min-w-0 items-center gap-2.5 rounded-xl px-1 py-0.5 text-right hover:bg-[var(--wa-hover)]"
                  >
                    {showPeerAvatar ? (
                      <img
                        src={peerAccount!.avatarDataUrl}
                        alt={activePeer.name}
                        className="h-10 w-10 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                          activePeer.isSelf
                            ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                            : 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                        }`}
                      >
                        {activePeer.isSelf ? <Lock className="h-4 w-4" /> : activePeer.name.slice(0, 1)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold text-[var(--wa-text)]">
                        {activePeer.name}
                      </div>
                      <div className="truncate text-[11.5px] text-[var(--wa-text-sec)]">
                        {isPeerRecording ? (
                          <span className="inline-flex items-center gap-1 font-medium text-[var(--wa-accent-text)]">
                            <Mic className="h-3 w-3 animate-pulse" />
                            <span>يسجّل مقطعاً صوتياً...</span>
                          </span>
                        ) : isPeerTyping ? (
                          <span className="font-medium text-[var(--wa-accent-text)]">جاري الكتابة...</span>
                        ) : activePeer.isSelf ? (
                          <span>أضف ملاحظات لنفسك</span>
                        ) : (
                          <span className={presenceLabel === 'متصل الآن' ? 'text-[var(--wa-accent-text)]' : ''}>
                            {presenceLabel}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                </div>

                {/* Exact WhatsApp Top Bar Icons: Video Call, Voice Call, Search (desktop), Menu */}
                <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
                  {!activePeer.isSelf && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          isBlockedAny
                            ? showToast('ألغِ الحظر أولاً لإجراء مكالمة')
                            : void handleStartCallWithPermissions(activeConv, 'video')
                        }
                        title="مكالمة فيديو مباشرة"
                        aria-label="مكالمة فيديو"
                        className={`flex h-9 w-9 items-center justify-center rounded-full hover:bg-[var(--wa-hover)] ${
                          isBlockedAny ? 'text-[var(--wa-text-sec)] opacity-50' : 'text-[var(--wa-text)]'
                        }`}
                      >
                        <Video className="h-[20px] w-[20px]" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          isBlockedAny
                            ? showToast('ألغِ الحظر أولاً لإجراء مكالمة')
                            : void handleStartCallWithPermissions(activeConv, 'audio')
                        }
                        title="مكالمة صوتية مباشرة"
                        aria-label="مكالمة صوتية"
                        className={`flex h-9 w-9 items-center justify-center rounded-full hover:bg-[var(--wa-hover)] ${
                          isBlockedAny ? 'text-[var(--wa-text-sec)] opacity-50' : 'text-[var(--wa-text)]'
                        }`}
                      >
                        <Phone className="h-[19px] w-[19px]" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setInChatSearchOpen((v) => !v)}
                    title="بحث داخل المحادثة"
                    aria-label="بحث في الدردشة"
                    className={`flex h-9 w-9 items-center justify-center rounded-full ${
                      inChatSearchOpen
                        ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                        : 'text-[var(--wa-text)] hover:bg-[var(--wa-hover)]'
                    }`}
                  >
                    <Search className="h-[18px] w-[18px]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatInfoOpen(true)}
                    title="خيارات ومعلومات الدردشة"
                    aria-label="معلومات الدردشة"
                    className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <MoreVertical className="h-[19px] w-[19px]" />
                  </button>
                </div>
              </header>
            )}

            {/* In-chat Search Bar */}
            {inChatSearchOpen && !selectMode && (
              <div className="flex items-center gap-2 border-b border-[var(--wa-border)] bg-[var(--wa-panel)] px-3 py-2">
                <Search className="h-4 w-4 shrink-0 text-[var(--wa-text-sec)]" />
                <input
                  type="text"
                  autoFocus
                  value={inChatQuery}
                  onChange={(e) => setInChatQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      stepInChatSearch(e.shiftKey ? 1 : -1);
                    }
                  }}
                  placeholder="بحث داخل الدردشة..."
                  className="h-8 flex-1 bg-transparent text-xs text-[var(--wa-text)] placeholder:text-[var(--wa-text-sec)] focus:outline-none"
                />
                {inChatQuery.trim() && (
                  <button
                    type="button"
                    onClick={() => setInChatQuery('')}
                    aria-label="مسح البحث"
                    className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                {inChatQuery.trim() && (
                  <span className="shrink-0 font-mono text-[11px] text-[var(--wa-text-sec)] tabular-nums">
                    {inChatMatches.length > 0
                      ? `${inChatMatchIdx + 1} من ${inChatMatches.length}`
                      : 'لا توجد نتائج'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={inChatMatches.length === 0}
                  onClick={() => stepInChatSearch(-1)}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)] disabled:opacity-40"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={inChatMatches.length === 0}
                  onClick={() => stepInChatSearch(1)}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)] disabled:opacity-40"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInChatSearchOpen(false);
                    setInChatQuery('');
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Pinned Message Banner */}
            {pinnedMessages.length > 0 && !selectMode && (
              <button
                type="button"
                onClick={() => {
                  const target = pinnedMessages[pinnedCycleIdx % pinnedMessages.length];
                  handleJumpToMessage(target.id);
                  setPinnedCycleIdx((i) => (i + 1) % pinnedMessages.length);
                }}
                className="flex items-center gap-2.5 border-b border-[var(--wa-border)] bg-[var(--wa-panel)] px-4 py-2 text-right hover:bg-[var(--wa-hover)]"
              >
                <Pin className="h-3.5 w-3.5 shrink-0 text-[var(--wa-accent-text)]" />
                <span className="min-w-0 flex-1 truncate text-xs text-[var(--wa-text)]">
                  {buildPreviewLabel(pinnedMessages[pinnedCycleIdx % pinnedMessages.length])}
                </span>
                {pinnedMessages.length > 1 && (
                  <span className="font-mono text-[10px] text-[var(--wa-text-sec)] tabular-nums">
                    {(pinnedCycleIdx % pinnedMessages.length) + 1}/{pinnedMessages.length}
                  </span>
                )}
              </button>
            )}

            {/* Blocked Banner */}
            {isBlockedAny && (
              <div className="flex items-center justify-between gap-2 border-b border-[var(--wa-border)] bg-[var(--wa-danger-soft)] px-4 py-2.5 text-xs text-[var(--wa-danger)]">
                <span className="flex items-center gap-2">
                  <Ban className="h-4 w-4 shrink-0" />
                  <span>
                    {isBlockedByMe
                      ? 'لقد حظرت جهة الاتصال هذه. اضغط لإلغاء الحظر.'
                      : 'لا يمكنك إرسال رسائل في هذه الدردشة حالياً.'}
                  </span>
                </span>
                {isBlockedByMe && (
                  <button
                    type="button"
                    onClick={() => void handleToggleBlock()}
                    className="rounded-full bg-[var(--wa-accent)] px-3 py-1 text-[11px] font-semibold text-white"
                  >
                    إلغاء الحظر
                  </button>
                )}
              </div>
            )}

            {chatError && (
              <div className="mx-4 mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--wa-danger-soft)] px-3.5 py-2 text-xs text-[var(--wa-danger)]">
                <span className="min-w-0 flex-1">{chatError}</span>
                <button type="button" onClick={() => setChatError(null)} aria-label="إغلاق">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Messages Canvas with Customizable Wallpaper */}
            <div
              style={activeChatWallpaperStyle.style}
              className={`relative flex-1 overflow-hidden ${activeChatWallpaperStyle.className}`}
            >
              {activeChatWallpaperStyle.overlayOpacity !== undefined && (
                <div
                  style={{ backgroundColor: `rgba(0, 0, 0, ${activeChatWallpaperStyle.overlayOpacity})` }}
                  className="pointer-events-none absolute inset-0 z-0"
                />
              )}
              <div
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                className="relative z-10 h-full overflow-y-auto px-3.5 py-3 sm:px-8"
              >
                {messages.length === 0 && activeFailedOutbox.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <div className="max-w-xs rounded-xl bg-[var(--wa-day-bg)] px-4 py-3 text-xs leading-relaxed text-[var(--wa-text-sec)] wa-bubble-shadow">
                      <Lock className="mx-auto mb-1.5 h-4 w-4 text-[var(--wa-accent-text)]" />
                      الرسائل والمكالمات مشفّرة تماماً بين الطرفين. لا يمكن لأحد خارج هذه الدردشة قراءتها أو الاستماع إليها.
                    </div>
                  </div>
                ) : (
                  <div className="mx-auto flex max-w-3xl flex-col gap-1">
                    {messages.map((msg, idx) => {
                      const isMine = msg.senderHash === identity!.phoneHash;
                      const prevMsg = idx > 0 ? messages[idx - 1] : null;
                      const prevDay = prevMsg ? formatDayLabel(prevMsg.createdAtMs) : '';
                      const curDay = formatDayLabel(msg.createdAtMs);
                      const showDayHeader = curDay && curDay !== prevDay;
                      const isFirstInGroup = !prevMsg || prevMsg.senderHash !== msg.senderHash || showDayHeader;
                      const showingCipher = showCipherIds.has(msg.id);
                      const isHighlighted =
                        highlightedMsgId === msg.id ||
                        (inChatMatches.length > 0 && inChatMatches[inChatMatchIdx] === msg.id);
                      const isSelected = selectedMsgIds.has(msg.id);
                      const isPinnedMsg = Boolean(activeConv.pinnedMessageIds?.includes(msg.id));
                      const isStarredMsg = starredMsgIds.includes(msg.id);
                      const showUnreadDivider = firstUnreadMsgId === msg.id;

                      const isDeliveredByPeer =
                        !msg.pending &&
                        (activePeer.isSelf || activePeer.peerLastDeliveredMs >= msg.createdAtMs - 1500);
                      const isReadByPeer =
                        !msg.pending &&
                        (activePeer.isSelf || activePeer.peerLastReadMs >= msg.createdAtMs - 1500);
                      const audioListenedByPeer =
                        msg.msgType === 'audio' &&
                        Boolean(
                          activePeer.isSelf
                            ? msg.listenedBy?.includes(identity!.phoneHash)
                            : msg.listenedBy?.includes(activePeer.phoneHash),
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
                            <div className="my-2.5 flex justify-center">
                              <span className="rounded-lg bg-[var(--wa-day-bg)] px-3 py-1 text-[11px] font-medium text-[var(--wa-text-sec)] wa-bubble-shadow">
                                {curDay}
                              </span>
                            </div>
                          )}

                          {showUnreadDivider && (
                            <div className="my-2 flex justify-center">
                              <span className="rounded-full bg-[var(--wa-day-bg)] px-4 py-1 text-[11.5px] font-medium text-[var(--wa-accent-text)] wa-bubble-shadow">
                                الرسائل غير المقروءة
                              </span>
                            </div>
                          )}

                          <SwipeableMessageBubble
                            disabled={selectMode || msg.deletedForEveryone || msg.pending}
                            onReply={() => handleStartReply(msg)}
                            className={isFirstInGroup ? 'mt-1.5' : ''}
                          >
                            <div
                              ref={(el) => {
                                msgRefs.current[msg.id] = el;
                              }}
                              className={`flex items-end gap-2 rounded-xl transition-colors ${
                                isMine ? 'justify-start' : 'justify-end'
                              } ${groupedReactions.length > 0 ? 'mb-2.5' : ''} ${
                                isHighlighted ? 'animate-wa-highlight px-1 py-0.5' : ''
                              }`}
                            >
                              {selectMode && (
                                <button
                                  type="button"
                                  onClick={() => toggleSelectedMsg(msg.id)}
                                  aria-label="تحديد الرسالة"
                                  className={`mb-2 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                                    isSelected
                                      ? 'border-[var(--wa-accent)] bg-[var(--wa-accent)] text-white'
                                      : 'border-[var(--wa-text-sec)]/50 bg-transparent'
                                  }`}
                                >
                                  {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                                </button>
                              )}

                              <div
                                className={`flex max-w-[85%] flex-col sm:max-w-[68%] ${
                                  isMine ? 'items-start' : 'items-end'
                                }`}
                              >
                                <div
                                  onPointerDown={() => {
                                    if (!selectMode) startLongPress(msg.id);
                                  }}
                                  onPointerUp={cancelLongPress}
                                  onPointerLeave={cancelLongPress}
                                  onPointerMove={cancelLongPress}
                                  onPointerCancel={cancelLongPress}
                                  onClick={() => {
                                    if (longPressTriggeredRef.current) {
                                      longPressTriggeredRef.current = false;
                                      return;
                                    }
                                    if (selectMode) {
                                      toggleSelectedMsg(msg.id);
                                      return;
                                    }
                                    // Quick double-tap heart reaction (like WhatsApp / Instagram)
                                    const now = Date.now();
                                    if (
                                      lastTapRef.current &&
                                      lastTapRef.current.id === msg.id &&
                                      now - lastTapRef.current.at < 260 &&
                                      !msg.deletedForEveryone &&
                                      !msg.pending
                                    ) {
                                      lastTapRef.current = null;
                                      void handleToggleReaction(msg, '❤️');
                                      return;
                                    }
                                    lastTapRef.current = { id: msg.id, at: now };
                                    setActionMenuMsgId(msg.id);
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    if (!selectMode) setActionMenuMsgId(msg.id);
                                  }}
                                  className={`group relative cursor-pointer transition-shadow ${
                                    msg.msgType === 'sticker' && !showingCipher && !msg.deletedForEveryone && !msg.failedToDecrypt
                                      ? 'p-0.5'
                                      : `rounded-xl px-3 py-1.5 wa-bubble-shadow ${
                                          isMine
                                            ? `bg-[var(--wa-bubble-out)] text-[var(--wa-bubble-out-text)] ${
                                                isFirstInGroup ? 'rounded-tr-none wa-tail-out' : ''
                                              }`
                                            : `bg-[var(--wa-bubble-in)] text-[var(--wa-bubble-in-text)] ${
                                                isFirstInGroup ? 'rounded-tl-none wa-tail-in' : ''
                                              }`
                                        }`
                                  } ${isSelected ? 'ring-2 ring-[var(--wa-tick-read)]' : ''}`}
                                >
                                  {!selectMode && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setActionMenuMsgId(msg.id);
                                      }}
                                      aria-label="خيارات"
                                      className="absolute left-1 top-1 hidden h-6 w-6 items-center justify-center rounded-full bg-black/20 text-[var(--wa-text)] opacity-0 transition-opacity hover:bg-black/35 group-hover:opacity-100 md:flex"
                                    >
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    </button>
                                  )}

                                  {msg.forwarded && !showingCipher && !msg.deletedForEveryone && (
                                    <div className="mb-0.5 flex items-center gap-1 text-[11px] italic text-[var(--wa-text-sec)]">
                                      <Forward className="h-3 w-3" />
                                      <span>رسالة محوّلة</span>
                                    </div>
                                  )}

                                  {msg.replyTo && !showingCipher && !msg.deletedForEveryone && (
                                    <ReplyQuoteCard
                                      quote={msg.replyTo}
                                      isMineAuthor={msg.replyTo.senderHash === identity!.phoneHash}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleJumpToMessage(msg.replyTo!.id);
                                      }}
                                    />
                                  )}

                                  {showingCipher ? (
                                    <div dir="ltr" className="break-all font-mono text-[11px] text-[var(--wa-accent-text)]">
                                      <div>CT: {msg.ciphertext.slice(0, 160)}…</div>
                                      <div className="text-[var(--wa-text-sec)]">IV: {msg.iv}</div>
                                    </div>
                                  ) : msg.deletedForEveryone ? (
                                    <p className="flex items-center gap-1.5 py-0.5 text-xs italic text-[var(--wa-text-sec)]">
                                      <Ban className="h-3.5 w-3.5 shrink-0" />
                                      <span>تم حذف هذه الرسالة</span>
                                    </p>
                                  ) : msg.failedToDecrypt ? (
                                    <p className="text-sm text-[var(--wa-danger)]">{msg.text}</p>
                                  ) : msg.msgType === 'contact' && msg.contactCard ? (
                                    <div
                                      onClick={(e) => e.stopPropagation()}
                                      className="min-w-[210px] space-y-2 py-1"
                                    >
                                      <div className="flex items-center gap-2.5">
                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-sm font-semibold text-[var(--wa-accent-text)]">
                                          {msg.contactCard.displayName.slice(0, 1)}
                                        </div>
                                        <div className="min-w-0">
                                          <div className="truncate text-sm font-semibold">
                                            {msg.contactCard.displayName}
                                          </div>
                                          {msg.contactCard.phoneDisplay && (
                                            <div dir="ltr" className="font-mono text-[11px] text-[var(--wa-text-sec)]">
                                              {msg.contactCard.phoneDisplay}
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleOpenContactChat({
                                            phoneHash: msg.contactCard!.phoneHash,
                                            displayName: msg.contactCard!.displayName,
                                            publicKeySpki: msg.contactCard!.publicKeySpki,
                                            keyFingerprint: msg.contactCard!.keyFingerprint,
                                          })
                                        }
                                        className="w-full rounded-lg border-t border-[var(--wa-border)] pt-1.5 text-center text-xs font-semibold text-[var(--wa-accent-text)] hover:opacity-80"
                                      >
                                        مراسلة الآن
                                      </button>
                                    </div>
                                  ) : msg.msgType === 'location' && msg.location ? (
                                    <a
                                      href={`https://maps.google.com/?q=${msg.location.lat},${msg.location.lng}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => e.stopPropagation()}
                                      className="flex min-w-[210px] items-center gap-3 rounded-lg bg-[var(--wa-quote-bg)] p-2.5 hover:opacity-90"
                                    >
                                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white">
                                        <MapPin className="h-5 w-5" />
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-semibold">
                                          {msg.location.label || 'موقع جغرافي'}
                                        </div>
                                        <div dir="ltr" className="font-mono text-[10.5px] text-[var(--wa-text-sec)]">
                                          {msg.location.lat}, {msg.location.lng}
                                        </div>
                                      </div>
                                      <ExternalLink className="h-4 w-4 shrink-0 text-[var(--wa-text-sec)]" />
                                    </a>
                                  ) : msg.msgType === 'image' && msg.media ? (
                                    <div className="space-y-1.5 pt-0.5">
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setLightbox({
                                            items: [{ url: msg.media!.url, mime: msg.media!.mime, caption: msg.caption }],
                                            index: 0,
                                          });
                                        }}
                                        className="block overflow-hidden rounded-lg"
                                      >
                                        <img
                                          src={msg.media.url}
                                          alt={msg.caption || 'صورة'}
                                          className="max-h-72 w-auto max-w-[260px] object-cover sm:max-w-[300px]"
                                        />
                                      </button>
                                      {msg.caption && (
                                        <p className={`whitespace-pre-wrap break-words leading-relaxed ${msgFontSizeClass}`}>
                                          {msg.caption}
                                        </p>
                                      )}
                                    </div>
                                  ) : msg.msgType === 'album' && msg.album && msg.album.length > 0 ? (
                                    <div className="space-y-1.5 pt-0.5">
                                      <div className="grid max-w-[290px] grid-cols-2 gap-1 overflow-hidden rounded-lg">
                                        {msg.album.map((item, i) => (
                                          <button
                                            key={i}
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setLightbox({
                                                items: msg.album!.map((it) => ({
                                                  url: it.url,
                                                  mime: it.mime,
                                                  caption: msg.caption,
                                                })),
                                                index: i,
                                              });
                                            }}
                                            className="aspect-square overflow-hidden bg-black/20"
                                          >
                                            <img src={item.url} alt={`صورة ${i + 1}`} className="h-full w-full object-cover" />
                                          </button>
                                        ))}
                                      </div>
                                      {msg.caption && (
                                        <p className={`whitespace-pre-wrap break-words leading-relaxed ${msgFontSizeClass}`}>
                                          {msg.caption}
                                        </p>
                                      )}
                                    </div>
                                  ) : msg.msgType === 'video' && msg.media ? (
                                    <div className="space-y-1.5 pt-0.5" onClick={(e) => e.stopPropagation()}>
                                      <video
                                        src={msg.media.url}
                                        controls
                                        playsInline
                                        className="max-h-72 w-full max-w-[280px] rounded-lg bg-black"
                                      />
                                      {msg.caption && (
                                        <p className={`whitespace-pre-wrap break-words leading-relaxed ${msgFontSizeClass}`}>
                                          {msg.caption}
                                        </p>
                                      )}
                                    </div>
                                  ) : msg.msgType === 'file' && msg.media ? (
                                    <div className="space-y-1" onClick={(e) => e.stopPropagation()}>
                                      <div className="flex min-w-[215px] items-center gap-3 rounded-lg bg-[var(--wa-quote-bg)] p-2.5">
                                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]">
                                          <FileText className="h-5 w-5" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                          <div className="truncate text-xs font-medium">
                                            {msg.media.fileName || 'مستند'}
                                          </div>
                                          <div className="mt-0.5 text-[10.5px] text-[var(--wa-text-sec)] tabular-nums">
                                            {formatFileSize(msg.media.sizeBytes)}
                                          </div>
                                        </div>
                                        <a
                                          href={msg.media.url}
                                          download={msg.media.fileName || 'document'}
                                          aria-label="تحميل"
                                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white"
                                        >
                                          <Download className="h-4 w-4" />
                                        </a>
                                      </div>
                                      {msg.caption && (
                                        <p className={`whitespace-pre-wrap break-words leading-relaxed ${msgFontSizeClass}`}>
                                          {msg.caption}
                                        </p>
                                      )}
                                    </div>
                                  ) : msg.msgType === 'audio' && msg.media ? (
                                    <div onClick={(e) => e.stopPropagation()}>
                                      <VoiceNotePlayer
                                        id={msg.id}
                                        src={msg.media.url}
                                        durationSec={msg.media.durationSec}
                                        waveform={msg.media.waveform}
                                        isMine={isMine}
                                        listened={
                                          isMine
                                            ? audioListenedByPeer
                                            : Boolean(msg.listenedBy?.includes(identity!.phoneHash))
                                        }
                                        onPlayedOnce={
                                          !isMine && !msg.listenedBy?.includes(identity!.phoneHash)
                                            ? () => void markAudioListened(activeConv.id, msg.id, identity!.phoneHash)
                                            : undefined
                                        }
                                      />
                                    </div>
                                  ) : msg.msgType === 'sticker' && msg.sticker ? (
                                    <div className="relative">
                                      <StickerView sticker={msg.sticker} size="md" />
                                    </div>
                                  ) : (
                                    <p className={`whitespace-pre-wrap break-words leading-relaxed ${msgFontSizeClass}`}>
                                      {msg.text}
                                    </p>
                                  )}

                                  {/* Compact WhatsApp Timestamp + Star + Pin + Blue Read Ticks */}
                                  <div
                                    className={`mt-0.5 flex items-center justify-end gap-1 text-[10.5px] ${
                                      msg.msgType === 'sticker' && !showingCipher && !msg.deletedForEveryone
                                        ? 'inline-flex float-left rounded-full bg-black/50 px-1.5 py-0.5 text-white'
                                        : 'text-[var(--wa-text-sec)]'
                                    }`}
                                  >
                                    {isPinnedMsg && <Pin className="h-2.5 w-2.5" />}
                                    {isStarredMsg && <Star className="h-2.5 w-2.5 fill-[#f6b73c] text-[#f6b73c]" />}
                                    {msg.edited && !msg.deletedForEveryone && <span>معدّلة</span>}
                                    <span className="tabular-nums">{formatTimeArabic(msg.createdAtMs)}</span>
                                    {isMine &&
                                      !msg.deletedForEveryone &&
                                      (msg.pending ? (
                                        <Clock className="h-3 w-3" />
                                      ) : isReadByPeer ? (
                                        <CheckCheck className="h-3.5 w-3.5 text-[var(--wa-tick-read)]" />
                                      ) : isDeliveredByPeer ? (
                                        <CheckCheck className="h-3.5 w-3.5" />
                                      ) : (
                                        <Check className="h-3.5 w-3.5" />
                                      ))}
                                    {uiSettings.showCipherInspectButton && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          toggleCipherPreview(msg.id);
                                        }}
                                        aria-label="التشفير"
                                        className="mr-1 rounded p-0.5 hover:text-[var(--wa-text)]"
                                      >
                                        {showingCipher ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {groupedReactions.length > 0 && (
                                  <div className="mt-[-6px] z-10 flex flex-wrap items-center gap-1 px-1.5">
                                    {groupedReactions.map(([emoji, info]) => (
                                      <button
                                        key={emoji}
                                        type="button"
                                        onClick={() => void handleToggleReaction(msg, emoji)}
                                        className={`flex h-6 items-center gap-1 rounded-full border px-1.5 text-xs shadow-sm ${
                                          info.mine
                                            ? 'border-[var(--wa-accent)]/60 bg-[var(--wa-panel)] text-[var(--wa-text)]'
                                            : 'border-[var(--wa-border)] bg-[var(--wa-panel)] text-[var(--wa-text)]'
                                        }`}
                                      >
                                        <span className="leading-none">{emoji}</span>
                                        {info.count > 1 && (
                                          <span className="font-mono text-[10.5px] tabular-nums">{info.count}</span>
                                        )}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </SwipeableMessageBubble>
                        </React.Fragment>
                      );
                    })}

                    {/* Pending / Sending & Failed Outbox Bubbles (WhatsApp-exact) */}
                    {activeFailedOutbox
                      .filter((item) => !messages.some((m) => m.id === item.id))
                      .map((item) => {
                        const isFailed = item.status === 'failed';
                        const timeLabel = formatTimeArabic(item.createdAtMs);
                        return (
                          <div key={item.id} className="flex justify-start">
                            <div className="flex max-w-[85%] flex-col items-start sm:max-w-[68%]">
                              <div className="flex items-end gap-1.5">
                                <div
                                  className={`relative rounded-xl rounded-tr-none px-3 py-1.5 wa-bubble-shadow wa-tail-out ${
                                    isFailed
                                      ? 'bg-[var(--wa-bubble-out)] text-[var(--wa-bubble-out-text)] ring-1 ring-[var(--wa-danger)]/45'
                                      : 'bg-[var(--wa-bubble-out)] text-[var(--wa-bubble-out-text)]'
                                  }`}
                                >
                                  <p className={`whitespace-pre-wrap break-words leading-relaxed ${msgFontSizeClass}`}>
                                    {item.text}
                                  </p>
                                  <div className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] text-[var(--wa-text-sec)]">
                                    {timeLabel && <span className="tabular-nums">{timeLabel}</span>}
                                    {isFailed ? (
                                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--wa-danger)]" />
                                    ) : (
                                      <Clock className="h-3 w-3 shrink-0" />
                                    )}
                                  </div>
                                </div>
                                {isFailed && (
                                  <button
                                    type="button"
                                    onClick={() => void handleRetryFailedItem(item)}
                                    title="إعادة الإرسال"
                                    aria-label="إعادة الإرسال"
                                    className="mb-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--wa-danger)] text-white shadow-sm hover:opacity-90"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                              {isFailed && (
                                <div className="mt-1 flex items-center gap-2 px-1 text-[10.5px] text-[var(--wa-danger)]">
                                  <span>{formatOutboxErrorLabel(item.errorText)}</span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void removeOutboxItem(item.id);
                                      setFailedOutbox((p) => p.filter((x) => x.id !== item.id));
                                    }}
                                    aria-label="حذف الرسالة الفاشلة"
                                    className="text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    {/* In-chat WhatsApp Live Typing / Recording Bubble */}
                    {(isPeerRecording || isPeerTyping) && (
                      <div className="mt-1 flex justify-end">
                        <div className="flex items-center gap-2 rounded-xl rounded-tl-none bg-[var(--wa-bubble-in)] px-3.5 py-2.5 text-xs text-[var(--wa-accent-text)] wa-bubble-shadow wa-tail-in">
                          {isPeerRecording ? (
                            <>
                              <Mic className="h-3.5 w-3.5 animate-pulse" />
                              <span className="font-medium">يسجّل مقطعاً صوتياً...</span>
                            </>
                          ) : (
                            <span className="flex items-center gap-1 py-0.5">
                              <span className="wa-typing-dot h-2 w-2 rounded-full bg-[var(--wa-text-sec)]" />
                              <span className="wa-typing-dot h-2 w-2 rounded-full bg-[var(--wa-text-sec)]" />
                              <span className="wa-typing-dot h-2 w-2 rounded-full bg-[var(--wa-text-sec)]" />
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    <div ref={endRef} />
                  </div>
                )}
              </div>

              {newIncomingBelow > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    endRef.current?.scrollIntoView({ behavior: 'smooth' });
                    setNewIncomingBelow(0);
                  }}
                  className="absolute bottom-3 left-4 flex items-center gap-1 rounded-full border border-[var(--wa-border)] bg-[var(--wa-panel)] px-3 py-1.5 text-xs font-medium text-[var(--wa-accent-text)] shadow-lg"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                  <span>{newIncomingBelow} جديدة</span>
                </button>
              )}
            </div>

            {/* Pending Attachment Preview Strip */}
            {pendingAttachment && (
              <div className="border-t border-[var(--wa-border)] bg-[var(--wa-panel)] px-4 py-2.5">
                <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2.5">
                  {pendingAttachment.kind === 'image' && pendingAttachment.previewUrl ? (
                    <img src={pendingAttachment.previewUrl} alt="معاينة" className="h-14 w-14 rounded-lg object-cover" />
                  ) : pendingAttachment.kind === 'album' && pendingAttachment.items ? (
                    <div className="flex items-center gap-1">
                      {pendingAttachment.items.slice(0, 3).map((it, i) => (
                        <img key={i} src={it.previewUrl} alt="" className="h-12 w-12 rounded-lg object-cover" />
                      ))}
                    </div>
                  ) : pendingAttachment.kind === 'video' ? (
                    <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--wa-input)] text-[var(--wa-tick-read)]">
                      <Film className="h-5 w-5" />
                    </div>
                  ) : (
                    <div className="flex h-12 items-center gap-2 rounded-lg bg-[var(--wa-input)] px-3 text-xs">
                      <FileText className="h-4 w-4 text-[var(--wa-accent-text)]" />
                      <span className="max-w-[140px] truncate">{pendingAttachment.fileName}</span>
                    </div>
                  )}
                  <input
                    type="text"
                    maxLength={240}
                    value={attachmentCaption}
                    onChange={(e) => setAttachmentCaption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSendPendingAttachment();
                      }
                    }}
                    placeholder="إضافة تعليق..."
                    className="h-10 min-w-[140px] flex-1 rounded-full bg-[var(--wa-input)] px-4 text-xs text-[var(--wa-text)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={sending || !convKey || isBlockedAny}
                    onClick={() => void handleSendPendingAttachment()}
                    className="flex h-10 items-center justify-center rounded-full bg-[var(--wa-accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)] disabled:opacity-40"
                  >
                    {sending ? (sendingPhase === 'encrypting' ? 'تشفير...' : 'إرسال...') : 'إرسال'}
                  </button>
                  <button type="button" onClick={clearPendingAttachment} className="text-[var(--wa-text-sec)]">
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Edit Strip */}
            {editingMsg && (
              <div className="border-t border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-2">
                <div className="mx-auto flex max-w-3xl items-center gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border-r-[3px] border-[var(--wa-tick-read)] bg-[var(--wa-quote-bg)] px-3 py-1.5">
                    <Pencil className="h-4 w-4 shrink-0 text-[var(--wa-tick-read)]" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-[var(--wa-tick-read)]">تعديل الرسالة</div>
                      <div className="truncate text-xs text-[var(--wa-text-sec)]">{editingMsg.text}</div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMsg(null);
                      setDraft('');
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--wa-text-sec)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Reply Strip */}
            {replyTo && !editingMsg && (
              <div className="border-t border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-2">
                <div className="mx-auto flex max-w-3xl items-center gap-2">
                  <ReplyQuoteCard
                    quote={replyTo}
                    isMineAuthor={replyTo.senderHash === identity?.phoneHash}
                  />
                  <button
                    type="button"
                    onClick={() => setReplyTo(null)}
                    aria-label="إلغاء الرد"
                    className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}

            {/* WhatsApp-style Pill Composer with Emoji Picker, Attach Menu (incl. Location & Contact) & Circular Green Send/Mic */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="relative border-t border-[var(--wa-border)] bg-[var(--wa-header)] px-2.5 py-2 sm:px-4"
            >
              <input ref={imageInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={(e) => void handleSingleImageSelected(e)} className="hidden" />
              <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={(e) => void handleSingleImageSelected(e)} className="hidden" />
              <input ref={albumInputRef} type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(e) => void handleAlbumSelected(e)} className="hidden" />
              <input ref={videoInputRef} type="file" accept="video/mp4,video/webm,video/quicktime" onChange={(e) => void handleVideoSelected(e)} className="hidden" />
              <input ref={docInputRef} type="file" accept=".pdf,.txt,.csv,.json,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip,.md" onChange={(e) => void handleDocSelected(e)} className="hidden" />

              {emojiPickerOpen && (
                <div className="absolute bottom-[68px] right-2.5 z-30 w-[308px] sm:right-4 sm:w-[344px]">
                  <EmojiPicker
                    onSelect={(emoji) => {
                      setDraft((prev) => `${prev}${emoji}`);
                      composerInputRef.current?.focus();
                    }}
                    onSelectSticker={(stk) => void handleSendSticker(stk)}
                    onClose={() => setEmojiPickerOpen(false)}
                  />
                </div>
              )}

              {attachMenuOpen && (
                <div className="absolute bottom-[68px] left-14 z-30 grid w-[270px] grid-cols-3 gap-2 rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-panel)] p-3 shadow-2xl">
                  {[
                    { label: 'معرض', Icon: ImagePlus, color: 'bg-[#bf59cf]', onClick: () => imageInputRef.current?.click() },
                    { label: 'كاميرا', Icon: Camera, color: 'bg-[#d3396d]', onClick: () => void handleOpenCameraPicker() },
                    { label: 'ألبوم', Icon: Images, color: 'bg-[#7f66ff]', onClick: () => albumInputRef.current?.click() },
                    { label: 'فيديو', Icon: Film, color: 'bg-[#02a698]', onClick: () => videoInputRef.current?.click() },
                    { label: 'مستند', Icon: FileText, color: 'bg-[#5157ae]', onClick: () => docInputRef.current?.click() },
                    { label: 'موقع', Icon: MapPin, color: 'bg-[#00a884]', onClick: handleShareLocation },
                    {
                      label: 'جهة اتصال',
                      Icon: Contact,
                      color: 'bg-[#009de2]',
                      onClick: () => {
                        setAttachMenuOpen(false);
                        setContactShareOpen(true);
                      },
                    },
                  ].map(({ label, Icon, color, onClick }) => (
                    <button
                      key={label}
                      type="button"
                      onClick={onClick}
                      className="flex flex-col items-center gap-1 rounded-xl py-2 hover:bg-[var(--wa-hover)]"
                    >
                      <span className={`flex h-11 w-11 items-center justify-center rounded-full text-white ${color}`}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="text-[11px] font-medium text-[var(--wa-text-sec)]">{label}</span>
                    </button>
                  ))}
                </div>
              )}

              {isRecording && isRecordLocked ? (
                <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 rounded-full bg-[var(--wa-input)] px-3 py-1.5">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--wa-danger)] ${isRecordPaused ? '' : 'animate-pulse'}`} />
                    <span className="shrink-0 font-mono text-xs text-[var(--wa-text)] tabular-nums">
                      {formatMediaDuration(recordingSec)}
                    </span>
                    <div className="flex h-6 flex-1 items-center gap-[2px]" dir="ltr">
                      {liveBars.map((amp, i) => (
                        <span
                          key={i}
                          style={{ height: `${Math.max(16, Math.round(amp * 100))}%` }}
                          className="flex-1 rounded-full bg-[var(--wa-accent)]"
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={handleTogglePauseRecord}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                    >
                      {isRecordPaused ? <Play className="h-4 w-4 fill-current" /> : <Pause className="h-4 w-4 fill-current" />}
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelVoice}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--wa-danger)] hover:bg-[var(--wa-danger-soft)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleStopAndSendVoice}
                      className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mx-auto flex max-w-3xl items-end gap-2">
                  <div className="flex flex-1 items-end gap-1 rounded-3xl bg-[var(--wa-input)] px-1.5 py-1">
                    <button
                      type="button"
                      disabled={isBlockedAny}
                      onClick={() => {
                        setAttachMenuOpen(false);
                        setEmojiPickerOpen((v) => !v);
                      }}
                      aria-label="رموز تعبيرية"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:text-[var(--wa-text)] disabled:opacity-40"
                    >
                      <Smile className="h-[22px] w-[22px]" />
                    </button>
                    <textarea
                      ref={composerInputRef}
                      rows={1}
                      disabled={isBlockedAny}
                      maxLength={APP_LIMITS.maxPlaintextLength}
                      value={draft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDraft(val);
                        if (val.trim()) signalTyping();
                        else clearTypingNow();
                      }}
                      onBlur={() => clearTypingNow()}
                      onKeyDown={(e) => {
                        if (uiSettings.sendOnEnter && e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      placeholder={
                        isBlockedAny
                          ? 'الدردشة محظورة'
                          : preparingMedia
                            ? 'جارٍ التجهيز...'
                            : editingMsg
                              ? 'تعديل الرسالة...'
                              : 'مراسلة'
                      }
                      className="max-h-28 min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[14.5px] text-[var(--wa-text)] placeholder:text-[var(--wa-text-sec)] focus:outline-none disabled:opacity-50"
                    />
                    <button
                      type="button"
                      disabled={!convKey || sending || preparingMedia || isBlockedAny}
                      onClick={() => {
                        setEmojiPickerOpen(false);
                        setAttachMenuOpen((v) => !v);
                      }}
                      aria-label="إرفاق"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:text-[var(--wa-text)] disabled:opacity-40"
                    >
                      <Paperclip className="h-5 w-5 -rotate-45" />
                    </button>
                    {!draft.trim() && (
                      <button
                        type="button"
                        disabled={!convKey || sending || isBlockedAny}
                        onClick={() => void handleOpenCameraPicker()}
                        aria-label="كاميرا"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:text-[var(--wa-text)] disabled:opacity-40"
                      >
                        <Camera className="h-5 w-5" />
                      </button>
                    )}
                  </div>

                  {draft.trim() ? (
                    <button
                      type="submit"
                      disabled={!convKey || sending || isBlockedAny}
                      aria-label={editingMsg ? 'حفظ التعديل' : 'إرسال'}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white shadow-sm hover:bg-[var(--wa-accent-hover)] disabled:opacity-40"
                    >
                      {editingMsg ? <Check className="h-5 w-5" /> : <Send className="h-[19px] w-[19px] rotate-180" />}
                    </button>
                  ) : (
                    <VoiceRecordButton
                      disabled={!convKey || sending || isBlockedAny}
                      isRecording={isRecording}
                      isLocked={isRecordLocked}
                      recordingSec={recordingSec}
                      onStart={() => void handleStartVoiceRecord()}
                      onLock={() => setIsRecordLocked(true)}
                      onStopAndSend={handleStopAndSendVoice}
                      onCancel={handleCancelVoice}
                    />
                  )}
                </div>
              )}
            </form>
          </>
        ) : (
          <div className="wa-wallpaper flex flex-1 flex-col items-center justify-center p-8 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--wa-panel)] text-[var(--wa-accent-text)] shadow-sm">
              <MessageSquare className="h-8 w-8" />
            </div>
            <h2 className="mt-4 text-xl font-medium text-[var(--wa-text)]">اختر دردشة للبدء</h2>
            <p className="mt-1.5 text-xs text-[var(--wa-text-sec)]">
              جميع الرسائل والوسائط مشفّرة من طرف إلى طرف
            </p>
          </div>
        )}
      </main>

      {/* Contact Card Share Picker Modal */}
      {contactShareOpen && (
        <div
          onClick={() => setContactShareOpen(false)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-view-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[80dvh] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-3">
              <h2 className="text-sm font-semibold text-[var(--wa-text)]">مشاركة جهة اتصال</h2>
              <button type="button" onClick={() => setContactShareOpen(false)} className="text-[var(--wa-text-sec)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {mergedContacts.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--wa-text-sec)]">
                  لا توجد جهات اتصال لمشاركتها بعد.
                </div>
              ) : (
                mergedContacts.map((c) => (
                  <button
                    key={c.phoneHash}
                    type="button"
                    onClick={() => void handleSendContactCard(c)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right hover:bg-[var(--wa-hover)]"
                  >
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-sm font-semibold text-[var(--wa-accent-text)]">
                      {c.displayName.slice(0, 1)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium text-[var(--wa-text)]">{c.displayName}</div>
                      {c.phoneDisplay && (
                        <div dir="ltr" className="truncate text-right font-mono text-[11px] text-[var(--wa-text-sec)]">
                          {c.phoneDisplay}
                        </div>
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Chat Discovery Modal */}
      {newChatOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-view-in">
          <div className="w-full max-w-md rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--wa-text)]">دردشة جديدة عبر الرقم</h2>
              <button
                type="button"
                onClick={() => setNewChatOpen(false)}
                aria-label="إغلاق"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--wa-text-sec)]">
              اكتب رقم الهاتف للتحقق تلقائياً إن كان مسجلاً (عبر بصمة SHA-256).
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

            {checkingPeer && <div className="mt-3 text-xs text-[var(--wa-text-sec)]">جارٍ التحقق...</div>}
            {!checkingPeer && peerStatus.state === 'not_found' && (
              <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-[var(--wa-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--wa-danger)]">
                <span>
                  الرقم <span dir="ltr" className="font-mono">{formatPhoneDisplay(peerStatus.e164)}</span> غير مسجّل بعد.
                </span>
                <button
                  type="button"
                  onClick={() => void handleInviteContact(formatPhoneDisplay(peerStatus.e164))}
                  className="flex shrink-0 items-center gap-1 rounded-full bg-[var(--wa-accent)] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                >
                  <Share2 className="h-3 w-3" />
                  <span>دعوة للانضمام</span>
                </button>
              </div>
            )}
            {!checkingPeer && peerStatus.state === 'error' && (
              <div className="mt-3 rounded-xl bg-[var(--wa-danger-soft)] px-3.5 py-2.5 text-xs text-[var(--wa-danger)]">
                {peerStatus.message}
              </div>
            )}
            {!checkingPeer && peerStatus.state === 'found' && (() => {
              const existingSaved = savedContactsByHash.get(peerStatus.account.phoneHash);
              return (
                <div className="mt-4 rounded-xl border border-[var(--wa-accent)]/40 bg-[var(--wa-panel)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-[var(--wa-text)]">
                      {existingSaved?.localName || peerStatus.account.displayName}
                    </div>
                    <span className="text-xs font-medium text-[var(--wa-accent-text)]">مسجّل بالفعل</span>
                  </div>
                  {existingSaved?.localName && existingSaved.localName !== peerStatus.account.displayName && (
                    <div className="mt-0.5 text-[11px] text-[var(--wa-text-sec)]">
                      الاسم العام: {peerStatus.account.displayName}
                    </div>
                  )}
                  <div dir="ltr" className="mt-1 text-right font-mono text-xs text-[var(--wa-text-sec)] tabular-nums">
                    {formatPhoneDisplay(peerStatus.e164)}
                  </div>
                  <div className="mt-3">
                    <label
                      htmlFor="peer-local-name"
                      className="mb-1 block text-[11px] font-medium text-[var(--wa-text-sec)]"
                    >
                      الاسم المحلي في قائمتك (اختياري)
                    </label>
                    <input
                      id="peer-local-name"
                      type="text"
                      maxLength={64}
                      value={peerLocalName}
                      onChange={(e) => setPeerLocalName(e.target.value)}
                      placeholder={
                        existingSaved?.localName
                          ? `الحالي: ${existingSaved.localName}`
                          : `مثلاً: ${peerStatus.account.displayName} (يُترك فارغاً لاستخدام اسم الحساب)`
                      }
                      className="h-10 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-input)] px-3 text-xs text-[var(--wa-text)] placeholder:text-[var(--wa-text-sec)]/70 focus:border-[var(--wa-accent)] focus:outline-none"
                    />
                  </div>
                  {(savedFeedback || existingSaved) && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--wa-accent-text)]">
                      <Check className="h-3.5 w-3.5" />
                      <span>محفوظ في جهات الاتصال</span>
                    </div>
                  )}
                  <div className="mt-3.5 flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleStartConversation()}
                      className="flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                    >
                      مراسلة الآن
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveContactOnly}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-full bg-[var(--wa-hover)] px-4 text-xs font-medium text-[var(--wa-text)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>حفظ</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Edit Local Contact Name Modal */}
      {editingContact && (
        <div
          onClick={() => setEditingContact(null)}
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-view-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--wa-text)]">تعديل الاسم المحلي</h2>
              <button
                type="button"
                onClick={() => setEditingContact(null)}
                aria-label="إغلاق"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {editingContact.publicName && (
              <p className="mt-2 text-xs text-[var(--wa-text-sec)]">
                الاسم العام في الحساب: <span className="font-medium text-[var(--wa-text)]">{editingContact.publicName}</span>
              </p>
            )}
            <p className="mt-1 text-[11px] leading-relaxed text-[var(--wa-text-sec)]">
              هذا الاسم يظهر لك فقط ولا يتغير عندما يغيّر الطرف الآخر اسم حسابه.
            </p>
            <input
              type="text"
              maxLength={64}
              autoFocus
              value={editingLocalNameInput}
              onChange={(e) => setEditingLocalNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveEditedLocalName(false);
              }}
              placeholder={editingContact.publicName || 'أدخل الاسم المحلي'}
              className="mt-3 h-10 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-input)] px-3 text-sm text-[var(--wa-text)] placeholder:text-[var(--wa-text-sec)]/70 focus:border-[var(--wa-accent)] focus:outline-none"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => handleSaveEditedLocalName(false)}
                className="flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
              >
                حفظ الاسم
              </button>
              {editingContact.localName && (
                <button
                  type="button"
                  onClick={() => handleSaveEditedLocalName(true)}
                  className="flex h-10 items-center justify-center rounded-full bg-[var(--wa-hover)] px-3.5 text-xs font-medium text-[var(--wa-text)]"
                >
                  استعادة العام
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Phone Contacts Sync Privacy Consent Modal */}
      {contactsConsentOpen && (
        <div
          onClick={() => setContactsConsentOpen(false)}
          className="fixed inset-0 z-[65] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-view-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-5 shadow-2xl"
          >
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h2 className="text-base font-semibold text-[var(--wa-text)]">مزامنة جهات اتصال الهاتف</h2>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-[var(--wa-text-sec)]">
              يقرأ التطبيق أرقام الهاتف لاكتشاف الحسابات المسجّلة فقط. تُحوَّل الأرقام محلياً على جهازك إلى بصمات مشفّرة (SHA-256)، ولا يتم رفع دفتر الأسماء أو الأرقام غير المسجّلة إلى الخادم أبداً.
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--wa-text-sec)]">
              الأسماء الشخصية التي تعدّلها داخل التطبيق (مثل «قاسم أخي») تبقى ثابتة ولا تتأثر بتغيير الاسم العام للطرف الآخر.
            </p>
            {contactsPermDenied && (
              <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11.5px] leading-relaxed text-amber-200">
                لم يتم منح إذن جهات الاتصال. إذا كنت قد رفضته بشكل دائم، يمكنك تفعيله من إعدادات التطبيق في Android ولن تتأثر محادثاتك عند الإلغاء.
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {contactsPermDenied && isCapacitorAndroid() ? (
                <button
                  type="button"
                  onClick={() => {
                    void openNativeAppSettings();
                    setContactsConsentOpen(false);
                  }}
                  className="flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--wa-accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                >
                  فتح إعدادات التطبيق
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleConfirmPhoneSyncConsent}
                  className="flex h-10 flex-1 items-center justify-center rounded-full bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                >
                  موافقة ومزامنة
                </button>
              )}
              <button
                type="button"
                onClick={() => setContactsConsentOpen(false)}
                className="flex h-10 items-center justify-center rounded-full bg-[var(--wa-hover)] px-4 text-xs font-medium text-[var(--wa-text)]"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safety Number Modal */}
      {verifyOpen && activePeer && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-view-in">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-5 text-center shadow-2xl">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <h2 className="mt-3 text-base font-semibold text-[var(--wa-text)]">رقم الأمان</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--wa-text-sec)]">
              قارن هذا الرقم مع الطرف الآخر للتأكد من أن الدردشة مشفّرة بالكامل.
            </p>
            <div dir="ltr" className="mt-4 rounded-xl bg-[var(--wa-panel)] px-4 py-4 font-mono text-base tracking-[0.18em] text-[var(--wa-accent-text)] tabular-nums">
              {safetyNumber}
            </div>
            <button
              type="button"
              onClick={() => setVerifyOpen(false)}
              className="mt-4 h-10 w-full rounded-full bg-[var(--wa-accent)] text-xs font-semibold text-white"
            >
              تم
            </button>
          </div>
        </div>
      )}

      {/* Clear Chat Confirmation */}
      {confirmClearOpen && activeConv && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm animate-view-in">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-5 shadow-2xl">
            <h2 className="text-base font-semibold text-[var(--wa-text)]">مسح محتوى الدردشة؟</h2>
            <p className="mt-2 text-xs text-[var(--wa-text-sec)]">
              سيتم حذف جميع الرسائل نهائياً من قاعدة البيانات.
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  setConfirmClearOpen(false);
                  try {
                    await clearConversationMessages(activeConv.id);
                    showToast('تم مسح الدردشة');
                  } catch (err) {
                    setChatError(err instanceof Error ? err.message : 'تعذر المسح.');
                  }
                }}
                className="h-10 flex-1 rounded-full bg-[var(--wa-danger)] text-xs font-semibold text-white"
              >
                مسح الكل
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="h-10 flex-1 rounded-full bg-[var(--wa-hover)] text-xs font-medium text-[var(--wa-text)]"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chat Info Drawer */}
      {chatInfoOpen && activeConv && activePeer && (
        <ChatInfoDrawer
          peerName={activePeer.name}
          peerPhoneDisplay={activePeer.phoneDisplay}
          peerAccount={peerAccount}
          isSelf={activePeer.isSelf}
          isMuted={mutedConvIds.includes(activeConv.id)}
          isArchived={archivedConvIds.includes(activeConv.id)}
          isPinnedChat={pinnedConvIds.includes(activeConv.id)}
          isBlockedByMe={isBlockedByMe}
          isBlockedByPeer={isBlockedByPeer}
          pinnedMessages={pinnedMessages}
          starredMessages={starredMessagesInChat}
          hidePhoneInList={uiSettings.hidePhoneInList}
          presenceLabel={presenceLabel}
          publicName={activePeer.publicName}
          localName={activePeer.localName}
          isSavedContact={activePeer.isSavedLocally}
          onEditLocalName={
            activePeer.isSelf
              ? undefined
              : () =>
                  openEditLocalNameModal({
                    phoneHash: activePeer.phoneHash,
                    e164: phoneMap[activePeer.phoneHash] ?? savedContactsByHash.get(activePeer.phoneHash)?.e164 ?? null,
                    publicName: activePeer.publicName,
                    localName: activePeer.localName,
                    publicKeySpki: activePeer.publicKey,
                    keyFingerprint: activePeer.fingerprint,
                    isSavedLocally: activePeer.isSavedLocally,
                  })
          }
          onClose={() => setChatInfoOpen(false)}
          onStartAudioCall={() => void handleStartCallWithPermissions(activeConv, 'audio')}
          onStartVideoCall={() => void handleStartCallWithPermissions(activeConv, 'video')}
          onOpenVerify={() => void handleOpenVerify()}
          onTogglePinChat={() => togglePinChat(activeConv.id)}
          onToggleMute={() => toggleMuteChat(activeConv.id)}
          onToggleArchive={() => toggleArchiveChat(activeConv.id)}
          onToggleBlock={() => void handleToggleBlock()}
          onJumpToMessage={handleJumpToMessage}
          onClearChat={() => setConfirmClearOpen(true)}
          onDeleteChatLocally={handleDeleteChatLocally}
          onOpenWallpaper={() =>
            setWallpaperModalTarget({
              kind: 'chat',
              id: activeConv.id,
              title: `خلفية دردشة ${activePeer.name}`,
            })
          }
        />
      )}

      {/* Message Info Modal */}
      {infoModalMsg && activePeer && identity && (
        <MessageInfoModal
          message={infoModalMsg}
          isMine={infoModalMsg.senderHash === identity.phoneHash}
          isSelfConv={activePeer.isSelf}
          peerDeliveredMs={activePeer.peerLastDeliveredMs}
          peerReadMs={activePeer.peerLastReadMs}
          peerPhoneHash={activePeer.phoneHash}
          onClose={() => setInfoModalMsg(null)}
        />
      )}

      {/* Fullscreen Image/Album Lightbox */}
      {lightbox && lightbox.items[lightbox.index] && (
        <div
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/92 p-4 backdrop-blur-sm animate-view-in"
          onClick={() => setLightbox(null)}
        >
          <div className="absolute left-4 right-4 top-4 flex items-center justify-between" onClick={(e) => e.stopPropagation()}>
            <a
              href={lightbox.items[lightbox.index].url}
              download={`image-${lightbox.index + 1}.jpg`}
              className="flex h-10 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-medium text-white"
            >
              <Download className="h-4 w-4" />
              <span>حفظ</span>
            </a>
            {lightbox.items.length > 1 && (
              <span className="font-mono text-xs text-white/80 tabular-nums">
                {lightbox.index + 1} / {lightbox.items.length}
              </span>
            )}
            <button type="button" onClick={() => setLightbox(null)} className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="relative flex w-full max-w-4xl items-center justify-center" onClick={(e) => e.stopPropagation()}>
            {lightbox.items.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightbox((prev) =>
                    prev ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length } : null,
                  )
                }
                className="absolute right-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
            <img src={lightbox.items[lightbox.index].url} alt="" className="max-h-[82dvh] max-w-full rounded-xl object-contain" />
            {lightbox.items.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setLightbox((prev) => (prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null))
                }
                className="absolute left-2 flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}
          </div>
          {lightbox.items[lightbox.index].caption && (
            <p className="mt-3 max-w-lg text-center text-sm text-white">{lightbox.items[lightbox.index].caption}</p>
          )}
        </div>
      )}

      {/* Action Menu */}
      {(() => {
        const activeActionMsg = actionMenuMsgId ? messages.find((m) => m.id === actionMenuMsgId) ?? null : null;
        if (!activeActionMsg || !identity || !activeConv) return null;
        return (
          <MessageActionMenu
            message={activeActionMsg}
            myPhoneHash={identity.phoneHash}
            isPinned={Boolean(activeConv.pinnedMessageIds?.includes(activeActionMsg.id))}
            isStarred={starredMsgIds.includes(activeActionMsg.id)}
            showingCipher={showCipherIds.has(activeActionMsg.id)}
            showCipherOption={uiSettings.showCipherInspectButton}
            onClose={() => setActionMenuMsgId(null)}
            onReact={(emoji) => void handleToggleReaction(activeActionMsg, emoji)}
            onReply={() => handleStartReply(activeActionMsg)}
            onEdit={() => handleStartEdit(activeActionMsg)}
            onForward={() => setForwardMsg(activeActionMsg)}
            onCopy={() => void handleCopyMessage(activeActionMsg)}
            onTogglePin={() => void handleTogglePinMessage(activeActionMsg.id)}
            onToggleStar={() => handleToggleStarMessage(activeActionMsg.id)}
            onSelectMode={() => {
              setSelectMode(true);
              setSelectedMsgIds(new Set([activeActionMsg.id]));
            }}
            onShowInfo={() => setInfoModalMsg(activeActionMsg)}
            onToggleCipher={() => toggleCipherPreview(activeActionMsg.id)}
            onDeleteForMe={() => void handleDeleteForMe(activeActionMsg.id)}
            onDeleteForEveryone={() => void handleDeleteForEveryone(activeActionMsg)}
          />
        );
      })()}

      {/* Forward Modal */}
      {(forwardMsg || (bulkForwardMsgs && bulkForwardMsgs.length > 0)) && (
        <ForwardMessageModal
          message={(forwardMsg ?? bulkForwardMsgs![0])!}
          targets={forwardTargets}
          hidePhoneInList={uiSettings.hidePhoneInList}
          sending={forwarding}
          onClose={() => {
            setForwardMsg(null);
            setBulkForwardMsgs(null);
          }}
          onConfirmForward={handleConfirmForward}
        />
      )}

      {/* Toast */}
      {toastText && (
        <div className="pointer-events-none fixed bottom-24 left-1/2 z-[75] -translate-x-1/2 rounded-full bg-[var(--wa-panel)] px-4 py-2 text-xs font-medium text-[var(--wa-text)] shadow-xl ring-1 ring-[var(--wa-border)] animate-view-in">
          {toastText}
        </div>
      )}

      {/* WhatsApp New Action Menu (New Chat / New Group / New Channel) */}
      {newMenuOpen && (
        <div
          onClick={() => setNewMenuOpen(false)}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 backdrop-blur-xs sm:items-center animate-view-in"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-3">
              <h2 className="text-sm font-semibold text-[var(--wa-text)]">بدء محادثة جديدة</h2>
              <button type="button" onClick={() => setNewMenuOpen(false)}>
                <X className="h-4 w-4 text-[var(--wa-text-sec)]" />
              </button>
            </div>
            <div className="p-2 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  setCreateGroupOpen(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right hover:bg-[var(--wa-hover)]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white">
                  <Users className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-[var(--wa-text)]">مجموعة جديدة</div>
                  <div className="text-[11px] text-[var(--wa-text-sec)]">تحدث مع عدة أشخاص في مكان واحد</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  setNewChatOpen(true);
                  setPeerStatus({ state: 'idle' });
                  setPeerLocalPhone('');
                  setSavedFeedback(false);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right hover:bg-[var(--wa-hover)]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white">
                  <UserPlus className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-[var(--wa-text)]">جهة اتصال جديدة</div>
                  <div className="text-[11px] text-[var(--wa-text-sec)]">بدء دردشة مشفّرة عبر رقم الهاتف</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewMenuOpen(false);
                  setCreateChannelOpen(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right hover:bg-[var(--wa-hover)]"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--wa-accent)] text-white">
                  <Radio className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-semibold text-[var(--wa-text)]">قناة جديدة</div>
                  <div className="text-[11px] text-[var(--wa-text-sec)]">انشر التحديثات والأخبار لمتابعيك</div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Group Modal */}
      {createGroupOpen && identity && (
        <CreateGroupModal
          contacts={contactsWithAvatars}
          onClose={() => setCreateGroupOpen(false)}
          onCreate={async (params) => {
            const grp = await createGroup({
              ...params,
              creatorHash: identity.phoneHash,
              creatorName: identity.displayName,
            });
            setSelectedId(null);
            setSelectedChannelId(null);
            setSelectedGroupId(grp.id);
            setSidebarTab('chats');
            setMobileShowChat(true);
            showToast('تم إنشاء المجموعة');
          }}
          onJoinByCode={async (code) => {
            const res = await joinGroupByInviteCode({
              inviteCode: code,
              userHash: identity.phoneHash,
              userName: identity.displayName,
            });
            if (res.status === 'joined' || res.status === 'already_member') {
              setSelectedId(null);
              setSelectedChannelId(null);
              setSelectedGroupId(res.group.id);
              setSidebarTab('chats');
              setMobileShowChat(true);
              showToast(
                res.status === 'already_member'
                  ? `أنت عضو بالفعل في «${res.group.name}»`
                  : `انضممت إلى «${res.group.name}»`,
              );
            }
            return { status: res.status, groupName: res.group.name };
          }}
        />
      )}

      {/* Per-chat / Per-group / Global Wallpaper Picker Modal */}
      {wallpaperModalTarget && (
        <WallpaperPickerModal
          title={wallpaperModalTarget.title}
          current={
            wallpaperModalTarget.kind === 'group'
              ? chatWallpapersMap[`grp:${wallpaperModalTarget.id}`] ?? globalWallpaper
              : chatWallpapersMap[wallpaperModalTarget.id] ?? globalWallpaper
          }
          allowScopeToggle
          onClose={() => setWallpaperModalTarget(null)}
          onSave={(cfg, scope) => {
            if (scope === 'global') {
              writeGlobalWallpaper(cfg);
              setGlobalWallpaper(cfg);
              if (identity?.phoneHash && cfg.mode === 'image' && cfg.value) {
                void saveLocalAsset({
                  phoneHash: identity.phoneHash,
                  category: 'wallpapers',
                  mediaId: 'wallpaper_global',
                  mime: 'image/webp',
                  dataUrlOrBase64: cfg.value,
                  pinned: true,
                });
              }
              showToast('تم تطبيق الخلفية على جميع الدردشات');
            } else {
              const key =
                wallpaperModalTarget.kind === 'group'
                  ? `grp:${wallpaperModalTarget.id}`
                  : wallpaperModalTarget.id;
              setChatWallpapersMap(writeChatWallpaper(key, cfg));
              if (identity?.phoneHash && cfg.mode === 'image' && cfg.value) {
                void saveLocalAsset({
                  phoneHash: identity.phoneHash,
                  category: 'wallpapers',
                  mediaId: `wallpaper_${key}`,
                  mime: 'image/webp',
                  dataUrlOrBase64: cfg.value,
                  pinned: true,
                });
              }
              showToast('تم تحديث خلفية هذه المحادثة');
            }
          }}
        />
      )}

      {/* Create Channel Modal */}
      {createChannelOpen && identity && (
        <CreateChannelModal
          onClose={() => setCreateChannelOpen(false)}
          onCreate={async (params) => {
            const ch = await createChannel({
              ...params,
              ownerHash: identity.phoneHash,
              ownerName: identity.displayName,
            });
            setSelectedId(null);
            setSelectedGroupId(null);
            setSelectedChannelId(ch.id);
            setSidebarTab('status');
            setMobileShowChat(true);
            showToast('تم إنشاء القناة');
          }}
        />
      )}

      {/* Direct Audio/Video Call Overlay (pure local-network P2P) */}
      <CallOverlay
        phase={call.phase}
        callType={call.callType}
        peerName={call.peerName}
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
      {mediaRationale && (
        <PermissionRationaleModal
          kind={mediaRationale.kind}
          permanentlyDenied={mediaRationale.permanentlyDenied}
          onConfirm={() => void handleConfirmMediaRationale()}
          onCancel={() => setMediaRationale(null)}
        />
      )}
    </div>
  );
};
