import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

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

// Simple in-memory rate limiter for identity resolution & AI chat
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

async function createServer() {
  const app = express();
  const httpServer = http.createServer(app);
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: 'ZACAST CS CONNECT',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/push/config', (_req, res) => {
    res.json({
      vapidConfigured: Boolean(process.env.VITE_VAPID_PUBLIC_KEY),
      fcmConfigured: Boolean(process.env.FCM_PROJECT_ID),
    });
  });

  // Server-side ZACAST AI Assistant (Meta AI-style Q&A, study help, & translation)
  app.post('/api/ai/chat', async (req, res) => {
    const clientIp = req.ip || 'unknown';
    if (!checkRateLimit(`ai:${clientIp}`, 30, 60_000)) {
      res.status(429).json({ ok: false, error: 'Too many AI requests. Please wait a minute and try again.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        error: 'GEMINI_API_KEY is not configured yet. Add GEMINI_API_KEY in Settings > Secrets to activate ZACAST AI.',
      });
      return;
    }

    const message = String(req.body?.message ?? '').trim();
    const mode = String(req.body?.mode ?? 'chat');
    const targetLanguage = String(req.body?.targetLanguage ?? 'Auto').trim();
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!message || message.length > 6000) {
      res.status(400).json({ ok: false, error: 'Please enter a message (max 6,000 characters).' });
      return;
    }

    try {
      const systemInstruction = [
        'You are ZACAST AI, an intelligent, friendly academic and communication assistant built into ZACAST CS CONNECT for Computer Science Department (ND 2) students and lecturers at Zamfara College of Arts, Science and Technology (ZACAST).',
        'Capabilities:',
        '- Answer questions clearly and concisely in English, Hausa, Arabic, French, or whatever language the user writes in.',
        '- Translate text accurately between Hausa, English, Arabic, French, Yoruba, Igbo, and Nigerian Pidgin while preserving tone and meaning.',
        '- Help ND 2 Computer Science students understand programming, algorithms, databases, networking, and assignments, and summarize lecture notes cleanly.',
        '- You may use *bold* for key headings and _italic_ for emphasis when helpful.',
        mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
          ? `Current task: Translate the user's text cleanly and naturally into ${targetLanguage}. Provide the translated text first, and only add a brief note if helpful.`
          : mode === 'summarize'
            ? 'Current task: Summarize the provided text clearly into key bullet points.'
            : '',
      ]
        .filter(Boolean)
        .join('\n');

      const historyContents = rawHistory
        .slice(-10)
        .filter(
          (item: { role?: unknown; text?: unknown }) =>
            item &&
            (item.role === 'user' || item.role === 'assistant') &&
            typeof item.text === 'string' &&
            item.text.trim().length > 0
        )
        .map((item: { role: 'user' | 'assistant'; text: string }) => ({
          role: item.role === 'assistant' ? ('model' as const) : ('user' as const),
          parts: [{ text: item.text.slice(0, 4000) }],
        }));

      const userPrompt =
        mode === 'translate' && targetLanguage && targetLanguage !== 'Auto'
          ? `Translate this into ${targetLanguage}:\n\n${message}`
          : message;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [...historyContents, { role: 'user', parts: [{ text: userPrompt }] }],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const reply = (response.text || '').trim();
      if (!reply) {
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

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ZACAST CS CONNECT server listening on http://0.0.0.0:${PORT}`);
  });
}

createServer();
