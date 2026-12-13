/**
 * Web Audio ringtone/ringback synthesizer & haptic vibration controller for ZACAST calls.
 * Stops cleanly as soon as a call connects, rejects, times out, or closes.
 */

export type RingMode = 'incoming' | 'outgoing';

export interface RingController {
  stop: () => void;
}

export function startCallRingAndVibration(
  mode: RingMode,
  options: { soundEnabled?: boolean; vibrationEnabled?: boolean } = {}
): RingController {
  const soundEnabled = options.soundEnabled ?? true;
  const vibrationEnabled = options.vibrationEnabled ?? true;

  let stopped = false;
  let audioCtx: AudioContext | null = null;
  let pulseTimer: number | null = null;

  const playToneBurst = () => {
    if (stopped || !soundEnabled || typeof window === 'undefined') return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') {
        void audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;
      const master = audioCtx.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.connect(audioCtx.destination);

      if (mode === 'incoming') {
        // Warm pleasant dual-tone incoming chime (two quick notes)
        const osc1 = audioCtx.createOscillator();
        const osc2 = audioCtx.createOscillator();
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(523.25, now); // C5
        osc2.frequency.setValueAtTime(659.25, now); // E5
        osc1.frequency.setValueAtTime(659.25, now + 0.24);
        osc2.frequency.setValueAtTime(783.99, now + 0.24); // G5

        master.gain.exponentialRampToValueAtTime(0.14, now + 0.04);
        master.gain.exponentialRampToValueAtTime(0.08, now + 0.45);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);

        osc1.connect(master);
        osc2.connect(master);
        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + 0.74);
        osc2.stop(now + 0.74);
      } else {
        // Gentle outgoing ringback tone
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(440, now);
        master.gain.exponentialRampToValueAtTime(0.06, now + 0.05);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
        osc.connect(master);
        osc.start(now);
        osc.stop(now + 0.92);
      }
    } catch {
      // Browser autoplay restriction before interaction is safe to ignore
    }
  };

  const triggerVibration = () => {
    if (stopped || !vibrationEnabled || typeof navigator === 'undefined') return;
    if (typeof navigator.vibrate === 'function') {
      try {
        if (mode === 'incoming') {
          navigator.vibrate([450, 220, 450]);
        } else {
          navigator.vibrate(140);
        }
      } catch {
        // Ignore unsupported vibration
      }
    }
  };

  playToneBurst();
  triggerVibration();

  pulseTimer = window.setInterval(
    () => {
      if (stopped) return;
      playToneBurst();
      if (mode === 'incoming') triggerVibration();
    },
    mode === 'incoming' ? 2200 : 2800
  );

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (pulseTimer !== null) {
        window.clearInterval(pulseTimer);
        pulseTimer = null;
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // Ignore
        }
      }
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
    },
  };
}
