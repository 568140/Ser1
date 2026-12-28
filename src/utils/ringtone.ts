/**
 * Lightweight Web Audio API ringtone & ringback generator (zero external audio assets).
 * Gracefully degrades if browser autoplay rules block audio playback.
 */
class CallTonePlayer {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private enabled = true;
  private lastChimeMs = 0;

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) this.stop();
  }

  private ensureContext(): AudioContext | null {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) this.ctx = new AudioCtx();
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playPulse(freqA: number, freqB: number, durationSec: number, gainLevel: number) {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(gainLevel, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      gain.connect(ctx.destination);

      const oscA = ctx.createOscillator();
      oscA.type = 'sine';
      oscA.frequency.setValueAtTime(freqA, now);
      oscA.connect(gain);

      const oscB = ctx.createOscillator();
      oscB.type = 'sine';
      oscB.frequency.setValueAtTime(freqB, now);
      oscB.connect(gain);

      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + durationSec + 0.02);
      oscB.stop(now + durationSec + 0.02);
    } catch {
      // Ignore autoplay or audio device failures
    }
  }

  playMessageChime() {
    if (!this.enabled) return;
    const nowMs = Date.now();
    if (nowMs - this.lastChimeMs < 1200) return;
    this.lastChimeMs = nowMs;
    this.playPulse(783.99, 783.99, 0.14, 0.022);
    window.setTimeout(() => {
      if (this.enabled) this.playPulse(1046.5, 1046.5, 0.18, 0.018);
    }, 95);
  }

  startIncomingRing() {
    this.stop();
    if (!this.enabled) return;
    const ringOnce = () => {
      this.playPulse(523.25, 659.25, 0.45, 0.06);
      window.setTimeout(() => {
        if (this.timer !== null && this.enabled) this.playPulse(587.33, 739.99, 0.45, 0.05);
      }, 520);
    };
    ringOnce();
    this.timer = window.setInterval(ringOnce, 2200);
  }

  startOutgoingRingback() {
    this.stop();
    if (!this.enabled) return;
    const toneOnce = () => {
      this.playPulse(425, 425, 0.85, 0.035);
    };
    toneOnce();
    this.timer = window.setInterval(toneOnce, 3000);
  }

  stop() {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const callTonePlayer = new CallTonePlayer();
