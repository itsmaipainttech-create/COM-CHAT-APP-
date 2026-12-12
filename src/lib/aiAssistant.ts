import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';

export type AIMode = 'chat' | 'translate' | 'summarize' | 'study';
export type AITargetLanguage = 'Auto' | 'Hausa' | 'English' | 'Arabic' | 'French' | 'Yoruba';

export interface AIChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  error?: boolean;
}

const HISTORY_KEY_PREFIX = 'zacast_ai_history_v1_';
const MAX_HISTORY_ITEMS = 40;

export function loadAIChatHistory(userId: string): AIChatMessage[] {
  try {
    const raw = localStorage.getItem(`${HISTORY_KEY_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AIChatMessage[]) : [];
  } catch {
    return [];
  }
}

export function saveAIChatHistory(userId: string, messages: AIChatMessage[]): void {
  try {
    localStorage.setItem(
      `${HISTORY_KEY_PREFIX}${userId}`,
      JSON.stringify(messages.slice(-MAX_HISTORY_ITEMS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAIChatHistory(userId: string): void {
  try {
    localStorage.removeItem(`${HISTORY_KEY_PREFIX}${userId}`);
  } catch {
    // Ignore
  }
}

export async function askZacastAI(params: {
  message: string;
  history: AIChatMessage[];
  mode?: AIMode;
  targetLanguage?: AITargetLanguage;
}): Promise<string> {
  const payload = {
    message: params.message,
    mode: params.mode || 'chat',
    targetLanguage: params.targetLanguage || 'Auto',
    history: params.history
      .filter((m) => !m.error)
      .slice(-10)
      .map((m) => ({ role: m.role, text: m.text })),
  };

  // On web Express dev/prod runtime, try /api/ai/chat first
  if (!Capacitor.isNativePlatform()) {
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = (await res.json()) as { ok?: boolean; reply?: string; error?: string };
        if (data?.ok && data.reply) {
          return data.reply;
        }
        if (data?.error) {
          throw new Error(data.error);
        }
      }
      // If 404 or HTML fallback (e.g. GitHub Pages static site), fall through to Supabase Edge Function
      if (res.status !== 404 && !contentType.includes('text/html')) {
        throw new Error(`ZACAST AI server responded with status ${res.status}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Propagate real server errors (missing key, quota, etc.) instead of masking
      if (msg && !msg.includes('Failed to fetch') && !msg.includes('NetworkError')) {
        throw err;
      }
    }
  }

  // Fallback for static PWA & native Capacitor Android builds: Supabase Edge Function
  const { data, error } = await supabase.functions.invoke('zacast-ai', {
    body: payload,
  });

  if (error) {
    throw new Error(error.message || 'Unable to reach ZACAST AI service.');
  }

  const edgeData = data as { ok?: boolean; reply?: string; error?: string } | null;
  if (!edgeData?.ok || !edgeData.reply) {
    throw new Error(edgeData?.error || 'ZACAST AI is unavailable right now.');
  }
  return edgeData.reply;
}
