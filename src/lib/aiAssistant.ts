import { Capacitor } from '@capacitor/core';
import { supabase } from './supabase';

import type { AIActionExecutionResult } from './aiActions';

export type AIMode = 'chat' | 'study' | 'quiz' | 'translate' | 'summarize';
export type AITargetLanguage = 'Auto' | 'Hausa' | 'English' | 'Arabic' | 'French' | 'Yoruba' | 'Pidgin';

export interface AIAttachmentPayload {
  name: string;
  mimeType: string;
  data?: string;
  textContent?: string;
}

export interface AIChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  attachmentName?: string;
  actionResults?: AIActionExecutionResult[];
  createdAt: string;
  error?: boolean;
}

const HISTORY_KEY_PREFIX = 'zacast_ai_history_v1_';
const MAX_HISTORY_ITEMS = 40;
const HOSTED_AI_ENDPOINT = (import.meta.env.VITE_AI_API_URL || '').trim();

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
  departmentName?: string;
  programmeLevel?: string;
  userName?: string;
  appContext?: string;
  attachment?: AIAttachmentPayload | null;
}): Promise<string> {
  const payload = {
    message: params.message,
    mode: params.mode || 'chat',
    targetLanguage: params.targetLanguage || 'Auto',
    departmentName: params.departmentName || 'Computer Science',
    programmeLevel: params.programmeLevel || '',
    userName: params.userName || '',
    appContext: params.appContext || '',
    attachment: params.attachment || null,
    history: params.history
      .filter((m) => !m.error)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text })),
  };

  let lastNonStaticError: string | null = null;
  let edgeNotDeployed = false;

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

  // 2. Fallback to Supabase Edge Function `zacast-ai` (works on Android APK, GitHub Pages, & everywhere)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 450));
      }
      const { data, error } = await supabase.functions.invoke('zacast-ai', {
        body: payload,
      });
      const edgeData = data as { ok?: boolean; reply?: string; error?: string } | null;
      if (!error && edgeData?.ok && edgeData.reply) {
        return edgeData.reply;
      }
      let errMsg = edgeData?.error || '';
      if (error) {
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === 'function') {
          const statusCode = ctx.status;
          const errJson = (await ctx.json().catch(() => null)) as { code?: string; error?: string; message?: string } | null;
          if (statusCode === 404 || errJson?.code === 'NOT_FOUND') {
            edgeNotDeployed = true;
            break;
          } else if (errJson?.error) {
            errMsg = errJson.error;
          } else if (errJson?.message) {
            errMsg = errJson.message;
          }
        }
      }
      if (errMsg) {
        lastNonStaticError = /high demand|503|overloaded/i.test(errMsg)
          ? 'ZACAST AI is experiencing high traffic right now. Please tap Retry in a moment.'
          : errMsg;
      }
      if (!/high demand|503|429|temporarily|busy|overloaded/i.test(errMsg)) {
        break;
      }
    } catch {
      break;
    }
  }

  // 3. Optional hosted Express API endpoint (when VITE_AI_API_URL is configured to a public URL)
  const isAlreadySameOrigin =
    typeof window !== 'undefined' && HOSTED_AI_ENDPOINT.startsWith(window.location.origin);

  if (HOSTED_AI_ENDPOINT && !isAlreadySameOrigin) {
    const hosted = await postJsonAiEndpoint(HOSTED_AI_ENDPOINT, payload);
    if (hosted.reply) return hosted.reply;
    if (hosted.fatalError) {
      throw new Error(hosted.fatalError);
    }
  }

  if (lastNonStaticError) {
    throw new Error(lastNonStaticError);
  }

  if (edgeNotDeployed) {
    throw new Error(
      'ZACAST AI Edge Function (zacast-ai) is not deployed on Supabase yet. Deploy supabase/functions/zacast-ai with GEMINI_API_KEY in Supabase Dashboard so AI works on APK & GitHub Pages.'
    );
  }

  throw new Error(
    'Unable to reach ZACAST AI right now. Check your internet connection or Supabase zacast-ai function and try again.'
  );
}
