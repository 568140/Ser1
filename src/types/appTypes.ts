import type { Timestamp } from 'firebase/firestore';

export const APP_LIMITS = {
  idRegex: /^[a-zA-Z0-9_-]+$/,
  phoneE164Regex: /^\+[1-9][0-9]{6,14}$/,
  phoneHashRegex: /^[a-f0-9]{64}$/,
  maxIdLength: 160,
  maxNameLength: 64,
  maxBioLength: 180,
  maxAvatarDataUrlLength: 180000,
  pbkdf2Rounds: 210000,
  maxCiphertextLength: 750000,
  maxPlaintextLength: 2000,
  maxAudioDurationSec: 60,
  maxImageDimensionPx: 960,
  maxRawMediaBytes: 480000,
  maxAlbumImages: 4,
  maxPinnedMessages: 5,
  deleteForEveryoneWindowMs: 60 * 60 * 1000, // 1 hour
  editWindowMs: 60 * 60 * 1000, // 1 hour
} as const;

export type UnlockTrigger = 'equals' | 'double_equals';
export type MessageType = 'text' | 'image' | 'audio' | 'video' | 'file' | 'album' | 'contact' | 'location' | 'sticker';
export type CallType = 'audio' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed';
export type ChatFontSize = 'sm' | 'md' | 'lg';
export type PrivacyVisibility = 'everyone' | 'contacts' | 'nobody';
export type ThemeMode = 'dark' | 'light';
export type AppLanguage = 'ar' | 'en';

export interface ProfilePrivacySettings {
  lastSeen: PrivacyVisibility;
  avatar: PrivacyVisibility;
  bio: PrivacyVisibility;
}

export interface AppUiSettings {
  lockOnHide: boolean;
  sendReadReceipts: boolean;
  hidePhoneInList: boolean;
  sendOnEnter: boolean;
  fontSize: ChatFontSize;
  showCipherInspectButton: boolean;
  enableSounds: boolean;
  showSafetyNumberInCall: boolean;
  theme: ThemeMode;
  language: AppLanguage;
  browserNotifications: boolean;
  hideNotificationPreview: boolean;
}

export interface LocalStorageStats {
  savedContactsCount: number;
  cachedPhonesCount: number;
  calcHistoryCount: number;
}

