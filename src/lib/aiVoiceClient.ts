import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';
import type { AIChatMessage } from './aiAssistant';
import { parseLectureAnnouncementMessage } from './announcementCodec';
import { parseSilentBody } from './plusFeatures';
import { parseCallLogPayload, parsePollPayload } from './pollCodec';
import {
  parseGifPayload,
  parseLinkCardPayload,
  parseStatusReplyPayload,
  parseStickerPayload,
} from './richMessageCodec';
import { stripMarkdownMarkers } from './textFormatter';
import type { MessageRecord } from '../types/database';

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

type SpeechLevelListener = (level: number) => void;
const speechLevelListeners = new Set<SpeechLevelListener>();
let currentSpeechLevel = 0;

function emitSpeechLevel(level: number): void {
  const clamped = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
  currentSpeechLevel = clamped;
  for (const listener of speechLevelListeners) {
    try {
      listener(clamped);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeSpeechLevel(listener: SpeechLevelListener): () => void {
  speechLevelListeners.add(listener);
  listener(currentSpeechLevel);
  return () => {
    speechLevelListeners.delete(listener);
  };
}

export class LiveAudioPlayer {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private meterTimer: number | null = null;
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
      this.analyser = null;
      this.nextStartTime = 0;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.analyser && typeof this.ctx.createAnalyser === 'function') {
      try {
        const analyser = this.ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.45;
        analyser.connect(this.ctx.destination);
        this.analyser = analyser;
      } catch {
        this.analyser = null;
      }
    }
    return this.ctx;
  }

  private startSpeechMeter(): void {
    if (this.meterTimer !== null || typeof window === 'undefined') return;
    const data = this.analyser ? new Uint8Array(this.analyser.fftSize) : null;
    this.meterTimer = window.setInterval(() => {
      if (this.activeSources.size === 0) {
        this.stopSpeechMeter();
        return;
      }
      if (this.analyser && data) {
        this.analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 2) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / Math.max(1, Math.floor(data.length / 2)));
        emitSpeechLevel(Math.min(1, rms * 5.2));
      } else {
        const pulse = 0.35 + Math.abs(Math.sin(Date.now() * 0.015)) * 0.55;
        emitSpeechLevel(pulse);
      }
    }, 55);
  }

  private stopSpeechMeter(): void {
    if (this.meterTimer !== null) {
      window.clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    emitSpeechLevel(0);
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
    if (this.analyser) {
      source.connect(this.analyser);
    } else {
      source.connect(ctx.destination);
    }

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.add(source);
    this.startSpeechMeter();

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.stopSpeechMeter();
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
    this.stopSpeechMeter();
  }

  close(): void {
    this.interrupt();
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore
      }
      this.analyser = null;
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}

let activeAudioElement: HTMLAudioElement | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activePlaybackAudioCtx: AudioContext | null = null;
let activePlaybackMeterCleanup: (() => void) | null = null;

function clearActivePlaybackMeter(): void {
  if (activePlaybackMeterCleanup) {
    try {
      activePlaybackMeterCleanup();
    } catch {
      // Ignore cleanup failure
    }
    activePlaybackMeterCleanup = null;
  }
  emitSpeechLevel(0);
}

