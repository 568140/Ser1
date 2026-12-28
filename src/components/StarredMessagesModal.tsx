import React from 'react';
import { FileText, Film, Image as ImageIcon, Mic, Star, Trash2, X } from 'lucide-react';
import type { StarredMessageRecord } from '../types/appTypes';

interface StarredMessagesModalProps {
  items: StarredMessageRecord[];
  onClose: () => void;
  onJump: (record: StarredMessageRecord) => void;
  onUnstar: (convId: string, msgId: string) => void;
}

function formatDate(ms: number): string {
  if (!ms) return '';
  try {
    return new Intl.DateTimeFormat('ar', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '';
  }
}

export const StarredMessagesModal: React.FC<StarredMessagesModalProps> = ({
  items,
  onClose,
  onJump,
  onUnstar,
}) => {
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[58] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4 animate-view-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-[#111B21] sm:h-[560px] sm:max-w-[440px] sm:rounded-xl sm:border sm:border-[#222E35] sm:shadow-2xl"
      >
        <header className="flex h-[56px] shrink-0 items-center justify-between bg-[#202C33] px-4">
          <div className="flex items-center gap-2.5">
            <Star className="h-[18px] w-[18px] fill-[#FFD279] text-[#FFD279]" />
            <h2 className="text-[15px] font-medium text-[#E9EDEF]">الرسائل المميزة بنجمة</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto p-3">
          {items.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
              <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#202C33] text-[#FFD279]/80">
                <Star className="h-7 w-7" />
              </div>
              <p className="mt-4 text-sm font-medium text-[#E9EDEF]">لا توجد رسائل مميزة بعد</p>
              <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[#8696A0]">
                اضغط على أي رسالة واختر «إضافة نجمة» لتسهيل الرجوع إليها هنا لاحقاً.
              </p>
            </div>
          ) : (
            <ul className="space-y-2">
              {items.map((item) => (
                <li
                  key={`${item.convId}:${item.msgId}`}
                  className="overflow-hidden rounded-xl border border-[#222E35] bg-[#202C33]"
                >
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => onJump(item)}
                      className="min-w-0 flex-1 text-right"
                    >
                      <div className="flex items-center gap-1.5 text-[11.5px] text-[#00A884]">
                        <span className="truncate font-medium">{item.peerName}</span>
                        <span aria-hidden="true" className="text-[#8696A0]">•</span>
                        <span className="shrink-0 text-[#8696A0]">{item.senderName}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[13.5px] text-[#E9EDEF]">
                        {item.msgType === 'image' && <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#8696A0]" />}
                        {item.msgType === 'video' && <Film className="h-3.5 w-3.5 shrink-0 text-[#8696A0]" />}
                        {item.msgType === 'audio' && <Mic className="h-3.5 w-3.5 shrink-0 text-[#8696A0]" />}
                        {item.msgType === 'file' && <FileText className="h-3.5 w-3.5 shrink-0 text-[#B3A4FF]" />}
                        <span className="truncate">{item.preview}</span>
                      </div>
                      <div className="mt-1 text-[10.5px] text-[#8696A0]">
                        {formatDate(item.createdAtMs)}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUnstar(item.convId, item.msgId)}
                      title="إزالة النجمة"
                      aria-label="إزالة النجمة"
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#F15C6D]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
