import React, { useState } from 'react';
import {
  CheckSquare,
  Copy,
  Eye,
  EyeOff,
  Forward,
  Info,
  Pencil,
  Pin,
  PinOff,
  Reply,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { APP_LIMITS, type PlainMessage } from '../types/appTypes';

export const QUICK_REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏'] as const;

interface MessageActionMenuProps {
  message: PlainMessage;
  myPhoneHash: string;
  isPinned: boolean;
  isStarred: boolean;
  showingCipher: boolean;
  showCipherOption: boolean;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onEdit: () => void;
  onForward: () => void;
  onCopy: () => void;
  onTogglePin: () => void;
  onToggleStar: () => void;
  onSelectMode: () => void;
  onShowInfo: () => void;
  onToggleCipher: () => void;
  onDeleteForMe: () => void;
  onDeleteForEveryone: () => void;
}

export const MessageActionMenu: React.FC<MessageActionMenuProps> = ({
  message,
  myPhoneHash,
  isPinned,
  isStarred,
  showingCipher,
  showCipherOption,
  onClose,
  onReact,
  onReply,
  onEdit,
  onForward,
  onCopy,
  onTogglePin,
  onToggleStar,
  onSelectMode,
  onShowInfo,
  onToggleCipher,
  onDeleteForMe,
  onDeleteForEveryone,
}) => {
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const isMine = message.senderHash === myPhoneHash;
  const ageMs = Date.now() - message.createdAtMs;
  const canEdit =
    isMine &&
    !message.pending &&
    !message.failedToDecrypt &&
    !message.deletedForEveryone &&
    message.msgType === 'text' &&
    ageMs <= APP_LIMITS.editWindowMs;

  const canDeleteForEveryone =
    isMine &&
    !message.pending &&
    !message.deletedForEveryone &&
    ageMs <= APP_LIMITS.deleteForEveryoneWindowMs;

  const myCurrentEmoji = message.reactions?.[myPhoneHash] ?? null;
  const copyableText =
    !message.failedToDecrypt &&
    !message.deletedForEveryone &&
    (message.msgType === 'text' ? message.text : message.caption || '').trim();

  const canInteract = !message.pending && !message.failedToDecrypt && !message.deletedForEveryone;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[55] flex items-end justify-center bg-black/55 p-3 backdrop-blur-[2px] sm:items-center sm:p-4 animate-view-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex w-full max-w-[340px] flex-col gap-2.5"
      >
        {/* Quick Emoji Reaction Bar */}
        {canInteract && (
          <div className="flex items-center justify-between gap-1 rounded-full border border-[var(--wa-border)] bg-[var(--wa-elevated)] px-2.5 py-1.5 shadow-2xl">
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
                    selected ? 'bg-[var(--wa-accent-soft)] ring-1 ring-[var(--wa-accent)]/60' : 'hover:bg-[var(--wa-hover)]'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        )}

        {/* Action Sheet Card */}
        <div className="overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-panel)] shadow-2xl">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--wa-border)] px-4 py-2.5">
            <p className="truncate text-xs text-[var(--wa-text-sec)]">
              {message.deletedForEveryone
                ? 'تم حذف هذه الرسالة'
                : message.failedToDecrypt
                  ? 'رسالة غير قابلة لفك التشفير'
                  : message.msgType === 'image'
                    ? message.caption || 'صورة'
                    : message.msgType === 'album'
                      ? message.caption || `ألبوم (${message.album?.length ?? 0} صور)`
                      : message.msgType === 'video'
                        ? message.caption || 'فيديو'
                        : message.msgType === 'file'
                          ? message.media?.fileName || 'مستند'
                          : message.msgType === 'audio'
                            ? 'رسالة صوتية'
                            : message.msgType === 'contact'
                              ? `جهة اتصال: ${message.contactCard?.displayName ?? ''}`
                              : message.msgType === 'location'
                                ? 'موقع جغرافي'
                                : message.text}
            </p>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {confirmingDelete ? (
            <div className="space-y-2.5 p-4">
              <p className="text-xs leading-relaxed text-[var(--wa-text-sec)]">
                {canDeleteForEveryone
                  ? 'اختر طريقة الحذف (الحذف لدى الجميع متاح خلال ساعة من الإرسال):'
                  : 'سيتم إخفاء هذه الرسالة من حسابك فقط دون التأثير على الطرف الآخر.'}
              </p>
              <div className="flex flex-col gap-2">
                {canDeleteForEveryone && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteForEveryone();
                      onClose();
                    }}
                    className="h-10 w-full rounded-xl bg-[var(--wa-danger)] text-xs font-semibold text-white hover:opacity-90"
                  >
                    حذف لدى الجميع
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDeleteForMe();
                    onClose();
                  }}
                  className="h-10 w-full rounded-xl bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                >
                  حذف لديّ فقط
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="h-9 w-full rounded-xl bg-[var(--wa-hover)] text-xs font-medium text-[var(--wa-text)]"
                >
                  إلغاء
                </button>
              </div>
            </div>
          ) : (
            <div className="max-h-[60dvh] divide-y divide-[var(--wa-border)] overflow-y-auto">
              {canInteract && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onReply();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <Reply className="h-[18px] w-[18px] text-[var(--wa-accent-text)]" />
                    <span>رد</span>
                  </button>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => {
                        onEdit();
                        onClose();
                      }}
                      className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                    >
                      <Pencil className="h-[18px] w-[18px] text-[#53bdeb]" />
                      <span>تعديل الرسالة</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onForward();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <Forward className="h-[18px] w-[18px] text-[var(--wa-text-sec)]" />
                    <span>إعادة توجيه</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onToggleStar();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    <Star
                      className={`h-[18px] w-[18px] ${
                        isStarred ? 'fill-[#f6b73c] text-[#f6b73c]' : 'text-[var(--wa-text-sec)]'
                      }`}
                    />
                    <span>{isStarred ? 'إزالة النجمة' : 'تمييز بنجمة'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onTogglePin();
                      onClose();
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                  >
                    {isPinned ? (
                      <PinOff className="h-[18px] w-[18px] text-[var(--wa-text-sec)]" />
                    ) : (
                      <Pin className="h-[18px] w-[18px] text-[var(--wa-accent-text)]" />
                    )}
                    <span>{isPinned ? 'إلغاء التثبيت' : 'تثبيت الرسالة'}</span>
                  </button>
                </>
              )}

              {copyableText && (
                <button
                  type="button"
                  onClick={() => {
                    onCopy();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                >
                  <Copy className="h-[18px] w-[18px] text-[var(--wa-text-sec)]" />
                  <span>نسخ النص</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onSelectMode();
                  onClose();
                }}
                className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
              >
                <CheckSquare className="h-[18px] w-[18px] text-[var(--wa-text-sec)]" />
                <span>تحديد الرسائل</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onShowInfo();
                  onClose();
                }}
                className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
              >
                <Info className="h-[18px] w-[18px] text-[var(--wa-text-sec)]" />
                <span>معلومات الرسالة</span>
              </button>

              {showCipherOption && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleCipher();
                    onClose();
                  }}
                  className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                >
                  {showingCipher ? (
                    <EyeOff className="h-[18px] w-[18px] text-[var(--wa-text-sec)]" />
                  ) : (
                    <Eye className="h-[18px] w-[18px] text-[var(--wa-accent-text)]" />
                  )}
                  <span>{showingCipher ? 'عرض الرسالة المفكوكة' : 'معاينة النص المشفّر'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                className="flex w-full items-center gap-3 px-4 py-3 text-right text-[13.5px] font-medium text-[var(--wa-danger)] hover:bg-[var(--wa-danger-soft)]"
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
