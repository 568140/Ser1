import React, { useEffect, useRef, useState } from 'react';
import { Download, Pause, Play } from 'lucide-react';
import { formatMediaDuration } from '../utils/media';

interface VoiceNotePlayerProps {
  src: string;
  durationSec?: number;
  isMine: boolean;
  onDownload?: () => void;
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  src,
  durationSec = 0,
  isMine,
  onDownload,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [totalSec, setTotalSec] = useState(durationSec);
  const [speedIdx, setSpeedIdx] = useState(0);

  useEffect(() => {
    setTotalSec(durationSec);
  }, [durationSec]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = SPEED_OPTIONS[speedIdx];
  }, [speedIdx]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const audio = audioRef.current;
    const next = Number(e.target.value);
    setCurrentSec(next);
    if (audio && Number.isFinite(next)) {
      audio.currentTime = next;
    }
  };

  const cycleSpeed = () => {
    setSpeedIdx((prev) => (prev + 1) % SPEED_OPTIONS.length);
  };

  const effectiveTotal = Math.max(totalSec, currentSec, 0.1);
  const progressPct = Math.min(100, (currentSec / effectiveTotal) * 100);

  return (
    <div className="flex min-w-[215px] max-w-[270px] items-center gap-2.5 py-0.5 sm:min-w-[240px]">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setTotalSec(d);
        }}
        onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false);
          setCurrentSec(0);
        }}
        onPause={() => setPlaying(false)}
      />

      <button
        type="button"
        onClick={() => void togglePlay()}
        aria-label={playing ? 'إيقاف مؤقت' : 'تشغيل الرسالة الصوتية'}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
          isMine
            ? 'bg-white/15 text-[#E9EDEF] hover:bg-white/25'
            : 'bg-[#00A884] text-[#111B21] hover:bg-[#06CF9C]'
        }`}
      >
        {playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="h-4 w-4 fill-current translate-x-[1px]" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="relative flex h-5 items-center" dir="ltr">
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/20">
            <div
              className={`h-full rounded-full transition-[width] duration-100 ${
                isMine ? 'bg-[#53BDEB]' : 'bg-[#00A884]'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <input
            type="range"
            min={0}
            max={effectiveTotal}
            step={0.1}
            value={currentSec}
            onChange={handleSeek}
            aria-label="تقديم أو إرجاع التسجيل الصوتي"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[11px] text-[#AEBFC9]">
          <span className="font-mono tabular-nums">
            {formatMediaDuration(playing || currentSec > 0 ? currentSec : totalSec)}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={cycleSpeed}
              className="rounded-full bg-black/20 px-1.5 py-0.5 font-mono text-[10px] text-[#E9EDEF] transition-colors hover:bg-black/35"
            >
              {SPEED_OPTIONS[speedIdx]}×
            </button>
            {onDownload && (
              <button
                type="button"
                onClick={onDownload}
                title="تحميل التسجيل الصوتي"
                aria-label="تحميل التسجيل الصوتي"
                className="flex h-5 w-5 items-center justify-center rounded-full bg-black/20 text-[#E9EDEF] transition-colors hover:bg-black/40"
              >
                <Download className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
