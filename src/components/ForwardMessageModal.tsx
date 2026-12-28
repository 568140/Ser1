import React, { useMemo, useState } from 'react';
import { Check, Forward, Search, Send, X } from 'lucide-react';
import { Avatar } from './Avatar';
import type { PlainMessage } from '../types/appTypes';

export interface ForwardTarget {
  key: string; // convId or peer phoneHash
  convId?: string;
  peerPhoneHash: string;
  displayName: string;
  avatarDataUrl?: string;
  phoneDisplay: string | null;
  publicKeySpki: string;
  keyFingerprint: string;
  isSelf: boolean;
}

interface ForwardMessageModalProps {
  message: PlainMessage;
  targets: ForwardTarget[];
  hidePhoneInList: boolean;
  sending: boolean;
  onClose: () => void;
  onConfirmForward: (selected: ForwardTarget[]) => Promise<void>;
}

export const ForwardMessageModal: React.FC<ForwardMessageModalProps> = ({
  message,
  targets,
  hidePhoneInList,
  sending,
  onClose,
  onConfirmForward,
}) => {
  const [query, setQuery] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return targets;
    const compactQ = q.replace(/\s+/g, '');
    return targets.filter(
      (t) =>
        t.displayName.toLowerCase().includes(q) ||
        (t.phoneDisplay && t.phoneDisplay.replace(/\s+/g, '').includes(compactQ)),
    );
  }, [query, targets]);

  const toggleTarget = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedTargets = useMemo(
    () => targets.filter((t) => selectedKeys.has(t.key)),
    [selectedKeys, targets],
  );

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4 animate-view-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-[#111B21] sm:h-[540px] sm:max-w-[430px] sm:rounded-xl sm:border sm:border-[#222E35] sm:shadow-2xl sm:shadow-black/70"
      >
        {/* Header */}
        <div className="flex items-center justify-between bg-[#202C33] px-4 py-3.5">
          <div className="flex items-center gap-2.5">
            <Forward className="h-[18px] w-[18px] text-[#00A884]" />
            <h2 className="text-[15px] font-medium text-[#E9EDEF]">تحويل الرسالة إلى...</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.06] hover:text-[#E9EDEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Message preview strip */}
        <div className="border-b border-[#222E35] bg-[#182229] px-4 py-2.5 text-xs text-[#AEBFC9]">
          <span className="block truncate">
            {message.msgType === 'image'
              ? `صورة مشفّرة${message.caption ? `: ${message.caption}` : ''}`
              : message.msgType === 'video'
                ? `فيديو مشفّر${message.caption ? `: ${message.caption}` : ''}`
                : message.msgType === 'file'
                  ? `مستند مشفّر: ${message.media?.fileName || 'ملف'}`
                  : message.msgType === 'audio'
                    ? 'رسالة صوتية مشفّرة'
                    : message.text}
          </span>
        </div>

        {/* Search */}
        <div className="border-b border-[#222E35] bg-[#111B21] px-3 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8696A0]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ابحث عن محادثة أو جهة اتصال..."
              className="h-9 w-full rounded-lg bg-[#202C33] pr-9 pl-3 text-xs text-[#E9EDEF] placeholder:text-[#8696A0] focus:outline-none focus:ring-1 focus:ring-[#00A884]"
            />
          </div>
        </div>

        {/* Targets list */}
        <div className="flex-1 overflow-y-auto px-2 py-1">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[#8696A0]">
              لا توجد جهات مطابقة للبحث.
            </div>
          ) : (
            <ul>
              {filtered.map((target) => {
                const checked = selectedKeys.has(target.key);
                return (
                  <li key={target.key}>
                    <button
                      type="button"
                      onClick={() => toggleTarget(target.key)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-right transition-colors ${
                        checked ? 'bg-[#2A3942]' : 'hover:bg-[#202C33]'
                      }`}
                    >
                      <Avatar
                        name={target.displayName}
                        src={target.avatarDataUrl}
                        size="lg"
                        isSelf={target.isSelf}
                        className="h-11 w-11"
                      />
                      <div className="min-w-0 flex-1 border-b border-[#222E35] pb-2.5 pt-0.5">
                        <div className="truncate text-[15px] font-normal text-[#E9EDEF]">
                          {target.displayName}
                        </div>
                        <div
                          dir="ltr"
                          className="mt-0.5 truncate text-right font-mono text-[11.5px] text-[#8696A0] tabular-nums"
                        >
                          {target.isSelf
                            ? 'رسائلي الخاصة'
                            : hidePhoneInList
                              ? 'مُعرّف مخفي'
                              : target.phoneDisplay ?? 'جهة اتصال مشفّرة'}
                        </div>
                      </div>
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors ${
                          checked
                            ? 'border-[#00A884] bg-[#00A884] text-[#111B21]'
                            : 'border-[#8696A0]/60 bg-transparent'
                        }`}
                      >
                        {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer confirm */}
        <div className="flex items-center justify-between gap-3 bg-[#202C33] px-4 py-3">
          <div className="min-w-0 truncate text-xs text-[#AEBFC9]">
            {selectedTargets.length === 0
              ? 'اختر جهة أو أكثر للتحويل'
              : `تم اختيار ${selectedTargets.length}`}
          </div>
          <button
            type="button"
            disabled={selectedTargets.length === 0 || sending}
            onClick={() => void onConfirmForward(selectedTargets)}
            className="flex h-10 shrink-0 items-center gap-2 rounded-full bg-[#00A884] px-5 text-xs font-semibold text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-45 whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5 rotate-180" />
            <span>{sending ? 'جارٍ التحويل...' : 'إرسال'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
