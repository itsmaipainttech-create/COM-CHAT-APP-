import 'dotenv/config';
import { execFile } from 'child_process';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI, Modality, ThinkingLevel, type LiveServerMessage } from '@google/genai';
import { WebSocketServer, WebSocket } from 'ws';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://oprqtnzmufyhibapolxr.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_o-xCBLbCx0GWF7UVMczi1A_2ogBsMvq';

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key.startsWith('YOUR_')) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

let cachedLiveAi: GoogleGenAI | null = null;
let cachedLiveKey = '';
function getLiveGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key.startsWith('YOUR_')) return null;
  if (!cachedLiveAi || cachedLiveKey !== key) {
    cachedLiveKey = key;
    cachedLiveAi = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedLiveAi;
}

const ALLOWED_AI_VOICES = new Set(['Kore', 'Zephyr', 'Puck', 'Fenrir', 'Charon']);
function normalizeAiVoice(raw: unknown): string {
  const candidate = String(raw ?? 'Kore').trim();
  return ALLOWED_AI_VOICES.has(candidate) ? candidate : 'Kore';
}

function stripSpeechFormatting(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code snippet ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3500);
}

function ensureWavBufferBase64(rawBase64: string, rawMimeType?: string): { audioBase64: string; mimeType: string } {
  const bytes = Buffer.from(rawBase64, 'base64');
  const hasRiff =
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;

  if (hasRiff || (rawMimeType && rawMimeType.includes('wav') && bytes.length > 44)) {
    return { audioBase64: rawBase64, mimeType: 'audio/wav' };
  }

  const rateMatch = rawMimeType?.match(/rate=(\d+)/i);
  const sampleRate = rateMatch ? Number(rateMatch[1]) || 24000 : 24000;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + bytes.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(bytes.length, 40);

  return {
    audioBase64: Buffer.concat([header, bytes]).toString('base64'),
    mimeType: 'audio/wav',
  };
}

const ttsMemoryCache = new Map<string, { audioBase64: string; mimeType: string }>();

function extractAudioFromInteraction(interaction: unknown): { data: string; mimeType?: string } | null {
  const obj = interaction as {
    output_audio?: { data?: string; mime_type?: string };
    outputs?: Array<{ type?: string; data?: string; mime_type?: string }>;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; data?: string; mime_type?: string }>;
    }>;
  } | null;
  if (!obj) return null;
  if (obj.output_audio?.data) {
    return { data: obj.output_audio.data, mimeType: obj.output_audio.mime_type || 'audio/wav' };
  }
  const out = (obj.outputs || []).find((o) => o?.type === 'audio' && o?.data);
  if (out?.data) {
    return { data: out.data, mimeType: out.mime_type || 'audio/wav' };
  }
  for (const step of obj.steps || []) {
    for (const part of step?.content || []) {
      if (part?.type === 'audio' && part?.data) {
        return { data: part.data, mimeType: part.mime_type || 'audio/wav' };
      }
    }
  }
  return null;
}

async function synthesizeZacastSpeech(
  text: string,
  voiceName: string
): Promise<{ audioBase64: string; mimeType: string } | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith('YOUR_')) return null;

  const cleanText = stripSpeechFormatting(text);
  if (!cleanText) return null;

  const validVoice = normalizeAiVoice(voiceName);
  const cacheKey = `${validVoice}:${cleanText}`;
  const cached = ttsMemoryCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const interactionsTtsModels = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'];
  for (const ttsModel of interactionsTtsModels) {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 11000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/interactions?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'aistudio-build' },
          signal: ac.signal,
          body: JSON.stringify({
            model: ttsModel,
            input: [{ type: 'text', text: cleanText }],
            response_format: { type: 'audio' },
            generation_config: {
              speech_config: [{ language: 'en-US', voice: validVoice }],
            },
            store: false,
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const interaction = await res.json().catch(() => null);
      const extracted = extractAudioFromInteraction(interaction);
      if (extracted?.data) {
        const result = ensureWavBufferBase64(extracted.data, extracted.mimeType || 'audio/wav');
        if (ttsMemoryCache.size >= 48) {
          const oldest = ttsMemoryCache.keys().next().value;
          if (oldest) ttsMemoryCache.delete(oldest);
        }
        ttsMemoryCache.set(cacheKey, result);
        return result;
      }
    } catch (err) {
      console.warn(`[ZACAST TTS interactions ${ttsModel}]`, err instanceof Error ? err.message : err);
    }
  }

  // Fallback to Gemini 3.1 Flash TTS Preview & 2.5 Flash Preview TTS via generateContent
  const fallbackTtsModels = [
    'gemini-3.1-flash-tts-preview',
    'gemini-2.5-flash-preview-tts',
    'gemini-3.1-flash-tts-preview',
  ];
  for (let idx = 0; idx < fallbackTtsModels.length; idx++) {
    const fallbackModel = fallbackTtsModels[idx];
    if (idx === 2) await new Promise((r) => setTimeout(r, 650));
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 14000);
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${fallbackModel}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'aistudio-build' },
          signal: ac.signal,
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: cleanText }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: validVoice },
                },
              },
            },
          }),
        }
      );
      clearTimeout(timer);
      if (!res.ok) continue;
      const response = (await res.json().catch(() => null)) as {
        candidates?: Array<{
          content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
        }>;
      } | null;
      const parts = response?.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          const result = ensureWavBufferBase64(part.inlineData.data, part.inlineData.mimeType);
          if (ttsMemoryCache.size >= 48) {
            const oldest = ttsMemoryCache.keys().next().value;
            if (oldest) ttsMemoryCache.delete(oldest);
          }
          ttsMemoryCache.set(cacheKey, result);
          return result;
        }
      }
    } catch (err) {
      console.warn(`[ZACAST TTS fallback ${fallbackModel}]`, err instanceof Error ? err.message : err);
    }
  }

  return null;
}