export interface PhoneAccountDoc {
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
  bio?: string;
  avatarDataUrl?: string;
  isOnline?: boolean;
  lastActiveAt?: Timestamp;
  privacySettings?: ProfilePrivacySettings;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DeviceSessionDoc {
  id: string;
  deviceLabel: string;
  revoked: boolean;
  createdAt?: Timestamp;
  lastSeenAt?: Timestamp;
}

export interface LocalIdentity {
  phoneNumber: string;
  phoneHash: string;
  displayName: string;
}

export type ContactSource = 'manual' | 'phone_sync';

export interface SavedContact {
  phoneHash: string;
  e164: string;
  displayName: string;
  localName?: string;
  publicName?: string;
  phoneBookName?: string;
  isFavorite?: boolean;
  source?: ContactSource;
  lastSyncedAt?: number;
  updatedAt?: number;
  publicKeySpki: string;
  keyFingerprint: string;
  savedAt: number;
}

export interface UnregisteredPhoneContact {
  e164: string;
  phoneHash: string;
  displayName: string;
  source: 'phone_sync';
  lastCheckedAt: number;
}

export interface ContactTombstone {
  phoneHash: string;
  deletedAt: number;
}

export interface ContactsSyncMeta {
  lastPhoneSyncAt?: number;
  lastCloudSyncAt?: number;
  lastCloudPushAt?: number;
  phoneSyncConsent?: boolean;
  lookupCache: Record<string, { found: boolean; checkedAt: number }>;
}

export interface ThreadRecord {
  id: string;
  members: string[];
  isSelf: boolean;
  aPhoneHash: string;
  aName: string;
  aPublicKey: string;
  aFingerprint: string;
  bPhoneHash: string;
  bName: string;
  bPublicKey: string;
  bFingerprint: string;
  lastSenderHash: string;
  lastMessageAt?: Timestamp;
  aLastDeliveredAt?: Timestamp;
  bLastDeliveredAt?: Timestamp;
  aLastReadAt?: Timestamp;
  bLastReadAt?: Timestamp;
  aTypingAt?: Timestamp;
  bTypingAt?: Timestamp;
  aRecordingAt?: Timestamp;
  bRecordingAt?: Timestamp;
  pinnedMessageIds?: string[];
  blockedBy?: string[];
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ReplyQuote {
  id: string;
  senderHash: string;
  senderName: string;
  msgType: MessageType;
  preview: string;
}

export interface EncryptedTextPayload {
  v: 1;
  type: 'text';
  text: string;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
  edited?: boolean;
  deleted?: boolean;
}

export interface CipherMessage {
  id: string;
  senderHash: string;
  ciphertext: string;
  iv: string;
  msgType: MessageType;
  reactions?: Record<string, string>;
  editedAt?: Timestamp;
  deletedForEveryone?: boolean;
  deletedFor?: string[];
  listenedBy?: string[];
  createdAt?: Timestamp;
  pending?: boolean;
}

export interface AlbumMediaItem {
  mime: string;
  data: string;
  width?: number;
  height?: number;
}

export interface EncryptedMediaPayload {
  v: 1;
  type: 'image' | 'audio' | 'video' | 'file' | 'album';
  mime?: string;
  data?: string;
  items?: AlbumMediaItem[];
  fileName?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  waveform?: number[];
  caption?: string;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
  deleted?: boolean;
}

export interface DecodedMedia {
  mime: string;
  base64: string;
  url: string;
  width?: number;
  height?: number;
  durationSec?: number;
  waveform?: number[];
  fileName?: string;
  sizeBytes?: number;
}

export interface DecodedAlbumItem {
  mime: string;
  base64: string;
  url: string;
  width?: number;
  height?: number;
}

export interface ContactCardPayload {
  v: 1;
  type: 'contact';
  phoneHash: string;
  displayName: string;
  publicKeySpki: string;
  keyFingerprint: string;
  phoneDisplay?: string;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
}

export interface LocationPayload {
  v: 1;
  type: 'location';
  lat: number;
  lng: number;
  label?: string;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
}

export interface StickerPayload {
  v: 1;
  type: 'sticker';
  kind: 'emoji_art' | 'image';
  emoji?: string;
  label?: string;
  bg?: string;
  mime?: string;
  data?: string;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
}

export interface ChatWallpaperConfig {
  mode: 'default' | 'solid' | 'gradient' | 'image';
  value: string;
  dim?: number;
}

export type StatusKind = 'text' | 'image' | 'video';

export type StatusPrivacyMode = 'contacts' | 'except' | 'only';

export interface StatusPrivacyConfig {
  mode: StatusPrivacyMode;
  excludedHashes: string[];
  includedHashes: string[];
}

export interface StatusUpdateDoc {
  id: string;
  authorHash: string;
  authorName: string;
  authorAvatar?: string;
  kind: StatusKind;
  text?: string;
  bgColor?: string;
  imageDataUrl?: string;
  videoDataUrl?: string;
  videoMime?: string;
  videoDurationSec?: number;
  caption?: string;
  privacyMode?: StatusPrivacyMode;
  allowedHashes?: string[];
  excludedHashes?: string[];
  expiresAt?: Timestamp;
  createdAt?: Timestamp;
  // Local-only transient fields for durable Status Outbox display
  localOnly?: boolean;
  pending?: boolean;
  deliveryStatus?: 'queued' | 'sending' | 'failed';
  lastError?: string;
  localCreatedAtMs?: number;
}

export interface StatusViewDoc {
  id: string;
  statusId: string;
  viewerHash: string;
  viewerName: string;
  viewerAvatar?: string;
  viewedAt?: Timestamp;
  localViewedAtMs?: number;
}

export interface StatusReactionDoc {
  id: string;
  statusId: string;
  reactorHash: string;
  emoji: string;
  createdAt?: Timestamp;
}

export interface PlainMessage {
  id: string;
  senderHash: string;
  msgType: MessageType;
  text: string;
  caption?: string;
  media?: DecodedMedia;
  album?: DecodedAlbumItem[];
  contactCard?: ContactCardPayload;
  location?: LocationPayload;
  sticker?: StickerPayload;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
  edited?: boolean;
  editedAtMs?: number;
  deletedForEveryone?: boolean;
  deletedFor?: string[];
  listenedBy?: string[];
  reactions?: Record<string, string>;
  ciphertext: string;
  iv: string;
  createdAtMs: number;
  pending?: boolean;
  failed?: boolean;
  failedToDecrypt?: boolean;
}

export interface CallSignalDoc {
  id: string;
  convId: string;
  callerHash: string;
  calleeHash: string;
  callType: CallType;
  status: CallStatus;
  offerCiphertext: string;
  offerIv: string;
  answerCiphertext?: string;
  answerIv?: string;
  endedByHash?: string;
  durationSec?: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface IceCandidateDoc {
  id: string;
  senderHash: string;
  role: 'caller' | 'callee';
  ciphertext: string;
  iv: string;
  createdAt?: Timestamp;
}

export interface CachedLastPreview {
  text: string;
  senderHash: string;
  msgType: MessageType;
  atMs: number;
  isDeleted?: boolean;
}

export interface LocalCalculatorPrefs {
  hasCustomCode: boolean;
  pinHash?: string;
  pinSalt?: string;
  pinIterations?: number;
  triggerMode: UnlockTrigger;
  autoLockMinutes: number;
  activePhoneNumber?: string;
  activePhoneHash?: string;
  activeDisplayName?: string;
}

export interface MathEntry {
  id: string;
  expression: string;
  result: string;
  at: number;
}

export type GroupMessageType =
  | 'text'
  | 'image'
  | 'album'
  | 'audio'
  | 'video'
  | 'file'
  | 'location'
  | 'contact'
  | 'sticker'
  | 'system';

export interface GroupMediaMeta {
  mime?: string;
  fileName?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  itemCount?: number;
}

export type GroupAuditAction =
  | 'create'
  | 'rename'
  | 'edit_description'
  | 'edit_avatar'
  | 'add_member'
  | 'remove_member'
  | 'leave'
  | 'promote_admin'
  | 'demote_admin'
  | 'update_permissions'
  | 'pin_message'
  | 'unpin_message'
  | 'invite_toggle'
  | 'invite_reset'
  | 'join_request_approved'
  | 'join_request_rejected'
  | 'join_via_invite'
  | 'clear_messages';

export interface GroupJoinRequestDoc {
  id: string;
  requesterHash: string;
  requesterName: string;
  inviteCode?: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByHash?: string;
  reviewedByName?: string;
  createdAt?: Timestamp;
  reviewedAt?: Timestamp;
}

export interface GroupAuditEntryDoc {
  id: string;
  action: GroupAuditAction;
  actorHash: string;
  actorName: string;
  targetHash?: string;
  targetName?: string;
  summary: string;
  createdAt?: Timestamp;
}

export interface GroupDoc {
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
  memberLastReadMap?: Record<string, Timestamp>;
  lastSenderHash: string;
  lastSenderName?: string;
  lastPreview?: string;
  lastMessageAt?: Timestamp;
  typingMap?: Record<string, Timestamp>;
  recordingMap?: Record<string, Timestamp>;
  createdByHash: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface GroupMessageDoc {
  id: string;
  senderHash: string;
  senderName: string;
  msgType: GroupMessageType;
  text: string;
  mediaData?: string;
  mediaMeta?: GroupMediaMeta;
  mentions?: string[];
  forwarded?: boolean;
  replyTo?: ReplyQuote;
  reactions?: Record<string, string>;
  editedAt?: Timestamp;
  deletedForEveryone?: boolean;
  deletedFor?: string[];
  createdAt?: Timestamp;
  pending?: boolean;
  deliveryStatus?: 'sending' | 'sent' | 'failed';
  localOnly?: boolean;
  errorText?: string;
}

export interface ChannelDoc {
  id: string;
  name: string;
  description?: string;
  avatarDataUrl?: string;
  ownerHash: string;
  ownerName: string;
  followerHashes: string[];
  followerCount: number;
  lastPostPreview?: string;
  lastPostAt?: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ChannelPostDoc {
  id: string;
  channelId: string;
  authorHash: string;
  authorName: string;
  kind: 'text' | 'image';
  text: string;
  imageDataUrl?: string;
  reactions?: Record<string, string>;
  createdAt?: Timestamp;
  pending?: boolean;
}

