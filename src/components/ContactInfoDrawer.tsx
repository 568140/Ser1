import React, { useMemo, useState } from 'react';
import {
  Archive,
  Bell,
  BellOff,
  Check,
  Copy,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Mic,
  PhoneCall,
  Pin,
  PinOff,
  Play,
  ShieldCheck,
  Star,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { formatFileSize, formatMediaDuration } from '../utils/media';
import type { PlainMessage } from '../types/appTypes';

interface ContactInfoDrawerProps {
  peerName: string;
  peerAvatar?: string;
  peerAbout?: string;
  peerPhoneDisplay: string | null;
  peerFingerprint: string;
  presenceLabel: string;
  isOnline: boolean;
  isSelf: boolean;
  isPinned: boolean;
  isMuted: boolean;
  isArchived: boolean;
  hidePhoneInList: boolean;
  messages: PlainMessage[];
  starredCountInChat: number;
  onClose: () => void;
  onCallAudio: () => void;
  onCallVideo: () => void;
  onOpenVerify: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onToggleArchive: () => void;
  onClearChat: () => void;
  onOpenImage: (url: string, mime: string, caption?: string) => void;
  onOpenVideo: (url: string, mime: string, caption?: string) => void;
  onDownloadMessage: (msg: PlainMessage) => void;
  onJumpToMessage: (msgId: string) => void;
  onOpenStarred: () => void;
}

type MediaTab = 'images' | 'videos' | 'files' | 'audio';

export const ContactInfoDrawer: React.FC<ContactInfoDrawerProps> = ({
  peerName,
  peerAvatar,
  peerAbout,
  peerPhoneDisplay,
  peerFingerprint,
  presenceLabel,
  isOnline,
  isSelf,
  isPinned,
  isMuted,
  isArchived,
  hidePhoneInList,
  messages,
  starredCountInChat,
  onClose,
  onCallAudio,
  onCallVideo,
  onOpenVerify,
  onTogglePin,
  onToggleMute,
  onToggleArchive,
  onClearChat,
  onOpenImage,
  onOpenVideo,
  onDownloadMessage,
  onJumpToMessage,
  onOpenStarred,
}) => {
  const [mediaTab, setMediaTab] = useState<MediaTab>('images');
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [zoomAvatar, setZoomAvatar] = useState(false);

  const images = useMemo(
    () => messages.filter((m) => m.msgType === 'image' && m.media && !m.failedToDecrypt).reverse(),
    [messages],
  );
  const videos = useMemo(
    () => messages.filter((m) => m.msgType === 'video' && m.media && !m.failedToDecrypt).reverse(),
    [messages],
  );
  const files = useMemo(
    () => messages.filter((m) => m.msgType === 'file' && m.media && !m.failedToDecrypt).reverse(),
    [messages],
  );
  const audios = useMemo(
    () => messages.filter((m) => m.msgType === 'audio' && m.media && !m.failedToDecrypt).reverse(),
    [messages],
  );

  const handleCopyPhone = async () => {
    if (!peerPhoneDisplay) return;
    try {
      await navigator.clipboard.writeText(peerPhoneDisplay);
      setCopiedPhone(true);
      window.setTimeout(() => setCopiedPhone(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div
      className="fixed inset-0 z-[52] flex justify-end bg-black/55 backdrop-blur-[1px] animate-view-in"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-dvh w-full max-w-[390px] flex-col border-r border-[#222E35] bg-[#111B21] shadow-2xl shadow-black/75"
      >
        <header className="flex h-[59px] shrink-0 items-center gap-3 bg-[#202C33] px-4">
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق معلومات جهة الاتصال"
            className="flex h-9 w-9 items-center justify-center rounded-full text-[#AEBAC1] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
          >
            <X className="h-5 w-5" />
          </button>
          <h2 className="text-[16px] font-medium text-[#E9EDEF]">
            {isSelf ? 'معلومات مساحتي الخاصة' : 'معلومات جهة الاتصال'}
          </h2>
        </header>

        <div className="flex-1 overflow-y-auto space-y-2.5 pb-6">
          {/* Avatar & Identity Card */}
          <div className="flex flex-col items-center bg-[#111B21] px-6 py-7 text-center border-b border-[#222E35]">
            <button
              type="button"
              disabled={!peerAvatar}
              onClick={() => peerAvatar && setZoomAvatar(true)}
              className={peerAvatar ? 'cursor-zoom-in transition-transform hover:scale-[1.03]' : 'cursor-default'}
            >
              <Avatar name={peerName} src={peerAvatar} size="2xl" isSelf={isSelf} online={isOnline} />
            </button>

            <h3 className="mt-4 text-xl font-medium text-[#E9EDEF]">{peerName}</h3>
            {!isSelf && peerPhoneDisplay && !hidePhoneInList && (
              <button
                type="button"
                onClick={() => void handleCopyPhone()}
                className="mt-1 flex items-center gap-1.5 text-sm text-[#8696A0] hover:text-[#E9EDEF]"
              >
                <span dir="ltr" className="font-mono tabular-nums">
                  {peerPhoneDisplay}
                </span>
                {copiedPhone ? (
                  <Check className="h-3.5 w-3.5 text-[#00A884]" />
                ) : (
                  <Copy className="h-3.5 w-3.5 opacity-70" />
                )}
              </button>
            )}
            {!isSelf && presenceLabel && (
              <div className={`mt-1 text-xs ${isOnline ? 'text-[#00A884]' : 'text-[#8696A0]'}`}>
                {presenceLabel}
              </div>
            )}

            {/* Quick call buttons */}
            {!isSelf && (
              <div className="mt-5 flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCallAudio();
                  }}
                  className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-[#222E35] bg-[#202C33] text-[#00A884] transition-colors hover:bg-[#2A3942]"
                >
                  <PhoneCall className="h-5 w-5" />
                  <span className="text-[11.5px] font-medium text-[#E9EDEF]">صوتي</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCallVideo();
                  }}
                  className="flex h-16 w-24 flex-col items-center justify-center gap-1 rounded-xl border border-[#222E35] bg-[#202C33] text-[#00A884] transition-colors hover:bg-[#2A3942]"
                >
                  <Video className="h-5 w-5" />
                  <span className="text-[11.5px] font-medium text-[#E9EDEF]">فيديو</span>
                </button>
              </div>
            )}
          </div>

          {/* About / Bio */}
          <div className="bg-[#202C33] px-5 py-3.5">
            <div className="text-[12px] text-[#00A884]">الحالة / نبذة</div>
            <p className="mt-1 text-[14px] leading-relaxed text-[#E9EDEF]">
              {peerAbout?.trim() || (isSelf ? 'مساحة ملاحظاتك الشخصية المشفّرة.' : 'متاح على المراسلة المشفّرة')}
            </p>
          </div>

          {/* Shared Media Gallery */}
          <div className="bg-[#202C33] px-4 py-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#E9EDEF]">الوسائط والملفات المشفّرة</span>
              <span className="font-mono text-xs text-[#8696A0] tabular-nums">
                {images.length + videos.length + files.length + audios.length}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-4 gap-1 rounded-lg bg-[#111B21] p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setMediaTab('images')}
                className={`flex h-8 items-center justify-center gap-1 rounded-md font-medium transition-colors ${
                  mediaTab === 'images' ? 'bg-[#0A332C] text-[#00A884]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                <span>صور ({images.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setMediaTab('videos')}
                className={`flex h-8 items-center justify-center gap-1 rounded-md font-medium transition-colors ${
                  mediaTab === 'videos' ? 'bg-[#0A332C] text-[#00A884]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                <Film className="h-3.5 w-3.5 shrink-0" />
                <span>فيديو ({videos.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setMediaTab('files')}
                className={`flex h-8 items-center justify-center gap-1 rounded-md font-medium transition-colors ${
                  mediaTab === 'files' ? 'bg-[#0A332C] text-[#00A884]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span>ملف ({files.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setMediaTab('audio')}
                className={`flex h-8 items-center justify-center gap-1 rounded-md font-medium transition-colors ${
                  mediaTab === 'audio' ? 'bg-[#0A332C] text-[#00A884]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                <Mic className="h-3.5 w-3.5 shrink-0" />
                <span>صوت ({audios.length})</span>
              </button>
            </div>

            <div className="mt-3">
              {mediaTab === 'images' &&
                (images.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[#8696A0]">لا توجد صور مشتركة بعد.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {images.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onOpenImage(m.media!.url, m.media!.mime, m.caption)}
                        className="aspect-square overflow-hidden rounded-lg bg-[#111B21]"
                      >
                        <img
                          src={m.media!.url}
                          alt={m.caption || 'صورة'}
                          className="h-full w-full object-cover transition-transform hover:scale-105"
                        />
                      </button>
                    ))}
                  </div>
                ))}

              {mediaTab === 'videos' &&
                (videos.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[#8696A0]">لا توجد فيديوهات مشتركة بعد.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {videos.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onOpenVideo(m.media!.url, m.media!.mime, m.caption)}
                        className="relative aspect-square overflow-hidden rounded-lg bg-[#111B21]"
                      >
                        {m.media!.thumbUrl ? (
                          <img
                            src={m.media!.thumbUrl}
                            alt={m.caption || 'فيديو'}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-[#8696A0]">
                            <Video className="h-5 w-5" />
                          </div>
                        )}
                        <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white">
                          <Play className="h-5 w-5 fill-current" />
                        </span>
                        {m.media!.durationSec && (
                          <span
                            dir="ltr"
                            className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[9.5px] text-white tabular-nums"
                          >
                            {formatMediaDuration(m.media!.durationSec)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                ))}

              {mediaTab === 'files' &&
                (files.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[#8696A0]">لا توجد مستندات مشتركة بعد.</p>
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {files.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#111B21] px-3 py-2 text-xs text-[#E9EDEF]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onJumpToMessage(m.id);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-right hover:text-[#00A884]"
                        >
                          <FileText className="h-4 w-4 shrink-0 text-[#B3A4FF]" />
                          <div className="min-w-0">
                            <div dir="auto" className="truncate font-medium">
                              {m.media!.fileName || 'مستند'}
                            </div>
                            {typeof m.media!.sizeBytes === 'number' && (
                              <div className="text-[10px] text-[#8696A0] tabular-nums">
                                {formatFileSize(m.media!.sizeBytes)}
                              </div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadMessage(m)}
                          aria-label={`تحميل ${m.media!.fileName || 'المستند'}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#202C33] text-[#00A884] hover:bg-[#2A3942]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}

              {mediaTab === 'audio' &&
                (audios.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[#8696A0]">لا توجد تسجيلات صوتية بعد.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {audios.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#111B21] px-3 py-2 text-xs text-[#E9EDEF]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onJumpToMessage(m.id);
                          }}
                          className="flex min-w-0 flex-1 items-center justify-between gap-2 hover:text-[#00A884]"
                        >
                          <div className="flex items-center gap-2">
                            <Mic className="h-3.5 w-3.5 text-[#00A884]" />
                            <span>رسالة صوتية</span>
                          </div>
                          <span dir="ltr" className="font-mono text-[#8696A0] tabular-nums">
                            {formatMediaDuration(m.media!.durationSec ?? 0)}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadMessage(m)}
                          aria-label="تحميل التسجيل الصوتي"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#202C33] text-[#00A884] hover:bg-[#2A3942]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ))}
            </div>
          </div>

          {/* Chat Settings Rows */}
          <div className="divide-y divide-[#222E35] bg-[#202C33]">
            <button
              type="button"
              onClick={onOpenStarred}
              className="flex w-full items-center justify-between px-5 py-3.5 text-right text-[14px] text-[#E9EDEF] hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-3.5">
                <Star className="h-[18px] w-[18px] text-[#FFD279]" />
                <span>الرسائل المميزة بنجمة</span>
              </div>
              <span className="font-mono text-xs text-[#8696A0] tabular-nums">
                {starredCountInChat}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              className="flex w-full items-center justify-between px-5 py-3.5 text-right text-[14px] text-[#E9EDEF] hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-3.5">
                {isMuted ? (
                  <BellOff className="h-[18px] w-[18px] text-[#8696A0]" />
                ) : (
                  <Bell className="h-[18px] w-[18px] text-[#AEBAC1]" />
                )}
                <span>{isMuted ? 'إلغاء كتم الإشعارات' : 'كتم الإشعارات'}</span>
              </div>
            </button>

            <button
              type="button"
              onClick={onTogglePin}
              className="flex w-full items-center justify-between px-5 py-3.5 text-right text-[14px] text-[#E9EDEF] hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-3.5">
                {isPinned ? (
                  <PinOff className="h-[18px] w-[18px] text-[#00A884]" />
                ) : (
                  <Pin className="h-[18px] w-[18px] text-[#AEBAC1]" />
                )}
                <span>{isPinned ? 'إلغاء تثبيت المحادثة' : 'تثبيت المحادثة في الأعلى'}</span>
              </div>
            </button>

            <button
              type="button"
              onClick={onToggleArchive}
              className="flex w-full items-center justify-between px-5 py-3.5 text-right text-[14px] text-[#E9EDEF] hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-3.5">
                <Archive className="h-[18px] w-[18px] text-[#AEBAC1]" />
                <span>{isArchived ? 'إخراج من الأرشيف' : 'أرشفة المحادثة'}</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenVerify();
              }}
              className="flex w-full items-center justify-between px-5 py-3.5 text-right text-[14px] text-[#E9EDEF] hover:bg-white/[0.04]"
            >
              <div className="flex items-center gap-3.5">
                <ShieldCheck className="h-[18px] w-[18px] text-[#00A884]" />
                <div>
                  <div>التشفير من طرف إلى طرف</div>
                  <div dir="ltr" className="text-right font-mono text-[10.5px] text-[#8696A0]">
                    {peerFingerprint.slice(0, 14)}…
                  </div>
                </div>
              </div>
            </button>
          </div>

          {/* Danger Zone */}
          <div className="bg-[#202C33]">
            <button
              type="button"
              onClick={() => {
                onClose();
                onClearChat();
              }}
              className="flex w-full items-center gap-3.5 px-5 py-3.5 text-right text-[14px] text-[#F15C6D] hover:bg-[#F15C6D]/10"
            >
              <Trash2 className="h-[18px] w-[18px]" />
              <span>مسح جميع رسائل المحادثة</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Avatar full-screen zoom */}
      {zoomAvatar && peerAvatar && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setZoomAvatar(false);
          }}
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/95 p-6 animate-view-in"
        >
          <button
            type="button"
            onClick={() => setZoomAvatar(false)}
            aria-label="إغلاق الصورة الشخصية"
            className="absolute left-5 top-5 flex h-10 w-10 items-center justify-center rounded-full bg-[#202C33] text-white"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={peerAvatar}
            alt={peerName}
            className="max-h-[80dvh] max-w-full rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
