/**
 * Realistic normal-phone Web Audio ringtone/ringback synthesizer & haptic vibration controller.
 * Includes gesture audio unlock helper so mobile browsers & Android WebView play reliably.
 */

export type RingMode = 'incoming' | 'outgoing';

export interface RingController {
  stop: () => void;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * Unlocks Web Audio on the user's first pointer/key interaction so incoming calls
 * arriving later can ring loudly even without tapping immediately.
 */
export function unlockCallAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function playMessageNotificationSound(enabled = true): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const playChime = (freq: number, offset: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(0.11, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.02);
    };
    playChime(987.77, 0, 0.14); // B5
    playChime(1318.51, 0.09, 0.22); // E6 crisp WhatsApp-style ding
  } catch {
    // Ignore autoplay restriction
  }
}

export function startCallRingAndVibration(
  mode: RingMode,
  options: { soundEnabled?: boolean; vibrationEnabled?: boolean } = {}
): RingController {
  const soundEnabled = options.soundEnabled ?? true;
  const vibrationEnabled = options.vibrationEnabled ?? true;

  let stopped = false;
  let pulseTimer: number | null = null;
  const activeNodes: Array<{ osc: OscillatorNode; gain: GainNode }> = [];

  const cleanupBurstNodes = () => {
    while (activeNodes.length > 0) {
      const item = activeNodes.pop();
      if (!item) continue;
      try {
        item.osc.stop();
        item.osc.disconnect();
        item.gain.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
  };

  const scheduleTone = (
    ctx: AudioContext,
    freq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    type: OscillatorType = 'sine'
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.025);
    gain.gain.setValueAtTime(peakGain, Math.max(startTime + 0.03, startTime + duration - 0.04));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
    activeNodes.push({ osc, gain });
  };

  const playToneBurst = () => {
    if (stopped || !soundEnabled) return;
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;

      if (mode === 'incoming') {
        // Authentic normal phone classic double-pulse harmonic ringtone ("RING-RING ... pause")
        // Pulse 1 (0.00s - 0.42s)
        scheduleTone(ctx, 587.33, now, 0.42, 0.14, 'triangle'); // D5
        scheduleTone(ctx, 739.99, now, 0.42, 0.11, 'sine'); // F#5
        scheduleTone(ctx, 880.0, now + 0.14, 0.28, 0.09, 'sine'); // A5

        // Pulse 2 (0.56s - 1.04s)
        scheduleTone(ctx, 587.33, now + 0.56, 0.48, 0.14, 'triangle');
        scheduleTone(ctx, 739.99, now + 0.56, 0.48, 0.11, 'sine');
        scheduleTone(ctx, 1174.66, now + 0.72, 0.32, 0.08, 'sine'); // D6 sparkle
      } else {
        // Normal phone outgoing ringback tone (ITU / Nigeria double-beep "brrr-brrr ... pause")
        // Pulse 1 (0.00s - 0.40s)
        scheduleTone(ctx, 400, now, 0.4, 0.08, 'sine');
        scheduleTone(ctx, 450, now, 0.4, 0.07, 'sine');

        // Pulse 2 (0.60s - 1.00s)
        scheduleTone(ctx, 400, now + 0.6, 0.4, 0.08, 'sine');
        scheduleTone(ctx, 450, now + 0.6, 0.4, 0.07, 'sine');
      }
    } catch {
      // Autoplay restriction before interaction is safe to ignore
    }
  };

  const triggerVibration = () => {
    if (stopped || !vibrationEnabled || typeof navigator === 'undefined') return;
    if (typeof navigator.vibrate === 'function') {
      try {
        if (mode === 'incoming') {
          navigator.vibrate([450, 150, 500]);
        } else {
          navigator.vibrate(120);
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
    mode === 'incoming' ? 2400 : 3000
  );

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (pulseTimer !== null) {
        window.clearInterval(pulseTimer);
        pulseTimer = null;
      }
      cleanupBurstNodes();
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(0);
        } catch {
          // Ignore
        }
      }
    },
  };
}
