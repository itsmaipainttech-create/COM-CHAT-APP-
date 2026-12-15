import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';
import type { AIChatMessage } from './aiAssistant';

export type AIVoicePreset = 'Kore' | 'Zephyr' | 'Puck' | 'Fenrir' | 'Charon';
export type AIVoiceGender = 'female' | 'male';

export const AI_VOICE_PRESETS: Array<{
  id: AIVoicePreset;
  label: string;
  gender: AIVoiceGender;
  tone: string;
}> = [
  { id: 'Kore', label: 'Kore', gender: 'female', tone: 'Female · Warm & Clear' },
  { id: 'Zephyr', label: 'Zephyr', gender: 'female', tone: 'Female · Bright & Friendly' },
  { id: 'Puck', label: 'Puck', gender: 'male', tone: 'Male · Energetic' },
  { id: 'Fenrir', label: 'Fenrir', gender: 'male', tone: 'Male · Deep & Calm' },
  { id: 'Charon', label: 'Charon', gender: 'male', tone: 'Male · Steady' },
];

export function getVoiceGender(voice: AIVoicePreset): AIVoiceGender {
  const match = AI_VOICE_PRESETS.find((preset) => preset.id === voice);
  return match?.gender ?? 'male';
}

const AI_VOICE_STORAGE_PREFIX = 'zacast_ai_voice_v1_';

export function loadSavedAIVoice(userId?: string): AIVoicePreset {
  if (typeof window === 'undefined' || !userId) return 'Puck';
  try {
    const raw = window.localStorage.getItem(`${AI_VOICE_STORAGE_PREFIX}${userId}`);
    if (raw && AI_VOICE_PRESETS.some((preset) => preset.id === raw)) {
      return raw as AIVoicePreset;
    }
  } catch {
    // Ignore storage read failure
  }
  return 'Puck';
}

export function saveAIVoice(userId: string | undefined, voice: AIVoicePreset): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    window.localStorage.setItem(`${AI_VOICE_STORAGE_PREFIX}${userId}`, voice);
  } catch {
    // Ignore storage write failure
  }
}

const HOSTED_AI_ENDPOINT = (import.meta.env.VITE_AI_API_URL || '').trim();

const PRESET_BROWSER_PROFILE: Record<AIVoicePreset, { rate: number; pitch: number; preferFemale: boolean }> = {
  Kore: { rate: 1.0, pitch: 1.08, preferFemale: true },
  Zephyr: { rate: 1.06, pitch: 1.18, preferFemale: true },
  Puck: { rate: 1.12, pitch: 1.12, preferFemale: false },
  Fenrir: { rate: 0.94, pitch: 0.82, preferFemale: false },
  Charon: { rate: 0.96, pitch: 0.92, preferFemale: false },
};

export function downsampleTo16kHz(samples: Float32Array, sourceSampleRate: number): Float32Array {
  if (!sourceSampleRate || sourceSampleRate === 16000) {
    return samples;
  }
  const ratio = sourceSampleRate / 16000;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j++) {
      sum += samples[j];
      count += 1;
    }
    result[i] = count > 0 ? sum / count : samples[Math.min(start, samples.length - 1)] || 0;
  }
  return result;
}

export function float32ToInt16Base64(float32: Float32Array): string {
  const buffer = new ArrayBuffer(float32.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(i * 2, int16, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function decodeInt16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
  const view = new DataView(bytes.buffer);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

export function buildLiveWebSocketUrl(
  voiceName: AIVoicePreset,
  meta?: { userName?: string; departmentName?: string; programmeLevel?: string }
): string | null {
  if (typeof window === 'undefined') return null;
  if (Capacitor.isNativePlatform()) return null;
  const { protocol, host } = window.location;
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  if (host.endsWith('github.io')) return null;
  const wsProto = protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ voice: voiceName });
  if (meta?.userName?.trim()) params.set('userName', meta.userName.trim());
  if (meta?.departmentName?.trim()) params.set('departmentName', meta.departmentName.trim());
  if (meta?.programmeLevel?.trim()) params.set('programmeLevel', meta.programmeLevel.trim());
  return `${wsProto}//${host}/api/ai/live?${params.toString()}`;
}

export class LiveAudioPlayer {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx({ sampleRate: 24000 });
      this.nextStartTime = 0;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  enqueueBase64Pcm(base64: string, onQueueDrained?: () => void): void {
    const ctx = this.ensureContext();
    if (!ctx || !base64) return;
    const samples = decodeInt16Base64ToFloat32(base64);
    if (samples.length === 0) return;

    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        onQueueDrained?.();
      }
    };
    source.start(startAt);
  }

  interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // Ignore stop errors
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
  }

  close(): void {
    this.interrupt();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}