const ZACAST_AI_ACTION_GUIDE = [
  'AUTHORIZED IN-APP ACTIONS (when the user explicitly commands you to act inside the app):',
  'You CAN help the signed-in user perform actions in their own account by appending ONE <ZACAST_ACTION>{...}</ZACAST_ACTION> JSON block at the very end of your reply (the app strips the tag and executes it live). Supported payloads:',
  '- Send DM to student: {"type":"send_direct_message","recipientQuery":"<name/adm/~username>","messageText":"<exact message>"}',
  '- Send Group message: {"type":"send_group_message","groupQuery":"<group name>","messageText":"<exact message>"}',
  '- Open chat/group: {"type":"open_chat","query":"<person or group>"}',
  '- Switch tab / Student Hub: {"type":"navigate_tab","tab":"chats|groups|status|calls|documents|directory|lecturer|notifications|profile|admin|tools","toolsTab":"timetable|deadlines|cgpa|saved"}',
  '- Add timetable class: {"type":"add_timetable_class","day":"Mon|Tue|Wed|Thu|Fri|Sat","courseCode":"CSC 201","courseTitle":"...","startTime":"08:00","endTime":"10:00","venue":"..."}',
  '- Add deadline: {"type":"add_deadline","courseCode":"CSC 201","kind":"assignment|test|exam|project","title":"...","dueDate":"YYYY-MM-DD"}',
  '- Change theme: {"type":"set_theme","theme":"dark|light"}',
  '- Post 24h status: {"type":"post_status","text":"<status text>"}',
  '- Update profile bio: {"type":"update_bio","about":"<new bio>"}',
  '- Clear chat history: {"type":"clear_chat","chatQuery":"<person or group>"}',
  'SECURITY RULE: Only perform actions for the signed-in user themselves. Never try to delete accounts, edit other users, or access other departments. If the user is only asking a question or translating, do NOT emit <ZACAST_ACTION>.',
].join('\n');

const ZACAST_AI_BASE_INSTRUCTION = [
  'You are ZACAST AI, an intelligent, fast academic and communication assistant built into ZACAST STUDENT CONNECT for students and lecturers across all departments at Zamfara College of Arts, Science and Technology (ZACAST), Gusau.',
  'Capabilities:',
  '- Answer questions clearly and concisely in English, Hausa, Arabic, French, or whatever language the user writes or speaks in.',
  '- Translate text accurately between Hausa, English, Arabic, French, Yoruba, Igbo, and Nigerian Pidgin while preserving tone and meaning.',
  '- Help ND 1 and ND 2 students understand programming, algorithms, databases, science, coursework, and summarize lecture notes cleanly.',
  ZACAST_AI_ACTION_GUIDE,
].join('\n');

function buildScopedAISystemInstruction(params: {
  departmentName?: string;
  programmeLevel?: string;
  userName?: string;
  appContext?: string;
  extraInstructions?: string[];
}): string {
  const dept = (params.departmentName || 'Computer Science').trim();
  const lvl = (params.programmeLevel || '').trim();
  const levelContext = lvl ? ` (${lvl})` : '';
  const cleanUserName = (params.userName || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const cleanAppContext = (params.appContext || '').trim().slice(0, 8000);

  return [
    `You are ZACAST AI — a highly capable, warm, deeply knowledgeable academic tutor, translator, exam coach, and action-ready student assistant built into ZACAST STUDENT CONNECT for ${dept}${levelContext} students and lecturers at Zamfara College of Arts, Science and Technology (ZACAST), Gusau.`,
    cleanUserName
      ? `User Identity Memory: You are chatting with ${cleanUserName}. Remember their name across turns and address them naturally by name when helpful. If they ask you to remember a preferred name or nickname, acknowledge and use it.`
      : '',
    'Core Strengths & Capabilities:',
    '- Answer questions with crystal-clear depth and precision in English, Hausa, Arabic, French, Yoruba, Igbo, or Nigerian Pidgin — always matching the user language or requested target language.',
    '- Translate fluently between Hausa, English, Arabic, French, Yoruba, Igbo, and Nigerian Pidgin while preserving exact meaning, proverbs, and tone.',
    `- Tutor ${dept} (${lvl || 'ND'}) students step-by-step in coding, math, algorithms, databases, networking, engineering, science, assignments, CGPA planning, and exam preparation.`,
    '- Analyze uploaded images, handwritten notes, diagrams, screenshots, and documents carefully: read every detail accurately and solve or explain clearly step-by-step.',
    ZACAST_AI_ACTION_GUIDE,
    ...(params.extraInstructions || []),
    cleanAppContext ? `\n${cleanAppContext}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// Simple in-memory rate limiter for identity resolution, OTP, & AI chat
const rateMap = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(ip: string, maxRequests = 20, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateMap.get(ip);
  if (!entry || entry.resetAt < now) {
    rateMap.set(ip, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

// In-memory hashed OTP store (10 minute TTL, max 5 failed verify attempts)
const whatsappOtpStore = new Map<
  string,
  { codeHash: string; userId: string; fullName: string; expiresAt: number; attempts: number }
>();

function normalizePhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('234')) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `234${digits.slice(1)}`;
  return digits;
}

function hashOtpCode(phoneKey: string, code: string): string {
  return crypto.createHash('sha256').update(`${phoneKey}:${code}`).digest('hex');
}

async function sendRealWhatsAppOtpMessage(
  toDigits: string,
  code: string
): Promise<{ sent: boolean; configured: boolean; error?: string }> {
  const metaToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const metaPhoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (metaToken && metaPhoneId && !metaToken.startsWith('YOUR_')) {
    const res = await fetch(`https://graph.facebook.com/v21.0/${metaPhoneId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'text',
        text: {
          body: `ZACAST STUDENT CONNECT verification code: ${code}. Valid for 10 minutes. Do not share this code.`,
        },
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { sent: false, configured: true, error: `WhatsApp API failed (${res.status}): ${body.slice(0, 140)}` };
    }
    return { sent: true, configured: true };
  }

  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioFrom = process.env.TWILIO_WHATSAPP_FROM?.trim();
  if (twilioSid && twilioToken && twilioFrom && !twilioSid.startsWith('YOUR_')) {
    const params = new URLSearchParams({
      From: twilioFrom.startsWith('whatsapp:') ? twilioFrom : `whatsapp:${twilioFrom}`,
      To: `whatsapp:+${toDigits}`,
      Body: `ZACAST STUDENT CONNECT verification code: ${code}. Valid for 10 minutes.`,
    });
    const authHeader = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { sent: false, configured: true, error: `Twilio WhatsApp failed (${res.status}): ${body.slice(0, 140)}` };
    }
    return { sent: true, configured: true };
  }

  return {
    sent: false,
    configured: false,
    error: 'WhatsApp OTP gateway is not configured on the server yet. Use Gmail / Email OTP recovery or contact the Department Admin.',
  };
}

