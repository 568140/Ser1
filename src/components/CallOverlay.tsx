import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import type { CallType } from '../types/appTypes';
import { formatMediaDuration } from '../utils/media';
import { Avatar } from './Avatar';

export type ActiveCallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'ended';

interface CallOverlayProps {
  phase: ActiveCallPhase;
  callType: CallType;
  peerName: string;
  peerAvatar?: string;
  peerPhoneDisplay: string | null;
  safetyNumber?: string;
  durationSec: number;
  muted: boolean;
  cameraOff: boolean;
  error: string | null;
  statusNote: string | null;
  canRetryIce?: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  canSwitchCamera: boolean;
  onAccept: () => void;
  onReject: () => void;
  onHangup: () => void;
  onRetryIce?: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onSwitchCamera: () => void;
}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  phase,
  callType,
  peerName,
  peerAvatar,
  peerPhoneDisplay,
  safetyNumber,
  durationSec,
  muted,
  cameraOff,
  error,
  statusNote,
  canRetryIce,
  localStream,
  remoteStream,
  canSwitchCamera,
  onAccept,
  onReject,
  onHangup,
  onRetryIce,
  onToggleMute,
  onToggleCamera,
  onSwitchCamera,
}) => {
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);

  // Explicitly start playback so mobile Safari/Chrome never stay silent on accepted calls
  useEffect(() => {
    const audioEl = remoteAudioRef.current;
    if (audioEl && remoteStream) {
      audioEl.srcObject = remoteStream;
      void audioEl
        .play()
        .then(() => setAudioBlocked(false))
        .catch(() => setAudioBlocked(true));
    }
    const videoEl = remoteVideoRef.current;
    if (videoEl && remoteStream && callType === 'video') {
      videoEl.srcObject = remoteStream;
      void videoEl.play().catch(() => {});
    }
  }, [remoteStream, callType, phase]);

  useEffect(() => {
    const localEl = localVideoRef.current;
    if (localEl && localStream && callType === 'video') {
      localEl.srcObject = localStream;
      void localEl.play().catch(() => {});
    }
  }, [localStream, callType, phase]);

  useEffect(() => {
    if (phase === 'idle') setAudioBlocked(false);
  }, [phase]);

  if (phase === 'idle') return null;

  const isVideo = callType === 'video';
  const showRemoteVideo = isVideo && remoteStream && (phase === 'connected' || phase === 'connecting');

  const phaseLabel =
    statusNote ||
    (phase === 'incoming'
      ? isVideo
        ? 'مكالمة فيديو واردة مشفّرة...'
        : 'مكالمة صوتية واردة مشفّرة...'
      : phase === 'outgoing'
        ? 'جارٍ الرنين...'
        : phase === 'connecting'
          ? 'جارٍ إنشاء الاتصال المباشر...'
          : phase === 'connected'
            ? formatMediaDuration(durationSec)
            : 'انتهت المكالمة');

  const handleUnlockAudio = () => {
    const audioEl = remoteAudioRef.current;
    if (audioEl) {
      void audioEl
        .play()
        .then(() => setAudioBlocked(false))
        .catch(() => {});
    }
    const videoEl = remoteVideoRef.current;
    if (videoEl) {
      void videoEl.play().catch(() => {});
    }
  };

  return (
    <div className="wa-chat-wallpaper fixed inset-0 z-[70] flex flex-col bg-[#0B141A] text-[#E9EDEF] animate-view-in">
      {/* Always-mounted audio output ensures remote voice plays cleanly */}
      <audio ref={remoteAudioRef} autoPlay playsInline />

      {/* Remote video background when connected */}
      {showRemoteVideo && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}

      <div
        className={`relative z-10 flex flex-1 flex-col justify-between p-6 ${
          showRemoteVideo
            ? 'bg-gradient-to-b from-black/65 via-transparent to-black/80'
            : 'bg-[#0B141A]/75'
        }`}
      >
        {/* Top E2EE indicator + optional safety number */}
        <div className="flex flex-col items-center gap-1">
          <div className="flex items-center justify-center gap-1.5 rounded-full bg-[#182229]/90 px-3.5 py-1.5 text-xs text-[#E9EDEF]/90 shadow-sm">
            <ShieldCheck className="h-3.5 w-3.5 text-[#00A884]" />
            <span>مكالمة مشفّرة من طرف إلى طرف</span>
          </div>
          {safetyNumber && (
            <div dir="ltr" className="mt-1 font-mono text-[10.5px] tracking-[0.14em] text-[#8696A0] tabular-nums">
              {safetyNumber}
            </div>
          )}
        </div>

        {/* Center identity card (hidden over live video once connected) */}
        {!showRemoteVideo && (
          <div className="flex flex-col items-center text-center">
            <div className="relative">
              {(phase === 'incoming' || phase === 'outgoing' || phase === 'connecting') && (
                <span
                  aria-hidden="true"
                  className="absolute -inset-3 rounded-full border border-[#00A884]/45 animate-ping"
                />
              )}
              <Avatar
                name={peerName}
                src={peerAvatar}
                size="2xl"
                className="relative ring-2 ring-[#00A884]/35 rounded-full shadow-xl"
              />
            </div>

            <h2 className="mt-6 text-2xl font-medium text-[#E9EDEF]">{peerName}</h2>
            {peerPhoneDisplay && (
              <div dir="ltr" className="mt-1 font-mono text-xs text-[#8696A0] tabular-nums">
                {peerPhoneDisplay}
              </div>
            )}
            <div className="mt-3 font-mono text-sm text-[#00A884] tabular-nums">{phaseLabel}</div>

            {error && (
              <div className="mt-4 max-w-sm rounded-xl border border-[#F15C6D]/40 bg-[#182229] px-4 py-2.5 text-xs leading-relaxed text-[#F15C6D]">
                {error}
              </div>
            )}

            {canRetryIce && onRetryIce && (
              <button
                type="button"
                onClick={onRetryIce}
                className="mt-3 flex h-9 items-center gap-1.5 rounded-full bg-[#202C33] px-4 text-xs font-medium text-[#00A884] hover:bg-[#2A3942]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            )}
          </div>
        )}

        {/* Compact top overlay text while remote video is visible */}
        {showRemoteVideo && (
          <div className="flex flex-col items-center text-center">
            <h2 className="text-lg font-semibold text-white drop-shadow">{peerName}</h2>
            <div className="mt-0.5 font-mono text-xs text-[#06CF9C] tabular-nums drop-shadow">
              {phaseLabel}
            </div>
            {error && (
              <div className="mt-3 max-w-sm rounded-xl border border-[#F15C6D]/40 bg-black/75 px-3.5 py-2 text-xs text-[#F15C6D]">
                {error}
              </div>
            )}
            {canRetryIce && onRetryIce && (
              <button
                type="button"
                onClick={onRetryIce}
                className="mt-2 flex h-9 items-center gap-1.5 rounded-full bg-[#202C33]/90 px-4 text-xs font-medium text-[#00A884] hover:bg-[#2A3942]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>إعادة المحاولة</span>
              </button>
            )}
          </div>
        )}

        {/* Audio autoplay unlock banner for strict mobile browsers */}
        {audioBlocked && phase === 'connected' && (
          <div className="mx-auto my-2 flex justify-center">
            <button
              type="button"
              onClick={handleUnlockAudio}
              className="flex h-10 items-center gap-2 rounded-full bg-[#00A884] px-5 text-xs font-semibold text-[#111B21] shadow-lg hover:bg-[#06CF9C]"
            >
              <Volume2 className="h-4 w-4" />
              <span>اضغط لتشغيل الصوت</span>
            </button>
          </div>
        )}

        {/* Local video PiP */}
        {isVideo && localStream && phase !== 'incoming' && phase !== 'ended' && (
          <div className="fixed left-4 top-20 z-20 h-36 w-24 overflow-hidden rounded-2xl border border-[#2F3E46] bg-[#111B21] shadow-xl sm:left-6 sm:h-44 sm:w-32">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className={`h-full w-full object-cover ${cameraOff ? 'opacity-0' : 'opacity-100'}`}
            />
            {cameraOff && (
              <div className="absolute inset-0 flex items-center justify-center text-[#8696A0]">
                <VideoOff className="h-5 w-5" />
              </div>
            )}
          </div>
        )}

        {/* Controls footer — WhatsApp floating dark bar */}
        <div className="mx-auto flex w-fit items-center justify-center gap-3.5 rounded-full bg-[#202C33]/90 px-5 py-3 shadow-2xl backdrop-blur-sm mb-2">
          {phase === 'incoming' ? (
            <>
              <button
                type="button"
                onClick={onAccept}
                aria-label="قبول المكالمة"
                className="flex h-15 w-15 items-center justify-center rounded-full bg-[#00A884] text-[#111B21] shadow-lg transition-transform hover:scale-105 hover:bg-[#06CF9C]"
              >
                {isVideo ? <Video className="h-6 w-6" /> : <Phone className="h-6 w-6" />}
              </button>
              <button
                type="button"
                onClick={onReject}
                aria-label="رفض المكالمة"
                className="flex h-15 w-15 items-center justify-center rounded-full bg-[#EA4335] text-white shadow-lg transition-transform hover:scale-105 hover:bg-[#F25C50]"
              >
                <PhoneOff className="h-6 w-6" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={muted ? 'تشغيل الميكروفون' : 'كتم الميكروفون'}
                title={muted ? 'تشغيل الميكروفون' : 'كتم الميكروفون'}
                className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                  muted
                    ? 'bg-white text-[#111B21]'
                    : 'bg-[#2A3942] text-[#E9EDEF] hover:bg-[#364751]'
                }`}
              >
                {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>

              {isVideo && (
                <button
                  type="button"
                  onClick={onToggleCamera}
                  aria-label={cameraOff ? 'تشغيل الكاميرا' : 'إيقاف الكاميرا'}
                  title={cameraOff ? 'تشغيل الكاميرا' : 'إيقاف الكاميرا'}
                  className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                    cameraOff
                      ? 'bg-white text-[#111B21]'
                      : 'bg-[#2A3942] text-[#E9EDEF] hover:bg-[#364751]'
                  }`}
                >
                  {cameraOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                </button>
              )}

              {isVideo && canSwitchCamera && (
                <button
                  type="button"
                  onClick={onSwitchCamera}
                  aria-label="تبديل الكاميرا"
                  title="تبديل الكاميرا"
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-[#2A3942] text-[#E9EDEF] transition-colors hover:bg-[#364751]"
                >
                  <RefreshCw className="h-5 w-5" />
                </button>
              )}

              <button
                type="button"
                onClick={onHangup}
                aria-label="إنهاء المكالمة"
                title="إنهاء المكالمة"
                className="flex h-13 w-13 items-center justify-center rounded-full bg-[#EA4335] text-white shadow-lg transition-transform hover:scale-105 hover:bg-[#F25C50]"
              >
                <PhoneOff className="h-6 w-6" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