export function stopZacastSpeech(): void {
  clearActivePlaybackMeter();
  if (activeAudioElement) {
    try {
      activeAudioElement.pause();
      activeAudioElement.currentTime = 0;
    } catch {
      // Ignore
    }
    activeAudioElement = null;
  }
  if (activeBufferSource) {
    try {
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // Ignore
    }
    activeBufferSource = null;
  }
  if (activePlaybackAudioCtx && activePlaybackAudioCtx.state !== 'closed') {
    try {
      void activePlaybackAudioCtx.close().catch(() => {});
    } catch {
      // Ignore
    }
    activePlaybackAudioCtx = null;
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

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function playViaWebAudioFallback(bytes: Uint8Array): Promise<void> {
  if (typeof window === 'undefined') throw new Error('AudioContext unavailable');
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('AudioContext unavailable');

  const ctx = new AudioCtx();
  activePlaybackAudioCtx = ctx;
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const decoded = await ctx.decodeAudioData(copy.buffer);

  await new Promise<void>((resolve, reject) => {
    try {
      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      activeBufferSource = source;

      const timerId = window.setInterval(() => {
        if (activeBufferSource !== source) return;
        const t = Date.now() * 0.014;
        emitSpeechLevel(Math.min(1, 0.3 + Math.abs(Math.sin(t) * 0.5 + Math.sin(t * 2.1) * 0.25)));
      }, 55);

      activePlaybackMeterCleanup = () => {
        window.clearInterval(timerId);
      };

      source.onended = () => {
        window.clearInterval(timerId);
        clearActivePlaybackMeter();
        if (activeBufferSource === source) activeBufferSource = null;
        if (activePlaybackAudioCtx === ctx) {
          void ctx.close().catch(() => {});
          activePlaybackAudioCtx = null;
        }
        resolve();
      };
      source.start(0);
    } catch (err) {
      clearActivePlaybackMeter();
      reject(err);
    }
  });
}

export function playAudioBase64(audioBase64: string, mimeType = 'audio/wav'): Promise<void> {
  return new Promise((resolve, reject) => {
    stopZacastSpeech();

    let bytes: Uint8Array | null = null;
    let objectUrl: string | null = null;
    let srcUrl = `data:${mimeType};base64,${audioBase64}`;
    try {
      bytes = base64ToUint8(audioBase64);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || 'audio/wav' });
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        objectUrl = URL.createObjectURL(blob);
        srcUrl = objectUrl;
      }
    } catch {
      // Fallback to data URI directly
    }

    const cleanupObjectUrl = () => {
      if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // Ignore
        }
        objectUrl = null;
      }
    };

    const audio = new Audio(srcUrl);
    activeAudioElement = audio;
    let settled = false;

    const tryWebAudioRecovery = (err: unknown) => {
      if (settled) return;
      settled = true;
      clearActivePlaybackMeter();
      cleanupObjectUrl();
      if (activeAudioElement === audio) activeAudioElement = null;
      if (bytes) {
        void playViaWebAudioFallback(bytes).then(resolve).catch(() => reject(err));
      } else {
        reject(err);
      }
    };

    const startAudioMeter = () => {
      if (typeof window === 'undefined') return;
      const timerId = window.setInterval(() => {
        if (activeAudioElement !== audio || audio.paused || audio.ended) return;
        const t = Date.now() * 0.014;
        const level = 0.28 + Math.abs(Math.sin(t) * 0.5 + Math.sin(t * 2.1) * 0.25);
        emitSpeechLevel(Math.min(1, level));
      }, 55);

      activePlaybackMeterCleanup = () => {
        window.clearInterval(timerId);
        cleanupObjectUrl();
      };
    };

    audio.onplay = () => {
      startAudioMeter();
    };
    audio.onended = () => {
      if (settled) return;
      settled = true;
      clearActivePlaybackMeter();
      cleanupObjectUrl();
      if (activeAudioElement === audio) activeAudioElement = null;
      resolve();
    };
    audio.onerror = () => {
      tryWebAudioRecovery(new Error('Could not play audio reply.'));
    };
    void audio.play().catch((err) => {
      tryWebAudioRecovery(err);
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
        const femaleHint = pool.find((v) => /\bfemale\b|samantha|zira|karen|aria|google us/i.test(v.name));
        const maleHint = pool.find((v) => /\bmale\b|daniel|david|alex|mark|google uk english male/i.test(v.name));
        if (profile.preferFemale && femaleHint) {
          utterance.voice = femaleHint;
        } else if (!profile.preferFemale && maleHint) {
          utterance.voice = maleHint;
        } else if (pool.length > 0) {
          utterance.voice = pool[(presetIdx >= 0 ? presetIdx : 0) % pool.length];
        }
      }

      let syllablePhase = 0;
      let boundaryBoost = 0.65;
      const timerId = window.setInterval(() => {
        syllablePhase += 0.42;
        boundaryBoost = Math.max(0.18, boundaryBoost * 0.84);
        const cadence = Math.abs(Math.sin(syllablePhase) * 0.55 + Math.cos(syllablePhase * 1.8) * 0.3);
        emitSpeechLevel(Math.min(1, Math.max(cadence, boundaryBoost)));
      }, 65);

      const finish = () => {
        window.clearInterval(timerId);
        clearActivePlaybackMeter();
        resolve();
      };

      activePlaybackMeterCleanup = () => {
        window.clearInterval(timerId);
      };

      utterance.onboundary = () => {
        boundaryBoost = 0.92;
      };
      utterance.onend = finish;
      utterance.onerror = finish;
      window.speechSynthesis.speak(utterance);
    } catch {
      clearActivePlaybackMeter();
      resolve();
    }
  });
}

