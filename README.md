# ZACAST CS CONNECT

Official communication platform for the **Computer Science Department, ND 2, Zamfara College of Arts, Science and Technology (ZACAST)** — built as both a **Progressive Web App (PWA)** and a **Native Android App (APK & AAB)** backed by **Supabase**.

## Features Implemented
- **Authentication & Profiles**: Sign in with unique Admission Number or Full Name + password (resolved securely via server/Edge Function), student registration with duplicate admission number prevention, password recovery, profile photo upload, online/last-seen privacy controls, and pending/active/suspended account states.
- **Roles & Administration**: Super Admin, Admin, Group Leader, and Member roles with audit trail, approval toggles, user suspension, and report moderation.
- **Private & Group Messaging**: Real-time Supabase messaging, replies, reactions, forwarding, editing, delete for self / everyone, attachments & voice notes (`chat-media` private bucket), unread counts, typing indicators, announcement-only groups, invite codes, and offline message queue with deduplication.
- **Status / Stories**: 24-hour expiring text, photo, and video statuses with audience privacy (`everyone`, `contacts`, `selected`), mute controls, viewers list, and reactions.
- **Department Documents Centre**: Dedicated Documents tab with search, category & format filters, pinned documents, realtime updates, private Storage signed URLs, and Admin upload/publish/delete controls.
- **Voice & Video Calls**: WebRTC peer-to-peer voice and video calling using Supabase Realtime signaling and STUN/TURN configuration, incoming call screen, and call history.
- **Notifications**: In-app notification centre + Web Push (VAPID) + Android FCM integration.
- **Offline Experience**: Custom dark offline screen with live connectivity Retry check and cached app shell.

## Direct GitHub Push & Downloading the APK / AAB / PWA

1. Push this entire project directly from AI Studio to your GitHub repository.
2. GitHub Actions (`.github/workflows/build-release.yml`) automatically runs on every push to `main`/`master`:
   - Runs TypeScript check (`npm run lint`), unit tests (`npm test`), and builds the PWA (`dist/`).
   - Syncs Capacitor Android (`npx cap sync android`) and builds:
     - `ZACAST-CS-CONNECT-installable.apk` (ready to install on Android phones)
     - `ZACAST-CS-CONNECT.aab` (Google Play Android App Bundle)
     - `ZACAST-CS-CONNECT-PWA-dist.zip` (static PWA bundle)
3. Open your GitHub repository → **Releases** (or **Actions → Artifacts**) to download the APK, AAB, and PWA bundle directly.

See [DEPLOYMENT.md](./DEPLOYMENT.md) for Supabase SQL migrations, Edge Function deployment, VAPID/FCM secrets, and Android Play Store signing key setup.
