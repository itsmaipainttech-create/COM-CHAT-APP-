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
const HOSTED_AI_ENDPOINT =
  import.meta.env.VITE_AI_API_URL ||
  'https://ais-pre-o2tpwr5luzxqdhel4odbv3-220468006737.europe-west3.run.app/api/ai/chat';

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

async function postJsonAiEndpoint(
  url: string,
  payload: Record<string, unknown>
): Promise<{ reply?: string; shouldFallback: boolean; fatalError?: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Static hosts (GitHub Pages, Firebase static, Capacitor local) often return 404/405/501 or index.html
    if (res.status === 404 || res.status === 405 || res.status === 501 || contentType.includes('text/html')) {
      return { shouldFallback: true };
    }

    if (contentType.includes('application/json')) {
      const data = (await res.json()) as { ok?: boolean; reply?: string; error?: string };
      if (data?.ok && data.reply) {
        return { reply: data.reply, shouldFallback: false };
      }
      if (data?.error) {
        // Missing key or quota error on local backend shouldn't prevent hosted fallback if local has no secret
        if (res.status === 503 && data.error.includes('GEMINI_API_KEY')) {
          return { shouldFallback: true, fatalError: data.error };
        }
        return { shouldFallback: false, fatalError: data.error };
      }
    }

    if (!res.ok) {
      return { shouldFallback: true, fatalError: `ZACAST AI server responded with status ${res.status}` };
    }

    return { shouldFallback: true };
  } catch {
    return { shouldFallback: true };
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

  let lastNonStaticError: string | null = null;

  // 1. On web runtime, try same-origin Express /api/ai/chat first (gracefully skips 404/405/HTML static responses)
  if (!Capacitor.isNativePlatform()) {
    const sameOrigin = await postJsonAiEndpoint('/api/ai/chat', payload);
    if (sameOrigin.reply) return sameOrigin.reply;
    if (!sameOrigin.shouldFallback && sameOrigin.fatalError) {
      throw new Error(sameOrigin.fatalError);
    }
    if (sameOrigin.fatalError) {
      lastNonStaticError = sameOrigin.fatalError;
    }
  }

  // 2. Fallback to Supabase Edge Function `zacast-ai` if deployed with GEMINI_API_KEY
  try {
    const { data, error } = await supabase.functions.invoke('zacast-ai', {
      body: payload,
    });
    const edgeData = data as { ok?: boolean; reply?: string; error?: string } | null;
    if (!error && edgeData?.ok && edgeData.reply) {
      return edgeData.reply;
    }
    if (edgeData?.error && !edgeData.error.includes('not configured')) {
      lastNonStaticError = edgeData.error;
    }
  } catch {
    // Fall through to hosted API endpoint
  }

  // 3. Fallback to hosted AI Studio Express API endpoint (works from GitHub Pages PWA & Capacitor Android APK!)
  const hostedUrl = HOSTED_AI_ENDPOINT.trim();
  const isAlreadySameOrigin =
    typeof window !== 'undefined' && hostedUrl.startsWith(window.location.origin);

  if (hostedUrl && !isAlreadySameOrigin) {
    const hosted = await postJsonAiEndpoint(hostedUrl, payload);
    if (hosted.reply) return hosted.reply;
    if (hosted.fatalError) {
      throw new Error(hosted.fatalError);
    }
  }

  throw new Error(
    lastNonStaticError ||
      'Unable to reach ZACAST AI right now. Check your internet connection and try again.'
  );
}
