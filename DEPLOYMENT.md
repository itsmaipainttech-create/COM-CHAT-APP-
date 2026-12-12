# ZACAST CS CONNECT — Deployment & Setup Guide

## 1. Supabase Database Setup (Required)
Run the two SQL migration files in order inside **Supabase Dashboard → SQL Editor**:
1. `supabase/migrations/001_initial_schema.sql` (base tables, RLS policies, storage buckets, Realtime publication)
2. `supabase/migrations/002_zacast_extensions.sql` (user preferences, status audience privacy, message deletions/dedup, group join requests, audit logs, notification triggers, and `resolve_login_handle` RPC)

### Appointing the First Super Admin
1. Register your own account in the app first.
2. Copy your UUID from **Supabase Dashboard → Authentication → Users**.
3. Run in Supabase SQL Editor:
```sql
insert into public.user_roles(user_id, role)
values ('YOUR-AUTH-USER-UUID', 'super_admin')
on conflict (user_id, role) do nothing;
```

## 2. Supabase Edge Functions & Secrets
Deploy the two Edge Functions with the Supabase CLI:
```bash
supabase functions deploy resolve-login-identity --no-verify-jwt
supabase functions deploy send-push
```
Set server-side secrets (never place these in client code or GitHub):
```bash
supabase secrets set VAPID_PUBLIC_KEY="YOUR_VAPID_PUBLIC_KEY"
supabase secrets set VAPID_PRIVATE_KEY="YOUR_VAPID_PRIVATE_KEY"
supabase secrets set VAPID_SUBJECT="mailto:admin@zacast.edu.ng"
supabase secrets set FCM_PROJECT_ID="YOUR_FIREBASE_PROJECT_ID"
supabase secrets set FCM_SERVICE_ACCOUNT_JSON='{"type":"service_account",...}'
```

## 3. Environment Variables
Copy `.env.example` to `.env` for local or hosting deployment. Never commit `.env` or private keys:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_VAPID_PUBLIC_KEY` (optional, enables Web Push subscription in PWA)
- `VITE_STUN_URL` / `VITE_TURN_URL` / `VITE_TURN_USERNAME` / `VITE_TURN_CREDENTIAL` (WebRTC calling)
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only for Express `/api/auth/resolve-identity`)

## 4. Native Android Signing Key Ownership (APK & Play Store AAB)
Keep your private `.jks` keystore out of GitHub! Generate your own release keystore locally:
```bash
keytool -genkey -v -keystore zacast-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias zacast
```
To let GitHub Actions automatically sign release APKs and Play Store AABs, add these **Repository Secrets** in GitHub (**Settings → Secrets and variables → Actions**):
- `ANDROID_KEYSTORE_BASE64`: output of `base64 -w 0 zacast-release.jks`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
- `GOOGLE_SERVICES_JSON_BASE64`: (optional) base64-encoded `google-services.json` from Firebase Console for Android FCM push notifications.

## 5. PWA HTTPS Hosting
Deploy `dist/` (or run `npm start` for full-stack Node + Express + Vite) on any HTTPS host (Cloud Run, Vercel, Netlify, Render, or Railway). HTTPS is required for Service Workers, Web Push, and WebRTC camera/microphone access.
