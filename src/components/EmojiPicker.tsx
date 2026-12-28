import React, { useState } from 'react';
import { X } from 'lucide-react';

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onClose: () => void;
}

const EMOJI_CATEGORIES: Array<{ id: string; label: string; emojis: string[] }> = [
  {
    id: 'smileys',
    label: '😊',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
      '😊', '😇', '🙂', '😉', '😌', '😍', '🥰', '😘',
      '😋', '😜', '🤪', '🤨', '🧐', '🤓', '😎', '🥳',
      '😏', '😒', '😞', '😔', '😟', '😕', '🙁', '😢',
      '😭', '😤', '😠', '😡', '🤯', '😳', '🥺', '😱',
      '😨', '🤗', '🤔', '🤭', '🤫', '🤥', '😶', '😴',
    ],
  },
  {
    id: 'hearts',
    label: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍',
      '🤎', '💔', '❣️', '💕', '💞', '💓', '💗', '💖',
      '💘', '💝', '✨', '🔥', '💯', '⭐', '🌟', '🎉',
      '🎊', '🎈', '🎁', '🏆', '💎', '🌹', '🌸', '🌺',
    ],
  },
  {
    id: 'hands',
    label: '👍',
    emojis: [
      '👍', '👎', '👌', '✌️', '🤞', '🤟', '🤘', '🤙',
      '👋', '🤚', '✋', '🖐️', '👏', '🙌', '👐', '🤲',
      '🤝', '🙏', '💪', '👀', '🫶', '🫡', '✍️', '☝️',
    ],
  },
  {
    id: 'objects',
    label: '☕',
    emojis: [
      '☕', '🍵', '🍕', '🍔', '🍟', '🍰', '🍫', '🍉',
      '📱', '💻', '🎧', '📷', '🎥', '🎵', '⚽', '🚗',
      '✈️', '🏠', '⏰', '💡', '📌', '✅', '❌', '🔒',
      '🌙', '☀️', '🌧️', '⚡', '🕊️', '🦅', '🐱', '🦁',
    ],
  },
];

export const EmojiPicker: React.FC<EmojiPickerProps> = ({ onSelect, onClose }) => {
  const [activeCat, setActiveCat] = useState<string>('smileys');
  const current = EMOJI_CATEGORIES.find((c) => c.id === activeCat) ?? EMOJI_CATEGORIES[0];

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-[64px] right-2 z-40 w-[308px] max-w-[calc(100vw-20px)] overflow-hidden rounded-2xl border border-[#2F3E46] bg-[#233138] shadow-2xl shadow-black/75 sm:right-4 animate-view-in"
    >
      <div className="flex items-center justify-between border-b border-[#2F3E46] px-2 py-1.5">
        <div className="flex items-center gap-1">
          {EMOJI_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCat(cat.id)}
              className={`flex h-8 w-10 items-center justify-center rounded-lg text-lg transition-colors ${
                activeCat === cat.id
                  ? 'bg-[#0A332C] ring-1 ring-[#00A884]/50'
                  : 'hover:bg-white/[0.06]'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="إغلاق الرموز التعبيرية"
          className="flex h-7 w-7 items-center justify-center rounded-full text-[#8696A0] hover:bg-white/[0.08] hover:text-[#E9EDEF]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid max-h-[210px] grid-cols-8 gap-0.5 overflow-y-auto p-2">
        {current.emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => onSelect(emoji)}
            className="flex h-9 w-full items-center justify-center rounded-lg text-[21px] transition-transform hover:scale-115 hover:bg-white/[0.08] active:scale-95"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
};
