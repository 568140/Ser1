import React, { useRef, useState } from 'react';
import { ImagePlus, Smile, Sticker, Trash2, X } from 'lucide-react';
import {
  deleteCustomSticker,
  readCustomStickers,
  readLocalPrefs,
  saveCustomSticker,
  type CustomStickerItem,
} from '../services/localPrefs';
import { saveLocalAsset } from '../services/mediaStore';
import { compressImageForE2ee } from '../utils/media';
import { StickerView } from './StickerView';
import type { StickerPayload } from '../types/appTypes';

export interface SelectedSticker {
  kind: 'emoji_art' | 'image';
  emoji?: string;
  label?: string;
  bg?: string;
  mime?: string;
  data?: string;
}

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onSelectSticker?: (sticker: SelectedSticker) => void;
  onClose: () => void;
  initialTab?: 'emoji' | 'stickers';
}

const CATEGORIES: Array<{ id: string; label: string; icon: string; emojis: string[] }> = [
  {
    id: 'recent',
    label: 'الشائعة',
    icon: '😀',
    emojis: [
      '😀', '😂', '🤣', '😊', '😍', '🥰', '😘', '😎',
      '😭', '😢', '😡', '🤔', '🤗', '🙏', '👍', '👎',
      '❤️', '🔥', '✨', '🎉', '👏', '💯', '✅', '🤝',
      '🌹', '💐', '☀️', '🌙', '⭐', '💪', '👌', '✌️',
    ],
  },
  {
    id: 'faces',
    label: 'وجوه',
    icon: '😄',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
      '🥲', '☺️', '😊', '😇', '🙂', '🙃', '😉', '😌',
      '😍', '🥰', '😘', '😗', '😙', '😚', '😋', '😛',
      '😝', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🥸',
      '🤩', '🥳', '😏', '😒', '😞', '😔', '😟', '😕',
      '🙁', '😣', '😖', '😫', '😩', '🥺', '😢', '😭',
      '😤', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶',
      '😱', '😨', '😰', '😥', '😓', '🤗', '🤔', '🤭',
      '🤫', '🤥', '😶', '😐', '😑', '😬', '🙄', '😴',
    ],
  },
  {
    id: 'hearts',
    label: 'قلوب',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍',
      '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖',
      '💘', '💝', '💟', '♥️', '💋', '🫂', '💐', '🌹',
      '🌷', '🌺', '🌸', '🌼', '🌻', '✨', '💫', '⭐',
    ],
  },
  {
    id: 'gestures',
    label: 'إيماءات',
    icon: '👋',
    emojis: [
      '👋', '🤚', '🖐️', '✋', '🖖', '👌', '🤌', '🤏',
      '✌️', '🤞', '🤟', '🤘', '🤙', '👈', '👉', '👆',
      '👇', '☝️', '👍', '👎', '✊', '👊', '🤛', '🤜',
      '👏', '🙌', '👐', '🤲', '🤝', '🙏', '💪', '🫡',
    ],
  },
  {
    id: 'objects',
    label: 'رموز',
    icon: '🎉',
    emojis: [
      '🎉', '🎊', '🎈', '🎁', '🏆', '🥇', '⚽', '🎮',
      '📱', '💻', '⌚', '📷', '🎥', '🎵', '🎶', '🔔',
      '📌', '📍', '🔒', '🔑', '💡', '🔥', '💧', '☕',
      '🍵', '🍕', '🍔', '🍰', '🚗', '✈️', '🏠', '🕌',
    ],
  },
];

