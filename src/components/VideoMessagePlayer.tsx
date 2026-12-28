import React from 'react';
import { Play, Video } from 'lucide-react';
import { formatMediaDuration } from '../utils/media';

interface VideoMessagePlayerProps {
  thumbUrl?: string;
  durationSec?: number;
  caption?: string;
  onOpen: () => void;
}

export const VideoMessagePlayer: React.FC<VideoMessagePlayerProps> = ({
  thumbUrl,
  durationSec,
  caption,
  onOpen,
}) => {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className="group/vid relative block w-[240px] max-w-full overflow-hidden rounded-[6px] bg-[#0B141A] sm:w-[290px]"
    >
      {thumbUrl ? (
        <img
          src={thumbUrl}
          alt={caption || 'فيديو مشفّر'}
          className="max-h-72 min-h-[150px] w-full object-cover transition-transform duration-200 group-hover/vid:scale-[1.02]"
        />
      ) : (
        <div className="flex h-40 w-full items-center justify-center bg-gradient-to-br from-[#182229] to-[#0B141A] text-[#8696A0]">
          <Video className="h-10 w-10 opacity-60" />
        </div>
      )}

      {/* Center play button overlay */}
      <div className="absolute inset-0 flex items-center justify-center bg-black/25 transition-colors group-hover/vid:bg-black/35">
        <span className="flex h-13 w-13 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-[2px] ring-1 ring-white/25 transition-transform group-hover/vid:scale-105">
          <Play className="h-6 w-6 fill-current translate-x-[1px]" />
        </span>
      </div>

      {/* Bottom duration badge */}
      <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-[2px]">
        <Video className="h-3 w-3" />
        <span dir="ltr" className="font-mono tabular-nums">
          {durationSec ? formatMediaDuration(durationSec) : 'فيديو'}
        </span>
      </div>
    </button>
  );
};
