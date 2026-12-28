import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCheck, Pause, Play } from 'lucide-react';
import { buildFallbackWaveform, formatMediaDuration } from '../utils/media';

interface VoiceNotePlayerProps {
  id: string;
  src: string;
  durationSec?: number;
  waveform?: number[];
  isMine: boolean;
  listened?: boolean;
  onPlayedOnce?: () => void;
}

const SPEED_OPTIONS = [1, 1.5, 2] as const;

export const VoiceNotePlayer: React.FC<VoiceNotePlayerProps> = ({
  id,
  src,
  durationSec = 0,
  waveform,
  isMine,
  listened = false,
  onPlayedOnce,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playedFiredRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [totalSec, setTotalSec] = useState(durationSec);
  const [speedIdx, setSpeedIdx] = useState(0);

  const bars = useMemo(
    () => (waveform && waveform.length >= 8 ? waveform.slice(0, 32) : buildFallbackWaveform(id, 24)),
    [id, waveform],
  );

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
        if (!playedFiredRef.current && onPlayedOnce) {
          playedFiredRef.current = true;
          onPlayedOnce();
        }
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
  const progressRatio = Math.min(1, currentSec / effectiveTotal);

  return (
    <div className="flex min-w-[225px] max-w-[285px] items-center gap-2.5 py-0.5 sm:min-w-[255px]">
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
            ? 'bg-[var(--wa-accent)] text-white hover:bg-[var(--wa-accent-hover)]'
            : 'bg-[var(--wa-accent)] text-white hover:bg-[var(--wa-accent-hover)]'
        }`}
      >
        {playing ? (
          <Pause className="h-4 w-4 fill-current" />
        ) : (
          <Play className="h-4 w-4 fill-current translate-x-[1px]" />
        )}
      </button>

      <div className="min-w-0 flex-1">
        <div className="relative flex h-7 items-center gap-[2.5px]" dir="ltr">
          {bars.map((amp, i) => {
            const barPos = (i + 0.5) / bars.length;
            const active = barPos <= progressRatio;
            return (
              <span
                key={i}
                style={{ height: `${Math.max(18, Math.round(amp * 100))}%` }}
                className={`flex-1 rounded-full transition-colors duration-100 ${
                  active
                    ? 'bg-[var(--wa-tick-read)]'
                    : listened
                      ? 'bg-[var(--wa-tick-read)]/45'
                      : 'bg-[var(--wa-text-sec)]/40'
                }`}
              />
            );
          })}
          <input
            type="range"
            min={0}
            max={effectiveTotal}
            step={0.05}
            value={currentSec}
            onChange={handleSeek}
            aria-label="تقديم أو إرجاع التسجيل الصوتي"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[11px] text-[var(--wa-text-sec)]">
          <div className="flex items-center gap-1">
            <span className="font-mono tabular-nums">
              {formatMediaDuration(playing || currentSec > 0 ? currentSec : totalSec)}
            </span>
            {listened && (
              <span className="inline-flex items-center text-[var(--wa-tick-read)]" title="تم الاستماع">
                <CheckCheck className="h-3 w-3" />
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={cycleSpeed}
            className="rounded-full bg-black/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wa-text)] hover:bg-black/25"
          >
            {SPEED_OPTIONS[speedIdx]}×
          </button>
        </div>
      </div>
    </div>
  );
};