let activeAudioElement: HTMLAudioElement | null = null;

export function stopZacastSpeech(): void {
  if (activeAudioElement) {
    try {
      activeAudioElement.pause();
      activeAudioElement.currentTime = 0;
    } catch {
      // Ignore
    }
    activeAudioElement = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}

function cleanSpeechText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function playAudioBase64(audioBase64: string, mimeType = 'audio/wav'): Promise<void> {
  return new Promise((resolve, reject) => {
    stopZacastSpeech();
    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
    activeAudioElement = audio;
    audio.onended = () => {
      if (activeAudioElement === audio) activeAudioElement = null;
      resolve();
    };
    audio.onerror = () => {
      if (activeAudioElement === audio) activeAudioElement = null;
      reject(new Error('Could not play audio reply.'));
    };
    void audio.play().catch((err) => {
      if (activeAudioElement === audio) activeAudioElement = null;
      reject(err);
    });
  });
}

export function speakWithBrowserTTS(text: string, voiceName: AIVoicePreset = 'Kore'): Promise<void> {
  return new Promise((resolve) => {
    stopZacastSpeech();
    const cleaned = cleanSpeechText(text);
    if (!cleaned || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      resolve();
      return;
    }
    try {
      const utterance = new SpeechSynthesisUtterance(cleaned);
      const profile = PRESET_BROWSER_PROFILE[voiceName] || PRESET_BROWSER_PROFILE.Kore;
      utterance.rate = profile.rate;
      utterance.pitch = profile.pitch;

      const availableVoices = window.speechSynthesis.getVoices?.() || [];
      if (availableVoices.length > 0) {
        const englishVoices = availableVoices.filter((v) => v.lang.toLowerCase().startsWith('en'));
        const pool = englishVoices.length > 0 ? englishVoices : availableVoices;
        const presetIdx = AI_VOICE_PRESETS.findIndex((p) => p.id === voiceName);
        const femaleHint = pool.find((v) => /female|samantha|zira|karen|aria|google us/i.test(v.name));
        const maleHint = pool.find((v) => /male|daniel|david|alex|mark|google uk english male/i.test(v.name));
        if (profile.preferFemale && femaleHint) {
          utterance.voice = femaleHint;
        } else if (!profile.preferFemale && maleHint) {
          utterance.voice = maleHint;
        } else if (pool.length > 0) {
          utterance.voice = pool[(presetIdx >= 0 ? presetIdx : 0) % pool.length];
        }
      }

      utterance.onend = () => resolve();
      utterance.onerror = () => resolve();
      window.speechSynthesis.speak(utterance);
    } catch {
      resolve();
    }
  });
}

async function fetchTtsFromEndpoint(
  endpoint: string,
  text: string,
  voiceName: AIVoicePreset
): Promise<{ audioBase64: string; mimeType: string } | null> {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, voiceName }),
    });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !contentType.includes('application/json')) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      audioBase64?: string;
      mimeType?: string;
    };
    if (data?.ok && data.audioBase64) {
      return {
        audioBase64: data.audioBase64,
        mimeType: data.mimeType || 'audio/wav',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function playZacastSpeech(
  text: string,
  voiceName: AIVoicePreset = 'Kore'
): Promise<void> {
  stopZacastSpeech();
  if (!text.trim()) return;

  if (!Capacitor.isNativePlatform()) {
    const localAudio = await fetchTtsFromEndpoint('/api/ai/tts', text, voiceName);
    if (localAudio) {
      await playAudioBase64(localAudio.audioBase64, localAudio.mimeType);
      return;
    }
  }

  // Edge Function TTS works reliably across Android APK, GitHub Pages & web
  try {
    const { data, error } = await supabase.functions.invoke('zacast-ai', {
      body: {
        mode: 'tts',
        message: text,
        voiceName,
      },
    });
    const edgeAudio = data as { ok?: boolean; audioBase64?: string; mimeType?: string } | null;
    if (!error && edgeAudio?.ok && edgeAudio.audioBase64) {
      await playAudioBase64(edgeAudio.audioBase64, edgeAudio.mimeType || 'audio/wav');
      return;
    }
  } catch {
    // Fall through to hosted endpoint or browser speech synthesis
  }

  if (HOSTED_AI_ENDPOINT) {
    const ttsUrl = HOSTED_AI_ENDPOINT.replace(/\/api\/ai\/chat\/?$/, '/api/ai/tts');
    if (ttsUrl.includes('/api/ai/tts')) {
      const hostedAudio = await fetchTtsFromEndpoint(ttsUrl, text, voiceName);
      if (hostedAudio) {
        await playAudioBase64(hostedAudio.audioBase64, hostedAudio.mimeType);
        return;
      }
    }
  }

  await speakWithBrowserTTS(text, voiceName);
}

export interface AIVoiceTurnResult {
  transcript: string;
  reply: string;
  audioBase64?: string | null;
  mimeType?: string | null;
}

export async function sendAIVoiceTurn(params: {
  audioBase64: string;
  mimeType: string;
  voiceName: AIVoicePreset;
  history: AIChatMessage[];
  departmentName?: string;
  programmeLevel?: string;
  userName?: string;
  appContext?: string;
}): Promise<AIVoiceTurnResult> {
  const compactHistory = params.history
    .filter((m) => !m.error)
    .slice(-8)
    .map((m) => ({ role: m.role, text: m.text }));

  let lastError: string | null = null;

  if (!Capacitor.isNativePlatform()) {
    try {
      const res = await fetch('/api/ai/voice-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: params.audioBase64,
          mimeType: params.mimeType,
          voiceName: params.voiceName,
          history: compactHistory,
          departmentName: params.departmentName,
          programmeLevel: params.programmeLevel,
          userName: params.userName,
          appContext: params.appContext,
        }),
      });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as {
          ok?: boolean;
          transcript?: string;
          reply?: string;
          audioBase64?: string | null;
          mimeType?: string | null;
          error?: string;
        };
        if (data?.ok && data.reply) {
          return {
            transcript: data.transcript || 'Voice message',
            reply: data.reply,
            audioBase64: data.audioBase64 || null,
            mimeType: data.mimeType || null,
          };
        }
        if (data?.error && !(res.status === 503 && data.error.includes('GEMINI_API_KEY'))) {
          lastError = data.error;
          if (res.status >= 400 && res.status < 500 && res.status !== 404 && res.status !== 405) {
            throw new Error(data.error);
          }
        }
      }
    } catch (err) {
      if (err instanceof Error && lastError === err.message) {
        throw err;
      }
    }
  }

  // Fallback to Supabase Edge Function `zacast-ai` (`mode: 'voice_turn'`) for Android APK & GitHub Pages
  let lastEdgeError = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) {
      await new Promise((r) => setTimeout(r, 500));
    }
    const { data, error } = await supabase.functions.invoke('zacast-ai', {
      body: {
        mode: 'voice_turn',
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        voiceName: params.voiceName,
        history: compactHistory,
        departmentName: params.departmentName,
        programmeLevel: params.programmeLevel,
        userName: params.userName,
        appContext: params.appContext,
      },
    });

    const edgeData = data as {
      ok?: boolean;
      transcript?: string;
      reply?: string;
      audioBase64?: string | null;
      mimeType?: string | null;
      error?: string;
    } | null;

    if (!error && edgeData?.ok && edgeData.reply) {
      return {
        transcript: edgeData.transcript || 'Voice message',
        reply: edgeData.reply,
        audioBase64: edgeData.audioBase64 || null,
        mimeType: edgeData.mimeType || null,
      };
    }

    let errMsg = edgeData?.error || '';
    if (error) {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        const errJson = (await ctx.json().catch(() => null)) as { error?: string; message?: string } | null;
        errMsg = errJson?.error || errJson?.message || error.message || '';
      } else {
        errMsg = error.message || '';
      }
    }
    lastEdgeError = errMsg;
    if (!/high demand|503|429|temporarily|busy|overloaded/i.test(errMsg)) {
      break;
    }
  }

  if (/high demand|503|overloaded/i.test(lastEdgeError)) {
    throw new Error('ZACAST Voice server is momentarily busy. Tap the mic and try again in a second.');
  }

  throw new Error(
    lastEdgeError || lastError || 'Voice chat could not reach ZACAST AI. Check your connection and try again.'
  );
}