async function fetchTtsFromEndpoint(
  endpoint: string,
  text: string,
  voiceName: AIVoicePreset
): Promise<{ audioBase64: string; mimeType: string } | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof setTimeout !== 'undefined'
      ? setTimeout(() => controller.abort(), 16000)
      : null;
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      ...(controller ? { signal: controller.signal } : {}),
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
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

const ttsClientCache = new Map<string, { audioBase64: string; mimeType: string }>();
const ttsInflightCache = new Map<string, Promise<{ audioBase64: string; mimeType: string } | null>>();

export function clearTtsClientCache(): void {
  ttsClientCache.clear();
}

export async function resolveNeuralTtsClip(
  text: string,
  voiceName: AIVoicePreset = 'Kore'
): Promise<{ audioBase64: string; mimeType: string } | null> {
  const clean = text.trim();
  if (!clean) return null;

  const key = `${voiceName}:${clean}`;
  const cached = ttsClientCache.get(key);
  if (cached) return cached;

  const inflight = ttsInflightCache.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<{ audioBase64: string; mimeType: string } | null> => {
    let resolved: { audioBase64: string; mimeType: string } | null = null;

    if (!Capacitor.isNativePlatform()) {
      resolved = await fetchTtsFromEndpoint('/api/ai/tts', clean, voiceName);
    }

    if (!resolved) {
      // Edge Function TTS works reliably across Android APK, GitHub Pages & web
      try {
        const { data, error } = await supabase.functions.invoke('zacast-ai', {
          body: {
            mode: 'tts',
            message: clean,
            voiceName,
          },
        });
        const edgeAudio = data as { ok?: boolean; audioBase64?: string; mimeType?: string } | null;
        if (!error && edgeAudio?.ok && edgeAudio.audioBase64) {
          resolved = {
            audioBase64: edgeAudio.audioBase64,
            mimeType: edgeAudio.mimeType || 'audio/wav',
          };
        }
      } catch {
        // Fall through to hosted endpoint
      }
    }

    if (!resolved && HOSTED_AI_ENDPOINT) {
      const ttsUrl = HOSTED_AI_ENDPOINT.replace(/\/api\/ai\/chat\/?$/, '/api/ai/tts');
      if (ttsUrl.includes('/api/ai/tts')) {
        resolved = await fetchTtsFromEndpoint(ttsUrl, clean, voiceName);
      }
    }

    if (resolved) {
      if (ttsClientCache.size >= 48) {
        const oldest = ttsClientCache.keys().next().value;
        if (oldest) ttsClientCache.delete(oldest);
      }
      ttsClientCache.set(key, resolved);
    }
    return resolved;
  })().finally(() => {
    ttsInflightCache.delete(key);
  });

  ttsInflightCache.set(key, task);
  return task;
}

export function prefetchZacastSpeech(text: string, voiceName: AIVoicePreset = 'Kore'): void {
  if (!text.trim()) return;
  void resolveNeuralTtsClip(text, voiceName).catch(() => {});
}