const BUILTIN_STICKERS: Array<{ id: string; emoji: string; label: string; bg: string }> = [
  { id: 's1', emoji: '👋', label: 'أهلاً وسهلاً', bg: 'linear-gradient(145deg, #00a884 0%, #005c4b 100%)' },
  { id: 's2', emoji: '☀️', label: 'صباح الخير', bg: 'linear-gradient(145deg, #f59e0b 0%, #b45309 100%)' },
  { id: 's3', emoji: '🌙', label: 'مساء الخير', bg: 'linear-gradient(145deg, #4f46e5 0%, #312e81 100%)' },
  { id: 's4', emoji: '🙏', label: 'شكراً لك', bg: 'linear-gradient(145deg, #0ea5e9 0%, #0369a1 100%)' },
  { id: 's5', emoji: '🎉', label: 'مبروك!', bg: 'linear-gradient(145deg, #ec4899 0%, #9d174d 100%)' },
  { id: 's6', emoji: '❤️', label: 'حب وتقدير', bg: 'linear-gradient(145deg, #f43f5e 0%, #9f1239 100%)' },
  { id: 's7', emoji: '😂', label: 'ههه', bg: 'linear-gradient(145deg, #eab308 0%, #a16207 100%)' },
  { id: 's8', emoji: '👍', label: 'تمام!', bg: 'linear-gradient(145deg, #10b981 0%, #047857 100%)' },
  { id: 's9', emoji: '🔥', label: 'ممتاز جداً', bg: 'linear-gradient(145deg, #f97316 0%, #c2410c 100%)' },
  { id: 's10', emoji: '☕', label: 'وقت القهوة', bg: 'linear-gradient(145deg, #78350f 0%, #451a03 100%)' },
  { id: 's11', emoji: '🌹', label: 'وردة لك', bg: 'linear-gradient(145deg, #e11d48 0%, #881337 100%)' },
  { id: 's12', emoji: '🤝', label: 'اتفقنا', bg: 'linear-gradient(145deg, #14b8a6 0%, #0f766e 100%)' },
  { id: 's13', emoji: '🤲', label: 'بالتوفيق', bg: 'linear-gradient(145deg, #06b6d4 0%, #155e75 100%)' },
  { id: 's14', emoji: '💪', label: 'كفو عليك', bg: 'linear-gradient(145deg, #8b5cf6 0%, #5b21b6 100%)' },
  { id: 's15', emoji: '😍', label: 'روعة', bg: 'linear-gradient(145deg, #d946ef 0%, #86198f 100%)' },
  { id: 's16', emoji: '😴', label: 'تصبح على خير', bg: 'linear-gradient(145deg, #334155 0%, #0f172a 100%)' },
];

