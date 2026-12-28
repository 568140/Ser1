import type { Timestamp } from 'firebase/firestore';

export const APP_LIMITS = {
  idRegex: /^[a-zA-Z0-9_-]+$/,
  phoneE164Regex: /^\+[1-9][0-9]{6,14}$/,
  phoneHashRegex: /^[a-f0-9]{64}$/,
  maxIdLength: 160,
  maxNameLength: 64,
  maxAboutLength: 140,
  maxAvatarDataUrlLength: 45000,
  pbkdf2Rounds: 210000,
  maxCiphertextLength: 750000,
  maxPlaintextLength: 2000,
  maxAudioDurationSec: 60,
  maxVideoDurationSec: 30,
  maxImageDimensionPx: 960,
  maxRawMediaBytes: 470000,
  maxInlineFileBytes: 390000,
  fileChunkRawBytes: 390000,
  maxFileChunks: 14,
  maxDocumentBytes: 5 * 1024 * 1024,
  maxFileNameLength: 140,
} as const;

export type UnlockTrigger = 'equals' | 'double_equals';
export type MessageType = 'text' | 'image' | 'audio' | 'video' | 'file';
export type CallType = 'audio' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed';
export type ChatFontSize = 'sm' | 'md' | 'lg';

export interface AppUiSettings {
  lockOnHide: boolean;
  sendReadReceipts: boolean;
  hidePhoneInList: boolean;
  sendOnEnter: boolean;
  fontSize: ChatFontSize;
  showCipherInspectButton: boolean;
  enableSounds: boolean;
  showSafetyNumberInCall: boolean;
}

export interface LocalStorageStats {
  savedContactsCount: number;
  cachedPhonesCount: number;
  calcHistoryCount: number;
  starredMessagesCount: number;
}

export interface PhoneAccountDoc {
  phoneHash: string;
  displayName: string;
  about?: string;
  avatarDataUrl?: string;
  lastSeenAt?: Timestamp;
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
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LocalIdentity {
  phoneNumber: string;
  phoneHash: string;
  displayName: string;
  about?: string;
  avatarDataUrl?: string;
}

export interface SavedContact {
  phoneHash: string;
  e164: string;
  displayName: string;
  about?: string;
  avatarDataUrl?: string;
  publicKeySpki: string;
  keyFingerprint: string;
  savedAt: number;
}

export interface ThreadRecord {
  id: string;
  members: string[];
  isSelf: boolean;
  aPhoneHash: string;
  aName: string;
  aAvatar?: string;
  aAbout?: string;
  aPublicKey: string;
  aFingerprint: string;
  bPhoneHash: string;
  bName: string;
  bAvatar?: string;
  bAbout?: string;
  bPublicKey: string;
  bFingerprint: string;
  lastSenderHash: string;
  lastMessageAt?: Timestamp;
  lastPreviewCipher?: string;
  lastPreviewIv?: string;
  lastMsgType?: MessageType;
  aLastReadAt?: Timestamp;
  bLastReadAt?: Timestamp;
  aTypingAt?: Timestamp;
  bTypingAt?: Timestamp;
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
}

export interface CipherMessage {
  id: string;
  senderHash: string;
  ciphertext: string;
  iv: string;
  msgType: MessageType;
  reactions?: Record<string, string>;
  editedAt?: Timestamp;
  createdAt?: Timestamp;
  pending?: boolean;
}

export interface EncryptedMediaPayload {
  v: 1;
  type: 'image' | 'audio' | 'video' | 'file';
  mime: string;
  data: string;
  thumb?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fileName?: string;
  sizeBytes?: number;
  chunkCount?: number;
  chunked?: boolean;
  caption?: string;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
}

export interface DecodedMedia {
  mime: string;
  base64: string;
  url: string;
  thumbUrl?: string;
  thumbBase64?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  fileName?: string;
  sizeBytes?: number;
  chunkCount?: number;
  chunked?: boolean;
}

export interface MessageChunkDoc {
  id: string;
  index: number;
  senderHash: string;
  ciphertext: string;
  iv: string;
  createdAt?: Timestamp;
}

export interface PlainMessage {
  id: string;
  senderHash: string;
  msgType: MessageType;
  text: string;
  caption?: string;
  media?: DecodedMedia;
  replyTo?: ReplyQuote;
  forwarded?: boolean;
  reactions?: Record<string, string>;
  ciphertext: string;
  iv: string;
  createdAtMs: number;
  editedAtMs?: number;
  pending?: boolean;
  failedToDecrypt?: boolean;
}

export interface StarredMessageRecord {
  convId: string;
  msgId: string;
  peerName: string;
  senderName: string;
  msgType: MessageType;
  preview: string;
  createdAtMs: number;
  starredAt: number;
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
