import React, { useMemo, useState } from 'react';
import { Check, Forward, Lock, Search, Send, X } from 'lucide-react';
import type { PlainMessage } from '../types/appTypes';

export interface ForwardTarget {
  key: string;
  convId?: string;
  peerPhoneHash: string;
  displayName: string;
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
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 backdrop-blur-sm sm:items-center sm:p-4 animate-view-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-[var(--wa-sidebar)] sm:h-[540px] sm:max-w-[430px] sm:rounded-2xl sm:border sm:border-[var(--wa-border)] sm:shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <Forward className="h-4 w-4 text-[var(--wa-accent-text)]" />
            <h2 className="text-[15px] font-semibold text-[var(--wa-text)]">إعادة توجيه إلى...</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-[var(--wa-border)] bg-[var(--wa-panel)] px-4 py-2 text-xs text-[var(--wa-text-sec)]">
          <span className="block truncate">
            {message.msgType === 'image'
              ? `صورة${message.caption ? `: ${message.caption}` : ''}`
              : message.msgType === 'album'
                ? `ألبوم (${message.album?.length ?? 0} صور)${message.caption ? `: ${message.caption}` : ''}`
                : message.msgType === 'video'
                  ? `فيديو${message.caption ? `: ${message.caption}` : ''}`
                  : message.msgType === 'file'
                    ? `ملف: ${message.media?.fileName || 'مستند'}`
                    : message.msgType === 'audio'
                      ? 'رسالة صوتية'
                      : message.msgType === 'contact'
                        ? `جهة اتصال: ${message.contactCard?.displayName || ''}`
                        : message.msgType === 'location'
                          ? 'موقع جغرافي'
                          : message.text}
          </span>
        </div>

        <div className="border-b border-[var(--wa-border)] px-3 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--wa-text-sec)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="بحث..."
              className="h-9 w-full rounded-full bg-[var(--wa-input)] pr-9 pl-3 text-xs text-[var(--wa-text)] placeholder:text-[var(--wa-text-sec)] focus:outline-none focus:ring-1 focus:ring-[var(--wa-accent)]/60"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[var(--wa-text-sec)]">
              لا توجد جهات مطابقة للبحث.
            </div>
          ) : (
            <ul className="space-y-0.5">
              {filtered.map((target) => {
                const checked = selectedKeys.has(target.key);
                return (
                  <li key={target.key}>
                    <button
                      type="button"
                      onClick={() => toggleTarget(target.key)}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-right transition-colors ${
                        checked ? 'bg-[var(--wa-active)]' : 'hover:bg-[var(--wa-hover)]'
                      }`}
                    >
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                          target.isSelf
                            ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                            : 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                        }`}
                      >
                        {target.isSelf ? (
                          <Lock className="h-4 w-4" />
                        ) : (
                          target.displayName.slice(0, 1)
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-[var(--wa-text)]">
                          {target.displayName}
                        </div>
                        <div
                          dir="ltr"
                          className="mt-0.5 truncate text-right font-mono text-[11px] text-[var(--wa-text-sec)] tabular-nums"
                        >
                          {target.isSelf
                            ? 'رسائلي الخاصة'
                            : hidePhoneInList
                              ? 'مُعرّف مخفي'
                              : target.phoneDisplay ?? 'جهة اتصال مشفّرة'}
                        </div>
                      </div>
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                          checked
                            ? 'border-[var(--wa-accent)] bg-[var(--wa-accent)] text-white'
                            : 'border-[var(--wa-text-sec)]/40 bg-transparent'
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

        <div className="flex items-center justify-between gap-3 border-t border-[var(--wa-border)] bg-[var(--wa-header)] px-4 py-3">
          <div className="min-w-0 truncate text-xs text-[var(--wa-text-sec)]">
            {selectedTargets.length === 0
              ? 'اختر جهة أو أكثر'
              : `تم اختيار ${selectedTargets.length}`}
          </div>
          <button
            type="button"
            disabled={selectedTargets.length === 0 || sending}
            onClick={() => void onConfirmForward(selectedTargets)}
            className="flex h-10 shrink-0 items-center gap-2 rounded-full bg-[var(--wa-accent)] px-5 text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)] disabled:opacity-45 whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5 rotate-180" />
            <span>{sending ? 'جارٍ الإرسال...' : 'إرسال'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