export async function playZacastSpeech(
  text: string,
  voiceName: AIVoicePreset = 'Kore'
): Promise<void> {
  stopZacastSpeech();
  if (!text.trim()) return;

  const clip = await resolveNeuralTtsClip(text, voiceName);
  if (clip) {
    try {
      await playAudioBase64(clip.audioBase64, clip.mimeType);
      return;
    } catch {
      // Only fall back to system speech if browser blocked both Audio & AudioContext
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

export interface ChatNarrationSegment {
  messageId: string;
  senderLabel: string;
  spokenText: string;
}

export function buildSingleMessageNarration(
  msg: MessageRecord,
  currentUserId: string,
  fallbackOtherName = 'Classmate'
): ChatNarrationSegment | null {
  if (!msg || msg.is_deleted_for_everyone) return null;

  const isMine = msg.sender_id === currentUserId;
  const senderLabel = isMine ? 'You' : msg.sender?.full_name?.trim() || fallbackOtherName;
  const rawBody = msg.body || '';

  const callLog = msg.message_type === 'text' ? parseCallLogPayload(rawBody) : null;
  if (callLog) {
    const callKind = callLog.callType === 'video' ? 'Video call' : 'Voice call';
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel}: ${callKind}, ${callLog.outcome.replace('_', ' ')}.`,
    };
  }

  const poll = msg.message_type === 'text' ? parsePollPayload(rawBody) : null;
  if (poll) {
    const opts = poll.options.map((o) => o.text).filter(Boolean).join(', ');
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} shared a poll: ${poll.question}. Options: ${opts}.`,
    };
  }

  const announcement =
    msg.message_type === 'text' ? parseLectureAnnouncementMessage(rawBody) : null;
  if (announcement) {
    const lectureLines = announcement.lectures
      .map(
        (lec, idx) =>
          `Lecture ${idx + 1}: ${lec.courseCode}, ${lec.courseTitle}, by ${lec.lecturer}, at ${lec.time}, venue ${lec.venue}.`
      )
      .join(' ');
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `Lecture announcement by ${announcement.announcedBy}. ${lectureLines}`,
    };
  }

  const { displayBody } = parseSilentBody(rawBody);
  const statusReply = parseStatusReplyPayload(displayBody);
  if (statusReply) {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} replied to ${statusReply.statusOwnerName} status (${statusReply.statusExcerpt}): ${statusReply.replyText}`,
    };
  }

  const linkCard = parseLinkCardPayload(displayBody);
  if (linkCard) {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} shared a link: ${linkCard.heading}.${linkCard.note ? ` ${linkCard.note}` : ''}`,
    };
  }

  const sticker = parseStickerPayload(displayBody);
  if (sticker) {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} sent a sticker: ${sticker.label}.`,
    };
  }

  const gif = parseGifPayload(displayBody);
  if (gif) {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} sent a GIF: ${gif.label}.`,
    };
  }

  const cleanedBody = stripMarkdownMarkers(displayBody)
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (msg.message_type === 'voice') {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: isMine ? 'You sent a voice note.' : `${senderLabel} sent a voice note.`,
    };
  }

  if (msg.message_type === 'audio') {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: isMine ? 'You sent an audio file.' : `${senderLabel} sent an audio file.`,
    };
  }

  if (msg.message_type === 'image') {
    const base = isMine ? 'You sent an image' : `${senderLabel} sent an image`;
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: cleanedBody ? `${base}, with caption: ${cleanedBody}` : `${base}.`,
    };
  }

  if (msg.message_type === 'video') {
    const base = isMine ? 'You sent a video' : `${senderLabel} sent a video`;
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: cleanedBody ? `${base}, with caption: ${cleanedBody}` : `${base}.`,
    };
  }

  if (msg.message_type === 'document') {
    const fileName = msg.attachments?.[0]?.file_name || 'a document';
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} sent ${fileName}.`,
    };
  }

  if (msg.message_type === 'location') {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} shared a location.${cleanedBody ? ` ${cleanedBody}` : ''}`,
    };
  }

  if (cleanedBody) {
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: isMine ? `You wrote: ${cleanedBody}` : `${senderLabel} wrote: ${cleanedBody}`,
    };
  }

  if (msg.attachments && msg.attachments.length > 0) {
    const firstName = msg.attachments[0].file_name || 'an attachment';
    return {
      messageId: msg.id,
      senderLabel,
      spokenText: `${senderLabel} sent ${firstName}.`,
    };
  }

  return null;
}

export function buildChatNarrationSegments(
  messages: MessageRecord[],
  currentUserId: string,
  fallbackOtherName = 'Classmate'
): ChatNarrationSegment[] {
  const segments: ChatNarrationSegment[] = [];
  for (const msg of messages) {
    const seg = buildSingleMessageNarration(msg, currentUserId, fallbackOtherName);
    if (seg) segments.push(seg);
  }
  return segments;
}
