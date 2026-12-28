import React from 'react';
import { FileText, Film, ImagePlus, Mic } from 'lucide-react';

interface AttachmentMenuProps {
  onPickImage: () => void;
  onPickVideo: () => void;
  onPickDocument: () => void;
  onStartVoice: () => void;
  onClose: () => void;
}

export const AttachmentMenu: React.FC<AttachmentMenuProps> = ({
  onPickImage,
  onPickVideo,
  onPickDocument,
  onStartVoice,
  onClose,
}) => {
  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-[64px] right-12 z-40 w-[210px] overflow-hidden rounded-2xl border border-[#2F3E46] bg-[#233138] py-1.5 shadow-2xl shadow-black/75 animate-view-in"
    >
      <button
        type="button"
        onClick={() => {
          onClose();
          onPickImage();
        }}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-right text-[14px] text-[#E9EDEF] transition-colors hover:bg-[#182229]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#007BFC]/20 text-[#53BDEB]">
          <ImagePlus className="h-[18px] w-[18px]" />
        </span>
        <span>صورة</span>
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onPickVideo();
        }}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-right text-[14px] text-[#E9EDEF] transition-colors hover:bg-[#182229]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#D3396D]/20 text-[#FF6B9D]">
          <Film className="h-[18px] w-[18px]" />
        </span>
        <span>فيديو</span>
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onPickDocument();
        }}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-right text-[14px] text-[#E9EDEF] transition-colors hover:bg-[#182229]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#7F66FF]/20 text-[#B3A4FF]">
          <FileText className="h-[18px] w-[18px]" />
        </span>
        <span>مستند / ملف</span>
      </button>

      <button
        type="button"
        onClick={() => {
          onClose();
          onStartVoice();
        }}
        className="flex w-full items-center gap-3 px-4 py-2.5 text-right text-[14px] text-[#E9EDEF] transition-colors hover:bg-[#182229]"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00A884]/20 text-[#00A884]">
          <Mic className="h-[18px] w-[18px]" />
        </span>
        <span>رسالة صوتية</span>
      </button>
    </div>
  );
};
