import React from 'react';
import {
  Download,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Loader2,
  Presentation,
} from 'lucide-react';
import { formatFileSize, getFileExtension } from '../utils/media';

interface FileMessageCardProps {
  fileName: string;
  mime: string;
  sizeBytes?: number;
  isMine: boolean;
  downloading?: boolean;
  downloadPct?: number;
  onDownload: () => void;
}

function getFileBadgeMeta(ext: string): {
  bg: string;
  text: string;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  const lower = ext.toLowerCase();
  if (lower === 'pdf') {
    return { bg: 'bg-[#E53935]/20', text: 'text-[#FF6B6B]', label: 'PDF', Icon: FileText };
  }
  if (['doc', 'docx', 'rtf', 'odt'].includes(lower)) {
    return { bg: 'bg-[#1E88E5]/20', text: 'text-[#64B5F6]', label: lower.toUpperCase(), Icon: FileText };
  }
  if (['xls', 'xlsx', 'csv', 'ods'].includes(lower)) {
    return { bg: 'bg-[#00A884]/20', text: 'text-[#25D366]', label: lower.toUpperCase(), Icon: FileSpreadsheet };
  }
  if (['ppt', 'pptx', 'odp'].includes(lower)) {
    return { bg: 'bg-[#FB8C00]/20', text: 'text-[#FFB74D]', label: lower.toUpperCase(), Icon: Presentation };
  }
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(lower)) {
    return { bg: 'bg-[#8E24AA]/20', text: 'text-[#CE93D8]', label: lower.toUpperCase(), Icon: FileArchive };
  }
  if (['json', 'xml', 'html', 'js', 'ts', 'css', 'md', 'txt'].includes(lower)) {
    return { bg: 'bg-[#546E7A]/30', text: 'text-[#B0BEC5]', label: lower.toUpperCase(), Icon: FileCode };
  }
  return {
    bg: 'bg-[#7F66FF]/20',
    text: 'text-[#B3A4FF]',
    label: (lower || 'FILE').slice(0, 4).toUpperCase(),
    Icon: FileText,
  };
}

export const FileMessageCard: React.FC<FileMessageCardProps> = ({
  fileName,
  mime,
  sizeBytes,
  isMine,
  downloading = false,
  downloadPct,
  onDownload,
}) => {
  const ext = getFileExtension(fileName, mime);
  const { bg, text, label, Icon } = getFileBadgeMeta(ext);

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        if (!downloading) onDownload();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !downloading) {
          e.preventDefault();
          e.stopPropagation();
          onDownload();
        }
      }}
      className={`group/file flex min-w-[230px] max-w-[300px] cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors ${
        isMine
          ? 'bg-[#025144] hover:bg-[#024A3E]'
          : 'bg-[#182229] hover:bg-[#1D2A32]'
      }`}
    >
      {/* File type badge */}
      <div
        className={`relative flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-lg ${bg} ${text}`}
      >
        <Icon className="h-5 w-5" />
        <span className="mt-0.5 text-[7.5px] font-bold leading-none tracking-wide">
          {label}
        </span>
      </div>

      {/* File info */}
      <div className="min-w-0 flex-1 text-right">
        <p dir="auto" className="truncate text-[13.5px] font-medium text-[#E9EDEF]">
          {fileName}
        </p>
        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#AEBFC9]">
          <span className="font-mono uppercase tabular-nums">{label}</span>
          {typeof sizeBytes === 'number' && sizeBytes > 0 && (
            <>
              <span aria-hidden="true">•</span>
              <span className="tabular-nums">{formatFileSize(sizeBytes)}</span>
            </>
          )}
        </div>
      </div>

      {/* Download button */}
      <button
        type="button"
        disabled={downloading}
        onClick={(e) => {
          e.stopPropagation();
          onDownload();
        }}
        title="تحميل المستند"
        aria-label={`تحميل ${fileName}`}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors ${
          isMine
            ? 'border-white/20 bg-white/10 text-[#E9EDEF] group-hover/file:bg-white/20'
            : 'border-[#2F3E46] bg-[#202C33] text-[#00A884] group-hover/file:bg-[#2A3942]'
        } disabled:opacity-70`}
      >
        {downloading ? (
          typeof downloadPct === 'number' ? (
            <span className="font-mono text-[10px] font-bold tabular-nums">{downloadPct}%</span>
          ) : (
            <Loader2 className="h-4 w-4 animate-spin" />
          )
        ) : (
          <Download className="h-4 w-4" />
        )}
      </button>
    </div>
  );
};
