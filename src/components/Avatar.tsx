import React from 'react';
import { Lock } from 'lucide-react';

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl';
  isSelf?: boolean;
  online?: boolean;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-xs',
  sm: 'h-9 w-9 text-sm',
  md: 'h-10 w-10 text-sm',
  lg: 'h-12 w-12 text-base',
  xl: 'h-20 w-20 text-2xl',
  '2xl': 'h-28 w-28 text-4xl',
};

const ICON_SIZES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-3.5 w-3.5',
  sm: 'h-4 w-4',
  md: 'h-4 w-4',
  lg: 'h-5 w-5',
  xl: 'h-8 w-8',
  '2xl': 'h-10 w-10',
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  src,
  size = 'md',
  isSelf = false,
  online = false,
  className = '',
}) => {
  const validSrc = typeof src === 'string' && src.startsWith('data:image/') ? src : null;
  const sizeCls = SIZE_CLASSES[size];
  const initial = (name || 'م').trim().slice(0, 1) || 'م';

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <div
        className={`flex ${sizeCls} items-center justify-center overflow-hidden rounded-full font-semibold select-none ${
          isSelf ? 'bg-[#005C4B] text-[#E9EDEF]' : 'bg-[#6A7175]/45 text-[#E9EDEF]'
        }`}
      >
        {validSrc ? (
          <img
            src={validSrc}
            alt={name}
            draggable={false}
            className="h-full w-full object-cover"
          />
        ) : isSelf ? (
          <Lock className={ICON_SIZES[size]} />
        ) : (
          <span>{initial}</span>
        )}
      </div>
      {online && !isSelf && (
        <span
          aria-label="متصل الآن"
          className="absolute bottom-0 left-0 h-3 w-3 rounded-full border-2 border-[#111B21] bg-[#00A884]"
        />
      )}
    </div>
  );
};
