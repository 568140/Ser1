import React, { useState } from 'react';
import {
  Copy,
  Download,
  Eye,
  EyeOff,
  Forward,
  Pencil,
  Reply,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { PlainMessage } from '../types/appTypes';

export const QUICK_REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏'] as const;

interface MessageActionMenuProps {
  message: PlainMessage;
  myPhoneHash: string;
  isStarred: boolean;
  canEdit: boolean;
  showingCipher: boolean;
  showCipherOption: boolean;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onEdit: () => void;
  onToggleStar: () => void;
  onForward: () => void;
  onDownload: () => void;
  onCopy: () => void;
  onToggleCipher: () => void;
  onDelete: () => void;
}

export const MessageActionMenu: React.FC<MessageActionMenuProps> = ({
  message,
  myPhoneHash,
  isStarred,
  canEdit,
  showingCipher,
  showCipherOption,
  onClose,
  onReact,
  onReply,
  onEdit,
  onToggleStar,
  onForward,
  onDownload,
  onCopy,
  onToggleCipher,
  onDelete,
}) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const myCurrentEmoji = message.reactions?.[myPhoneHash] ?? null;
  const copyableText =
    !message.failedToDecrypt &&
    (message.msgType === 'text' ? message.text : message.caption || '').trim();
  const canDownload =
    !message.failedToDecrypt &&
    Boolean(message.media) &&
    (message.msgType === 'image' ||
      message.msgType === 'video' ||
      message.msgType === 'audio' ||
      message.msgType === 'file');

  const canInteract = !message.pending && !message.failedToDecrypt;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[55] flex items-end justify-center bg-black/60 p-3 backdrop-blur-[2px] sm:items-center sm:p-4 animate-view-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-[330px] flex-col gap-2.5"
      >
        {/* Quick WhatsApp-style Emoji Reaction Bar */}
        {canInteract && (
          <div className="flex items-center justify-between gap-1 rounded-full bg-[#233138] px-2.5 py-1.5 shadow-2xl shadow-black/70">
            {QUICK_REACTION_EMOJIS.map((emoji) => {
              const selected = myCurrentEmoji === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => {
                    onReact(emoji);
                    onClose();
                  }}
                  aria-label={`تفاعل ${emoji}`}
                  className={`flex h-10 w-10 items-center justify-center rounded-full text-[22px] transition-transform active:scale-90 hover:scale-115 ${
                    selected ? 'bg-[#00A884]/25 ring-1 ring-[#00A884]' : 'hover:bg-white/[0.08]'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        )}

        {/* Action Sheet Card */}
        <div className="overflow-hidden rounded-xl bg-[#233138] shadow-2xl shadow-black/70">
          {/* Compact preview header */}
          <div className="flex items-center justify-between gap-2 border-b border-[#2F3E46] px-4 py-2.5">
            <p className="truncate text-xs text-[#8696A0]">
              {message.failedToDecrypt
                ? 'رسالة غير قابلة لفك التشفير'
                : message.msgType === 'image'
                  ? message.caption || 'صورة مشفّرة'
                  : message.msgType === 'video'
                    ? message.caption || 'فيديو مشفّر'
                    : message.msgType === 'file'
                      ? message.media?.fileName || message.caption || 'مستند مشفّر'
                      : message.msgType === 'audio'
                        ? 'رسالة صوتية مشفّرة'
                        : message.text}
            </p>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.06] hover:text-[#E9EDEF]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {confirmingDelete ? (
            <div className="space-y-3 p-4">
              <p className="text-xs leading-relaxed text-[#E9EDEF]">
                هل تريد حذف هذه الرسالة نهائياً من المحادثة؟
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onDelete();
                    onClose();
                  }}
                  className="h-10 flex-1 rounded-full bg-[#F15C6D] text-xs font-semibold text-[#111B21] transition-colors hover:bg-[#F57382]"
                >
                  حذف الرسالة
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="h-10 flex-1 rounded-full bg-[#182229] text-xs font-medium text-[#00A884] transition-colors hover:bg-[#111B21]"
                >
                  إلغاء
                </button>
              </div>
            </div>
          ) : (
            <div className="py-1">
              {canInteract && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onReply();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                  >
                    <Reply className="h-[18px] w-[18px] text-[#8696A0]" />
                    <span>رد</span>
                  </button>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        onEdit();
                        onClose();
                      }}
                      className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                    >
                      <Pencil className="h-[18px] w-[18px] text-[#8696A0]" />
                      <span>تعديل</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onToggleStar();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                  >
                    <Star
                      className={`h-[18px] w-[18px] ${
                        isStarred ? 'fill-[#FFD279] text-[#FFD279]' : 'text-[#8696A0]'
                      }`}
                    />
                    <span>{isStarred ? 'إزالة النجمة' : 'إضافة نجمة'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onForward();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                  >
                    <Forward className="h-[18px] w-[18px] text-[#8696A0]" />
                    <span>تحويل إلى جهة أخرى</span>
                  </button>
                </>
              )}

              {canDownload && (
                <button
                  type="button"
                  onClick={() => {
                    onDownload();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                >
                  <Download className="h-[18px] w-[18px] text-[#00A884]" />
                  <span>
                    {message.msgType === 'image'
                      ? 'تحميل الصورة'
                      : message.msgType === 'video'
                        ? 'تحميل الفيديو'
                        : message.msgType === 'audio'
                          ? 'تحميل التسجيل الصوتي'
                          : 'تحميل المستند'}
                  </span>
                </button>
              )}

              {copyableText && (
                <button
                  type="button"
                  onClick={() => {
                    onCopy();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                >
                  <Copy className="h-[18px] w-[18px] text-[#8696A0]" />
                  <span>نسخ النص</span>
                </button>
              )}

              {showCipherOption && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleCipher();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#E9EDEF] transition-colors hover:bg-[#182229]"
                >
                  {showingCipher ? (
                    <EyeOff className="h-[18px] w-[18px] text-[#8696A0]" />
                  ) : (
                    <Eye className="h-[18px] w-[18px] text-[#00A884]" />
                  )}
                  <span>{showingCipher ? 'عرض الرسالة المفكوكة' : 'معاينة النص المشفّر'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="flex w-full items-center gap-3.5 px-5 py-3 text-right text-[14px] font-normal text-[#F15C6D] transition-colors hover:bg-[#182229]"
              >
                <Trash2 className="h-[18px] w-[18px]" />
                <span>حذف</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
