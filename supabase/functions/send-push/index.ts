import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface PushRequestPayload {
  recipientIds: string[];
  title: string;
  body: string;
  url?: string;
  notificationType?: string;
  tag?: string;
}

async function getFcmAccessToken(serviceAccountJson: string): Promise<string | null> {
  if (!serviceAccountJson) return null;
  const sa = JSON.parse(serviceAccountJson);
  const now = Math.floor(Date.now() / 1000);
  const header = btoa(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const claim = btoa(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

  const pem = sa.private_key
    .replace('-----BEGIN PRIVATE KEY-----', '')
    .replace('-----END PRIVATE KEY-----', '')
    .replace(/\s+/g, '');
  const binaryKey = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    binaryKey,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cryptoKey, new TextEncoder().encode(`${header}.${claim}`));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(signature))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sigB64}`,
    }),
  });
  const tokenJson = await tokenRes.json();
  return tokenJson.access_token ?? null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authErr } = await callerClient.auth.getUser();
    if (authErr || !authData?.user) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = (await req.json()) as PushRequestPayload;
    const recipientIds = (payload.recipientIds || []).filter((id) => id && id !== authData.user.id);
    if (recipientIds.length === 0) {
      return new Response(JSON.stringify({ ok: true, webSent: 0, fcmSent: 0 }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Filter out blocked recipients
    const { data: blocks } = await admin
      .from('blocked_users')
      .select('blocker_id, blocked_id')
      .or(`blocker_id.eq.${authData.user.id},blocked_id.eq.${authData.user.id}`);

    const blockedSet = new Set<string>();
    for (const b of blocks ?? []) {
      blockedSet.add(b.blocker_id === authData.user.id ? b.blocked_id : b.blocker_id);
    }
    const allowedRecipients = recipientIds.filter((id) => !blockedSet.has(id));

    let webSent = 0;
    let fcmSent = 0;

    // 1. Web Push via VAPID
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY');
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY');
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@zacast.edu.ng';

    if (vapidPublic && vapidPrivate && allowedRecipients.length > 0) {
      webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);
      const { data: subs } = await admin
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth_secret')
        .in('user_id', allowedRecipients)
        .eq('is_active', true);

      for (const sub of subs ?? []) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth_secret },
            },
            JSON.stringify({
              title: payload.title,
              body: payload.body,
              url: payload.url || '/',
              tag: payload.tag || 'zacast-notification',
            })
          );
          webSent++;
        } catch (pushErr: unknown) {
          const status = (pushErr as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            await admin.from('push_subscriptions').update({ is_active: false }).eq('id', sub.id);
          }
        }
      }
    }

    // 2. Native Android FCM v1 Push
    const fcmProjectId = Deno.env.get('FCM_PROJECT_ID');
    const fcmSaJson = Deno.env.get('FCM_SERVICE_ACCOUNT_JSON');
    if (fcmProjectId && fcmSaJson && allowedRecipients.length > 0) {
      const accessToken = await getFcmAccessToken(fcmSaJson);
      if (accessToken) {
        const { data: devices } = await admin
          .from('devices')
          .select('id, push_token')
          .in('user_id', allowedRecipients)
          .eq('platform', 'android')
          .not('push_token', 'is', null);

        for (const dev of devices ?? []) {
          if (!dev.push_token) continue;
          const res = await fetch(`https://fcm.googleapis.com/v1/projects/${fcmProjectId}/messages:send`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: dev.push_token,
                notification: { title: payload.title, body: payload.body },
                data: { url: payload.url || '/', type: payload.notificationType || 'message' },
                android: {
                  priority: 'HIGH',
                  notification: { channel_id: 'zacast_messages', icon: 'ic_stat_zacast' },
                },
              },
            }),
          });
          if (res.ok) fcmSent++;
        }
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        webSent,
        fcmSent,
        vapidConfigured: Boolean(vapidPublic && vapidPrivate),
        fcmConfigured: Boolean(fcmProjectId && fcmSaJson),
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'Push dispatch failed' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
