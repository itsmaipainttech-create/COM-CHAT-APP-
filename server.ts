import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://oprqtnzmufyhibapolxr.supabase.co';
const SUPABASE_PUBLISHABLE_KEY =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_o-xCBLbCx0GWF7UVMczi1A_2ogBsMvq';

// Simple in-memory rate limiter for identity resolution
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
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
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