async function createServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'ZACAST STUDENT CONNECT',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/push/config', (_req, res) => {
    res.json({
      vapidConfigured: Boolean(process.env.VITE_VAPID_PUBLIC_KEY),
      fcmConfigured: Boolean(process.env.FCM_PROJECT_ID),
    });
  });

  // Server-side WhatsApp OTP password reset
  app.post('/api/auth/whatsapp-otp/send', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`wa-otp-send:${clientIp}`, 6, 300_000)) {
      res.status(429).json({ ok: false, error: 'Too many OTP requests. Wait 5 minutes and try again.' });
      return;
    }

    const rawPhone = String(req.body?.phone ?? '').trim();
    const normDigits = normalizePhoneDigits(rawPhone);
    if (normDigits.length < 10 || normDigits.length > 15) {
      res.status(400).json({ ok: false, error: 'Enter a valid WhatsApp phone number (10-15 digits).' });
      return;
    }

    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!serviceKey || serviceKey.startsWith('YOUR_')) {
      res.status(503).json({
        ok: false,
        configured: false,
        error: 'WhatsApp OTP requires server Supabase & WhatsApp credentials. Use Gmail / Email OTP or contact Department Admin.',
      });
      return;
    }

    try {
      const admin = createClient(SUPABASE_URL, serviceKey);
      const { data: profiles, error } = await admin
        .from('profiles')
        .select('id, full_name, phone_number')
        .limit(500);
      if (error) throw error;

      const matched = (profiles || []).find(
        (p) => normalizePhoneDigits(p.phone_number || '') === normDigits
      );
      if (!matched) {
        res.status(404).json({
          ok: false,
          error: 'No ZACAST account was found with that WhatsApp / phone number.',
        });
        return;
      }

      const code = String(crypto.randomInt(100000, 999999));
      const delivery = await sendRealWhatsAppOtpMessage(normDigits, code);
      if (!delivery.sent) {
        res.status(delivery.configured ? 502 : 503).json({
          ok: false,
          configured: delivery.configured,
          error: delivery.error,
        });
        return;
      }

      whatsappOtpStore.set(normDigits, {
        codeHash: hashOtpCode(normDigits, code),
        userId: matched.id,
        fullName: matched.full_name,
        expiresAt: Date.now() + 10 * 60_000,
        attempts: 0,
      });

      res.json({
        ok: true,
        message: 'A 6-digit verification code has been sent to your WhatsApp number.',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not dispatch WhatsApp OTP.',
      });
    }
  });

  app.post('/api/auth/whatsapp-otp/verify', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`wa-otp-verify:${clientIp}`, 10, 300_000)) {
      res.status(429).json({ ok: false, error: 'Too many attempts. Please try again later.' });
      return;
    }

    const rawPhone = String(req.body?.phone ?? '').trim();
    const code = String(req.body?.code ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');
    const normDigits = normalizePhoneDigits(rawPhone);

    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ ok: false, error: 'Enter the 6-digit OTP code.' });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ ok: false, error: 'New password must be at least 8 characters long.' });
      return;
    }

    const entry = whatsappOtpStore.get(normDigits);
    if (!entry || entry.expiresAt < Date.now()) {
      whatsappOtpStore.delete(normDigits);
      res.status(400).json({ ok: false, error: 'OTP expired or not requested. Request a new code.' });
      return;
    }

    if (entry.attempts >= 5) {
      whatsappOtpStore.delete(normDigits);
      res.status(429).json({ ok: false, error: 'Too many wrong OTP attempts. Request a new code.' });
      return;
    }

    if (hashOtpCode(normDigits, code) !== entry.codeHash) {
      entry.attempts += 1;
      res.status(401).json({ ok: false, error: 'Incorrect 6-digit OTP code.' });
      return;
    }

    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!serviceKey || serviceKey.startsWith('YOUR_')) {
      res.status(503).json({ ok: false, configured: false, error: 'Server service role key missing.' });
      return;
    }

    try {
      const admin = createClient(SUPABASE_URL, serviceKey);
      const { error } = await admin.auth.admin.updateUserById(entry.userId, { password: newPassword });
      if (error) throw error;
      whatsappOtpStore.delete(normDigits);
      res.json({ ok: true, message: 'Password updated successfully! Sign in with your new password.' });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to reset password.',
      });
    }
  });

  // Server-side ZACAST AI Assistant (Meta AI-style Q&A, study help, & translation)
  app.options('/api/ai/chat', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
  });

  app.post('/api/ai/chat', express.json({ limit: '15mb' }), async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`ai:${clientIp}`, 35, 60_000)) {
      res.status(429).json({ ok: false, error: 'Too many AI requests. Please wait a minute and try again.' });
      return;
    }

    const ai = getGeminiClient();
    const liveAi = getLiveGeminiClient();
    if (!ai || !liveAi) {
      res.status(503).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured yet. Add GEMINI_API_KEY in Settings > Secrets to activate ZACAST AI.',
      });
      return;
    }

    const message = String(req.body?.message ?? '').trim();
    const mode = String(req.body?.mode ?? 'chat');
    const targetLanguage = String(req.body?.targetLanguage ?? 'Auto').trim();
    const departmentName = String(req.body?.departmentName ?? 'Computer Science').trim();
    const programmeLevel = String(req.body?.programmeLevel ?? '').trim();
    const userName = String(req.body?.userName ?? '').trim();
    const appContext = String(req.body?.appContext ?? '').trim();
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
    const attachment = req.body?.attachment as {
      data?: unknown;
      mimeType?: unknown;
      name?: unknown;
      textContent?: unknown;
    } | null;

    const attachData = typeof attachment?.data === 'string' ? attachment.data.trim() : '';
    const attachMime = typeof attachment?.mimeType === 'string' ? attachment.mimeType.trim() : '';
    const attachName = typeof attachment?.name === 'string' ? attachment.name.trim().slice(0, 120) : '';
    const attachText = typeof attachment?.textContent === 'string' ? attachment.textContent.trim().slice(0, 16000) : '';

    if ((!message && !attachData && !attachText) || message.length > 8000) {
      res.status(400).json({ ok: false, error: 'Please enter a message (max 8,000 characters).' });
      return;
    }

    try {
      const modeInstruction =
        mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
          ? `Current task: Translate the user's text cleanly and naturally into ${targetLanguage}. Provide the translated text first, and only add a brief note if helpful.`
          : mode === 'summarize'
            ? 'Current task: Summarize the provided notes or document clearly into well-structured key bullet points, definitions, and takeaways.'
            : mode === 'study'
              ? 'Current task: Act as a patient ZACAST university/polytechnic tutor. Explain step-by-step from first principles, give practical Nigerian/real-life examples, show formulas or clean code where relevant, and end with a quick check-your-understanding takeaway.'
              : mode === 'quiz'
                ? 'Current task: Create a sharp, exam-focused practice quiz (5 questions mixing multiple choice and short answer based on the topic or attached notes, followed by a clear Answer Key with explanations).'
                : '';

      const systemInstruction = buildScopedAISystemInstruction({
        departmentName,
        programmeLevel,
        userName,
        appContext,
        extraInstructions: [
          '- You may use *bold* for key headings and _italic_ for emphasis when helpful.',
          modeInstruction,
        ],
      });

      const historyItems = rawHistory
        .slice(-12)
        .filter(
          (item: { role?: unknown; text?: unknown }) =>
            item &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.text === 'string' &&
            item.text.trim().length > 0
        ) as Array<{ role: 'user' | 'assistant'; text: string }>;

      const promptBase =
        mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
          ? `Translate this into ${targetLanguage}:\n\n${message}`
          : message || (attachName ? `Please analyze and explain the attached file (${attachName}).` : 'Please analyze this attachment.');

      const userPrompt = attachText
        ? `${promptBase}\n\n[Attached File: ${attachName || 'notes.txt'}]\n${attachText}`
        : promptBase;

      // Build stateless Interactions API multi-turn input blocks
      const currentContentBlocks: Array<Record<string, unknown>> = [];
      if (attachData && attachMime) {
        const blockType = attachMime.startsWith('image/')
          ? 'image'
          : attachMime === 'application/pdf'
            ? 'document'
            : attachMime.startsWith('audio/')
              ? 'audio'
              : '';
        if (blockType) {
          currentContentBlocks.push({
            type: blockType,
            mime_type: attachMime,
            data: attachData,
          });
        }
      }
      currentContentBlocks.push({ type: 'text', text: userPrompt });

      const interactionInput =
        historyItems.length > 0
          ? [
              ...historyItems.map((h) => ({
                type: h.role === 'assistant' ? 'model_output' : 'user_input',
                content: [{ type: 'text', text: h.text.slice(0, 4000) }],
              })),
              { type: 'user_input', content: currentContentBlocks },
            ]
          : currentContentBlocks;

      const useDeepThinking = mode === 'study' || mode === 'quiz' || mode === 'summarize' || Boolean(attachData || attachText);
      let reply = '';
      let lastModelErr: unknown = null;

      // 1. Primary: Gemini 3.5 Flash Lite via Interactions API (~0.6-1.7s, reliable) -> Gemini 4 Hydrogen fallback
      for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
        try {
          const interaction = await Promise.race([
            (liveAi as unknown as {
              interactions: {
                create: (params: Record<string, unknown>) => Promise<{
                  output_text?: string;
                  steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
                }>;
              };
            }).interactions.create({
              model: modelName,
              input: interactionInput,
              system_instruction: systemInstruction,
              ...(useDeepThinking
                ? { generation_config: { thinking_level: modelName === 'gemini-4-hydrogen' ? 'low' : 'medium' } }
                : {}),
              store: false,
            }),
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('504 AI interaction timed out')), 18000)
            ),
          ]);

          reply = (
            interaction?.output_text ||
            (interaction?.steps || [])
              .filter((s) => s.type === 'model_output')
              .flatMap((s) => s.content || [])
              .filter((c) => c.type === 'text' && c.text)
              .map((c) => c.text)
              .join('')
          ).trim();
          if (reply) break;
        } catch (modelErr) {
          lastModelErr = modelErr;
          const errStr = modelErr instanceof Error ? modelErr.message : String(modelErr);
          const isRetryable =
            /NOT_FOUND|not found|404|503|504|429|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED|400|timed out/i.test(
              errStr
            );
          if (!isRetryable) break;
        }
      }

      // 2. Fallback via generateContent if Interactions API fails transiently
      if (!reply) {
        const fallbackParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
        if (attachData && attachMime) {
          fallbackParts.push({ inlineData: { mimeType: attachMime, data: attachData } });
        }
        fallbackParts.push({ text: userPrompt });

        const historyContents = historyItems.map((item) => ({
          role: item.role === 'assistant' ? ('model' as const) : ('user' as const),
          parts: [{ text: item.text.slice(0, 4000) }],
        }));

        for (const modelName of ['gemini-3.5-flash-lite', 'gemini-4-hydrogen']) {
          try {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 18000);
            const response = await ai.models.generateContent({
              model: modelName,
              contents: [...historyContents, { role: 'user', parts: fallbackParts }],
              config: {
                systemInstruction,
                abortSignal: ac.signal,
                ...(useDeepThinking
                  ? { thinkingConfig: { thinkingLevel: modelName === 'gemini-4-hydrogen' ? ThinkingLevel.LOW : ThinkingLevel.MEDIUM } }
                  : {}),
              },
            });
            clearTimeout(timer);
            reply = (response.text || '').trim();
            if (reply) break;
          } catch (modelErr) {
            lastModelErr = modelErr;
          }
        }
      }

      if (!reply) {
        if (lastModelErr) throw lastModelErr;
        res.status(502).json({ ok: false, error: 'ZACAST AI returned an empty response. Please try again.' });
        return;
      }

      res.json({ ok: true, reply });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach ZACAST AI right now.';
      const status = msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')
        ? 403
        : msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : 500;
      res.status(status).json({ ok: false, error: msg });
    }
  });

  // Server-side ZACAST AI Text-to-Speech (gemini-3.8-flash-lite-tts)
  app.options('/api/ai/tts', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
  });

  app.post('/api/ai/tts', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`ai-tts:${clientIp}`, 30, 60_000)) {
      res.status(429).json({ ok: false, error: 'Too many voice requests. Please wait a minute.' });
      return;
    }

    const text = String(req.body?.text ?? '').trim();
    const voiceName = normalizeAiVoice(req.body?.voiceName);
    if (!text) {
      res.status(400).json({ ok: false, error: 'Text is required for speech playback.' });
      return;
    }

    try {
      const audio = await synthesizeZacastSpeech(text, voiceName);
      if (!audio) {
        res.status(503).json({ ok: false, error: 'Voice synthesis is unavailable right now.' });
        return;
      }
      res.json({ ok: true, audioBase64: audio.audioBase64, mimeType: audio.mimeType });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate ZACAST AI voice.';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  // Server-side ZACAST AI Voice Turn (Transcribe -> Reply -> TTS)
  app.options('/api/ai/voice-turn', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
  });

  app.post('/api/ai/voice-turn', express.json({ limit: '15mb' }), async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`ai-voice:${clientIp}`, 25, 60_000)) {
      res.status(429).json({ ok: false, error: 'Too many voice turns. Please wait a minute.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured yet on the server.',
      });
      return;
    }

    const audioBase64 = String(req.body?.audioBase64 ?? '').trim();
    const mimeType = String(req.body?.mimeType ?? 'audio/webm').trim();
    const voiceName = normalizeAiVoice(req.body?.voiceName);
    const departmentName = String(req.body?.departmentName ?? 'Computer Science').trim();
    const programmeLevel = String(req.body?.programmeLevel ?? '').trim();
    const userName = String(req.body?.userName ?? '').trim();
    const appContext = String(req.body?.appContext ?? '').trim();
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!audioBase64) {
      res.status(400).json({ ok: false, error: 'Audio recording is required.' });
      return;
    }

    try {
      let transcript = '';
      const liveAi = getLiveGeminiClient();
      if (liveAi) {
        try {
          const interaction = await (liveAi as unknown as {
            interactions: {
              create: (params: Record<string, unknown>) => Promise<{ output_text?: string }>;
            };
          }).interactions.create({
            model: 'gemini-3.5-transcribe',
            input: [
              { type: 'audio', data: audioBase64, mime_type: mimeType },
              {
                type: 'text',
                text: 'Transcribe this speech accurately in its original language (Hausa, English, Arabic, French, or Nigerian Pidgin). Return only the spoken words.',
              },
            ],
            store: false,
          });
          transcript = (interaction?.output_text || '').trim();
        } catch (err) {
          console.warn('[ZACAST Transcribe 3.5]', err instanceof Error ? err.message : err);
        }
      }

      if (!transcript) {
        const transRes = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: [
            {
              role: 'user',
              parts: [
                { inlineData: { mimeType, data: audioBase64 } },
                {
                  text: 'Transcribe this speech accurately in its original language (Hausa, English, Arabic, French, or Nigerian Pidgin). Return only the spoken words.',
                },
              ],
            },
          ],
        });
        transcript = (transRes.text || '').trim();
      }

      if (!transcript) {
        res.status(422).json({ ok: false, error: 'Could not hear clear speech. Please try speaking again.' });
        return;
      }

      const historyContents = rawHistory
        .slice(-8)
        .filter(
          (item: { role?: unknown; text?: unknown }) =>
            item &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.text === 'string' &&
            item.text.trim().length > 0
        )
        .map((item: { role: 'user' | 'assistant'; text: string }) => ({
          role: item.role === 'assistant' ? ('model' as const) : ('user' as const),
          parts: [{ text: item.text.slice(0, 3000) }],
        }));

      const voiceSystemInstruction = buildScopedAISystemInstruction({
        departmentName,
        programmeLevel,
        userName,
        appContext,
        extraInstructions: [
          '- You are currently in a live voice conversation. Keep your spoken response warm, natural, helpful, and concise (2 to 5 sentences unless asked for detail), without markdown symbols.',
        ],
      });

      let reply = '';
      for (const modelName of ['gemini-4-hydrogen', 'gemini-3.5-flash-lite']) {
        try {
          const chatRes = await ai.models.generateContent({
            model: modelName,
            contents: [...historyContents, { role: 'user', parts: [{ text: transcript }] }],
            config: {
              systemInstruction: voiceSystemInstruction,
              ...(modelName === 'gemini-4-hydrogen'
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          });
          reply = (chatRes.text || '').trim();
          if (reply) break;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isRetryable =
            /NOT_FOUND|not found|404|503|429|UNAVAILABLE|high demand|overloaded|RESOURCE_EXHAUSTED/i.test(
              msg
            );
          if (!isRetryable) {
            throw err;
          }
        }
      }

      if (!reply) {
        res.status(502).json({ ok: false, error: 'ZACAST AI could not generate a reply.' });
        return;
      }

      let audioPayload: { audioBase64: string; mimeType: string } | null = null;
      try {
        audioPayload = await synthesizeZacastSpeech(reply, voiceName);
      } catch {
        // Non-fatal: client falls back to browser speech synthesis if TTS is rate-limited
      }

      res.json({
        ok: true,
        transcript,
        reply,
        audioBase64: audioPayload?.audioBase64 ?? null,
        mimeType: audioPayload?.mimeType ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice turn failed.';
      res.status(500).json({ ok: false, error: msg });
    }
  });

  // Trusted server-side identity resolution (Admission Number OR Full Name -> Auth email handle)
  app.post('/api/auth/resolve-identity', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(clientIp)) {
      res.status(429).json({ ok: false, error: 'Too many sign-in attempts. Please wait a minute and retry.' });
      return;
    }

    const identifier = String(req.body?.identifier ?? '').trim();
    if (identifier.length < 2) {
      res.status(400).json({ ok: false, error: 'Enter your admission number or full name.' });
      return;
    }

    try {
      // 1. If server has SUPABASE_SERVICE_ROLE_KEY configured, resolve directly via Supabase Admin
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (serviceKey && !serviceKey.startsWith('YOUR_')) {
        const admin = createClient(SUPABASE_URL, serviceKey);
        const normAdm = identifier.replace(/\s+/g, '').toLowerCase();
        const { data: admMatches, error: admErr } = await admin
          .from('profiles')
          .select('id, account_status')
          .eq('admission_number_normalized', normAdm)
          .limit(1);
        if (admErr) throw admErr;

        let target = admMatches?.[0] ?? null;
        if (!target) {
          const { data: nameMatches, error: nameErr } = await admin
            .from('profiles')
            .select('id, account_status')
            .ilike('full_name', identifier)
            .limit(2);
          if (nameErr) throw nameErr;
          if (!nameMatches || nameMatches.length === 0) {
            res.status(404).json({ ok: false, error: 'No account found for that admission number or full name.' });
            return;
          }
          if (nameMatches.length > 1) {
            res.status(409).json({
              ok: false,
              ambiguous: true,
              error: 'Multiple accounts share this full name. Please sign in using your unique admission number.',
            });
            return;
          }
          target = nameMatches[0];
        }

        const { data: userData, error: userErr } = await admin.auth.admin.getUserById(target.id);
        if (userErr || !userData?.user?.email) {
          res.status(404).json({ ok: false, error: 'Account sign-in handle unavailable.' });
          return;
        }
        res.json({ ok: true, email: userData.user.email, account_status: target.account_status });
        return;
      }

      // 2. Otherwise call deployed Supabase Edge Function `resolve-login-identity`
      const edgeRes = await fetch(`${SUPABASE_URL}/functions/v1/resolve-login-identity`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_PUBLISHABLE_KEY,
          Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
        },
        body: JSON.stringify({ identifier }),
      });

      if (edgeRes.status !== 404) {
        const edgeBody = await edgeRes.json().catch(() => null);
        if (edgeBody && typeof edgeBody.ok === 'boolean') {
          res.status(edgeRes.status).json(edgeBody);
          return;
        }
      }

      // 3. Fallback to SECURITY DEFINER Postgres RPC `resolve_login_handle`
      const anonClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
      const { data: rpcData, error: rpcErr } = await anonClient.rpc('resolve_login_handle', {
        p_identifier: identifier,
      });

      if (rpcErr) {
        res.status(503).json({
          ok: false,
          error:
            'Database schema or Edge Function is not yet applied on Supabase. Please run migrations 001 and 002 in Supabase SQL Editor.',
          details: rpcErr.message,
        });
        return;
      }

      res.status(rpcData?.ok ? 200 : rpcData?.ambiguous ? 409 : 404).json(rpcData);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to resolve sign-in identity.',
      });
    }
  });

  // Super Admin-only Full Source Code ZIP archive management
  const SOURCE_ARCHIVE_DIR = path.resolve(__dirname, '.private_archives');
  const SOURCE_ARCHIVE_FILENAME = 'zacast-student-connect-source.zip';
  const SOURCE_ARCHIVE_PATH = path.join(SOURCE_ARCHIVE_DIR, SOURCE_ARCHIVE_FILENAME);
  const SOURCE_ARCHIVE_META_PATH = path.join(SOURCE_ARCHIVE_DIR, 'meta.json');

  interface SourceArchiveMeta {
    fileName: string;
    sizeBytes: number;
    fileCount: number;
    createdAt: string;
    checksumSha256: string;
  }

  function readSourceArchiveMeta(): SourceArchiveMeta | null {
    try {
      if (!fs.existsSync(SOURCE_ARCHIVE_PATH) || !fs.existsSync(SOURCE_ARCHIVE_META_PATH)) {
        return null;
      }
      const stat = fs.statSync(SOURCE_ARCHIVE_PATH);
      const parsed = JSON.parse(fs.readFileSync(SOURCE_ARCHIVE_META_PATH, 'utf8')) as Partial<SourceArchiveMeta>;
      return {
        fileName: SOURCE_ARCHIVE_FILENAME,
        sizeBytes: stat.size,
        fileCount: Number(parsed.fileCount || 0),
        createdAt: String(parsed.createdAt || stat.mtime.toISOString()),
        checksumSha256: String(parsed.checksumSha256 || ''),
      };
    } catch {
      return null;
    }
  }

  async function buildSourceZipArchive(): Promise<SourceArchiveMeta> {
    fs.mkdirSync(SOURCE_ARCHIVE_DIR, { recursive: true });
    const tmpZipPath = `${SOURCE_ARCHIVE_PATH}.tmp`;
    const pyScript = [
      'import os, sys, json, zipfile, hashlib',
      'root = os.path.abspath(sys.argv[1])',
      'out_zip = os.path.abspath(sys.argv[2])',
      'skip_dirs = {"node_modules", "dist", ".git", ".aistudio", ".private_archives", "coverage", ".gradle", "build"}',
      'skip_rel_prefixes = ("android/app/build", "android/build", "android/.gradle", "public/assets/aistudio")',
      'skip_exts = {".zip", ".jks", ".keystore", ".log", ".pem", ".key"}',
      'skip_names = {"local.properties", "keystore.properties", ".DS_Store", "google-services.json"}',
      'count = 0',
      'with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:',
      '    for dirpath, dirnames, filenames in os.walk(root):',
      '        rel_dir = os.path.relpath(dirpath, root).replace("\\\\", "/")',
      '        if rel_dir == ".": rel_dir = ""',
      '        dirnames[:] = [d for d in sorted(dirnames) if d not in skip_dirs and not any((f"{rel_dir}/{d}".lstrip("/")).startswith(p) for p in skip_rel_prefixes)]',
      '        for fname in sorted(filenames):',
      '            if fname in skip_names: continue',
      '            if fname.startswith(".env") and fname != ".env.example": continue',
      '            if os.path.splitext(fname)[1].lower() in skip_exts: continue',
      '            full_path = os.path.join(dirpath, fname)',
      '            if os.path.islink(full_path): continue',
      '            arcname = f"zacast-student-connect/{rel_dir}/{fname}".replace("//", "/") if rel_dir else f"zacast-student-connect/{fname}"',
      '            zf.write(full_path, arcname)',
      '            count += 1',
      'h = hashlib.sha256()',
      'with open(out_zip, "rb") as f:',
      '    for chunk in iter(lambda: f.read(65536), b""):',
      '        h.update(chunk)',
      'print(json.dumps({"fileCount": count, "checksumSha256": h.hexdigest(), "sizeBytes": os.path.getsize(out_zip)}))',
    ].join('\n');

    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, __dirname, tmpZipPath], {
        timeout: 60_000,
        maxBuffer: 2 * 1024 * 1024,
      });
      const result = JSON.parse(stdout.trim()) as {
        fileCount: number;
        checksumSha256: string;
        sizeBytes: number;
      };
      fs.renameSync(tmpZipPath, SOURCE_ARCHIVE_PATH);
      const meta: SourceArchiveMeta = {
        fileName: SOURCE_ARCHIVE_FILENAME,
        sizeBytes: result.sizeBytes,
        fileCount: result.fileCount,
        createdAt: new Date().toISOString(),
        checksumSha256: result.checksumSha256,
      };
      fs.writeFileSync(SOURCE_ARCHIVE_META_PATH, JSON.stringify(meta, null, 2), 'utf8');
      return meta;
    } catch (err) {
      try {
        if (fs.existsSync(tmpZipPath)) fs.unlinkSync(tmpZipPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  }

  async function requireSuperAdminAuth(
    req: express.Request,
    res: express.Response
  ): Promise<{ userId: string } | null> {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ ok: false, error: 'Authentication required. Please sign in as Super Admin.' });
      return null;
    }

    try {
      const userClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser(token);
      if (userErr || !userData?.user?.id) {
        res.status(401).json({ ok: false, error: 'Invalid or expired session token.' });
        return null;
      }

      const { data: roleRow, error: roleErr } = await userClient
        .from('user_roles')
        .select('role')
        .eq('user_id', userData.user.id)
        .eq('role', 'super_admin')
        .maybeSingle();

      if (roleErr || !roleRow) {
        res.status(403).json({
          ok: false,
          error: 'Forbidden: Only verified Super Admins can access the source code ZIP archive.',
        });
        return null;
      }

      return { userId: userData.user.id };
    } catch {
      res.status(401).json({ ok: false, error: 'Unable to verify Super Admin authorization.' });
      return null;
    }
  }

  function applyArchiveCorsHeaders(res: express.Response) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Cache-Control', 'no-store');
  }

  app.options('/api/admin/source-archive*', (_req, res) => {
    applyArchiveCorsHeaders(res);
    res.status(204).end();
  });

  app.get('/api/admin/source-archive', async (req, res) => {
    applyArchiveCorsHeaders(res);
    const auth = await requireSuperAdminAuth(req, res);
    if (!auth) return;
    const meta = readSourceArchiveMeta();
    res.json({ ok: true, exists: Boolean(meta), archive: meta });
  });

  app.post('/api/admin/source-archive/generate', async (req, res) => {
    applyArchiveCorsHeaders(res);
    const auth = await requireSuperAdminAuth(req, res);
    if (!auth) return;
    try {
      const meta = await buildSourceZipArchive();
      res.json({ ok: true, exists: true, archive: meta });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to build source code ZIP archive.',
      });
    }
  });

  app.get('/api/admin/source-archive/download', async (req, res) => {
    applyArchiveCorsHeaders(res);
    const auth = await requireSuperAdminAuth(req, res);
    if (!auth) return;
    const meta = readSourceArchiveMeta();
    if (!meta || !fs.existsSync(SOURCE_ARCHIVE_PATH)) {
      res.status(404).json({ ok: false, error: 'No source code ZIP archive is currently stored.' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${SOURCE_ARCHIVE_FILENAME}"`);
    res.setHeader('Content-Length', String(meta.sizeBytes));
    const stream = fs.createReadStream(SOURCE_ARCHIVE_PATH);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Failed to stream archive file.' });
      }
    });
    stream.pipe(res);
  });

  app.delete('/api/admin/source-archive', async (req, res) => {
    applyArchiveCorsHeaders(res);
    const auth = await requireSuperAdminAuth(req, res);
    if (!auth) return;
    try {
      if (fs.existsSync(SOURCE_ARCHIVE_PATH)) fs.unlinkSync(SOURCE_ARCHIVE_PATH);
      if (fs.existsSync(SOURCE_ARCHIVE_META_PATH)) fs.unlinkSync(SOURCE_ARCHIVE_META_PATH);
      res.json({ ok: true, deleted: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to delete source code ZIP archive.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';

    // When HMR is disabled in AI Studio / Cloud Run preview, Vite 8 middlewareMode
    // still serves /@vite/client pointing at port 24678 unless intercepted.
    if (hmrDisabled) {
      app.get('/@vite/client', (_req, res) => {
        res.type('application/javascript').send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll(\`link[rel="stylesheet"][data-vite-dev-id="\${CSS.escape(id)}"]\`).forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptDeps() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (url[0] !== '.' && url[0] !== '/') return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return \`\${pathname}?\${queryToInject}\${search ? '&' + search.slice(1) : ''}\${hash || ''}\`;
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const liveWss = new WebSocketServer({ noServer: true });
  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (parsedUrl.pathname !== '/api/ai/live') {
        return;
      }
      liveWss.handleUpgrade(request, socket, head, (ws) => {
        liveWss.emit('connection', ws, request, parsedUrl);
      });
    } catch {
      socket.destroy();
    }
  });

  liveWss.on('connection', async (clientWs: WebSocket, _request: http.IncomingMessage, parsedUrl?: URL) => {
    const liveAi = getLiveGeminiClient();
    if (!liveAi) {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'error', message: 'GEMINI_API_KEY is not configured on the server.' }));
      }
      clientWs.close();
      return;
    }

    const voiceName = normalizeAiVoice(parsedUrl?.searchParams.get('voice'));
    const initialUserName = String(parsedUrl?.searchParams.get('userName') ?? '').trim();
    const initialDeptName = String(parsedUrl?.searchParams.get('departmentName') ?? 'Computer Science').trim();
    const initialProgLevel = String(parsedUrl?.searchParams.get('programmeLevel') ?? '').trim();
    let geminiSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let clientClosed = false;

    const sendToClient = (payload: Record<string, unknown>) => {
      if (!clientClosed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      geminiSession = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
          systemInstruction: buildScopedAISystemInstruction({
            departmentName: initialDeptName,
            programmeLevel: initialProgLevel,
            userName: initialUserName,
            extraInstructions: [
              '- You are speaking in a real-time Gemini-style voice conversation. Speak naturally, warmly, and concisely in whichever language the user speaks (Hausa, English, Arabic, French, or Pidgin).',
            ],
          }),
        },
        callbacks: {
          onopen: () => {
            sendToClient({ type: 'ready', voiceName });
          },
          onmessage: (message: LiveServerMessage) => {
            const content = message.serverContent;
            if (content?.interrupted) {
              sendToClient({ type: 'interrupted' });
            }
            if (content?.inputTranscription?.text) {
              sendToClient({ type: 'inputTranscript', text: content.inputTranscription.text });
            }
            if (content?.outputTranscription?.text) {
              sendToClient({ type: 'outputTranscript', text: content.outputTranscription.text });
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                sendToClient({
                  type: 'audio',
                  data: part.inlineData.data,
                  mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                });
              }
            }
            if (content?.turnComplete) {
              sendToClient({ type: 'turnComplete' });
            }
          },
          onerror: (err: unknown) => {
            const msg = err instanceof Error ? err.message : 'Gemini Live connection error.';
            sendToClient({ type: 'error', message: msg });
          },
          onclose: () => {
            sendToClient({ type: 'closed' });
            if (!clientClosed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.close();
            }
          },
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not open Gemini Live voice session.';
      sendToClient({ type: 'error', message: msg });
      clientWs.close();
      return;
    }

    clientWs.on('message', (raw) => {
      if (!geminiSession) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: string;
          audio?: string;
          text?: string;
          userName?: string;
          appContext?: string;
        };
        const audioData = msg.data || msg.audio;
        if ((msg.type === 'audio' || (!msg.type && audioData)) && audioData) {
          geminiSession.sendRealtimeInput({
            audio: { data: audioData, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'audioStreamEnd') {
          geminiSession.sendRealtimeInput({ audioStreamEnd: true });
        } else if (msg.type === 'context' && typeof geminiSession.sendContextUpdate === 'function') {
          geminiSession.sendContextUpdate({
            systemInstruction: buildScopedAISystemInstruction({
              departmentName: initialDeptName,
              programmeLevel: initialProgLevel,
              userName: msg.userName || initialUserName,
              appContext: msg.appContext || '',
              extraInstructions: [
                '- You are speaking in a real-time Gemini-style voice conversation. Speak naturally, warmly, and concisely in whichever language the user speaks (Hausa, English, Arabic, French, or Pidgin).',
              ],
            }),
          });
        } else if (msg.type === 'text' && msg.text) {
          geminiSession.sendClientContent({
            turns: [{ role: 'user', parts: [{ text: msg.text }] }],
            turnComplete: true,
          });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    const cleanupSession = () => {
      if (clientClosed) return;
      clientClosed = true;
      try {
        geminiSession?.close();
      } catch {
        // Ignore close error
      }
      geminiSession = null;
    };

    clientWs.on('close', cleanupSession);
    clientWs.on('error', cleanupSession);
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ZACAST STUDENT CONNECT server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer();