export const EmojiPicker: React.FC<EmojiPickerProps> = ({
  onSelect,
  onSelectSticker,
  onClose,
  initialTab = 'emoji',
}) => {
  const [tab, setTab] = useState<'emoji' | 'stickers'>(
    onSelectSticker ? initialTab : 'emoji',
  );
  const [activeCat, setActiveCat] = useState(CATEGORIES[0].id);
  const [customStickers, setCustomStickers] = useState<CustomStickerItem[]>(() =>
    readCustomStickers(),
  );
  const [uploading, setUploading] = useState(false);
  const [stickerErr, setStickerErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const current = CATEGORIES.find((c) => c.id === activeCat) ?? CATEGORIES[0];

  const handleAddCustomSticker = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setStickerErr(null);
    try {
      const c = await compressImageForE2ee(file, 90000, 280);
      const item: CustomStickerItem = {
        id: `stk_${Date.now()}`,
        mime: c.mime,
        data: c.base64,
        createdAt: Date.now(),
      };
      setCustomStickers(saveCustomSticker(item));
      const activeHash = readLocalPrefs().activePhoneHash;
      if (activeHash) {
        void saveLocalAsset({
          phoneHash: activeHash,
          category: 'stickers',
          mediaId: item.id,
          mime: item.mime,
          dataUrlOrBase64: `data:${item.mime};base64,${item.data}`,
          pinned: true,
        });
      }
    } catch {
      setStickerErr('تعذر إضافة الملصق. جرّب صورة أصغر.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-panel)] shadow-2xl">
      {/* Mode switcher: Emojis | Stickers */}
      <div className="flex items-center justify-between border-b border-[var(--wa-border)] px-2 py-1.5">
        {onSelectSticker ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('emoji')}
              className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                tab === 'emoji'
                  ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                  : 'text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]'
              }`}
            >
              <Smile className="h-4 w-4" />
              <span>رموز</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('stickers')}
              className={`flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                tab === 'stickers'
                  ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                  : 'text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)]'
              }`}
            >
              <Sticker className="h-4 w-4" />
              <span>ملصقات</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-0.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveCat(cat.id)}
                title={cat.label}
                aria-label={cat.label}
                className={`flex h-8 w-8 items-center justify-center rounded-lg text-base transition-colors ${
                  activeCat === cat.id
                    ? 'bg-[var(--wa-accent-soft)] ring-1 ring-[var(--wa-accent)]/50'
                    : 'hover:bg-[var(--wa-hover)]'
                }`}
              >
                {cat.icon}
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--wa-text-sec)] hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {tab === 'emoji' ? (
        <>
          {onSelectSticker && (
            <div className="flex items-center gap-0.5 border-b border-[var(--wa-border)]/70 px-2 py-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCat(cat.id)}
                  title={cat.label}
                  aria-label={cat.label}
                  className={`flex h-7 w-7 items-center justify-center rounded-md text-sm transition-colors ${
                    activeCat === cat.id
                      ? 'bg-[var(--wa-accent-soft)] ring-1 ring-[var(--wa-accent)]/40'
                      : 'hover:bg-[var(--wa-hover)]'
                  }`}
                >
                  {cat.icon}
                </button>
              ))}
              <span className="mr-auto px-1 text-[10.5px] font-medium text-[var(--wa-text-sec)]">
                {current.label}
              </span>
            </div>
          )}
          {!onSelectSticker && (
            <div className="px-2 pt-1.5 text-[10.5px] font-medium text-[var(--wa-text-sec)]">
              {current.label}
            </div>
          )}
          <div className="grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto p-1.5">
            {current.emojis.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onSelect(emoji)}
                className="flex h-9 w-full items-center justify-center rounded-lg text-[21px] transition-transform hover:bg-[var(--wa-hover)] active:scale-90"
              >
                {emoji}
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="max-h-60 overflow-y-auto p-2 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold text-[var(--wa-text-sec)]">
              ملصقاتك المخصصة
            </span>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={(e) => void handleAddCustomSticker(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex h-7 items-center gap-1 rounded-full bg-[var(--wa-accent-soft)] px-2.5 text-[10.5px] font-semibold text-[var(--wa-accent-text)] hover:opacity-90 disabled:opacity-50"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{uploading ? 'جارٍ الإضافة...' : 'إنشاء ملصق'}</span>
            </button>
          </div>

          {stickerErr && (
            <div className="rounded-lg bg-[var(--wa-danger-soft)] px-2.5 py-1.5 text-[11px] text-[var(--wa-danger)]">
              {stickerErr}
            </div>
          )}

          {customStickers.length > 0 && (
            <div className="grid grid-cols-4 gap-1.5">
              {customStickers.map((stk) => {
                const payload: StickerPayload = {
                  v: 1,
                  type: 'sticker',
                  kind: 'image',
                  mime: stk.mime,
                  data: stk.data,
                };
                return (
                  <div key={stk.id} className="group relative flex items-center justify-center rounded-xl p-1 hover:bg-[var(--wa-hover)]">
                    <button
                      type="button"
                      onClick={() =>
                        onSelectSticker?.({
                          kind: 'image',
                          mime: stk.mime,
                          data: stk.data,
                        })
                      }
                      className="transition-transform active:scale-90"
                    >
                      <StickerView sticker={payload} size="sm" />
                    </button>
                    <button
                      type="button"
                      aria-label="حذف الملصق"
                      onClick={() => setCustomStickers(deleteCustomSticker(stk.id))}
                      className="absolute left-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white opacity-0 transition-opacity group-hover:opacity-100"
                    >
                      <Trash2 className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="px-1 text-[11px] font-semibold text-[var(--wa-text-sec)]">
            ملصقات جاهزة
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {BUILTIN_STICKERS.map((s) => {
              const payload: StickerPayload = {
                v: 1,
                type: 'sticker',
                kind: 'emoji_art',
                emoji: s.emoji,
                label: s.label,
                bg: s.bg,
              };
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() =>
                    onSelectSticker?.({
                      kind: 'emoji_art',
                      emoji: s.emoji,
                      label: s.label,
                      bg: s.bg,
                    })
                  }
                  className="flex items-center justify-center rounded-xl p-1 transition-transform hover:bg-[var(--wa-hover)] active:scale-90"
                >
                  <StickerView sticker={payload} size="sm" />
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
