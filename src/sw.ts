/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST || []);

// Cache Google Fonts stylesheets and font files
registerRoute(
  ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'zacast-fonts-cache',
    plugins: [new ExpirationPlugin({ maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 365 })],
  })
);

// App shell navigation fallback
registerRoute(
  ({ request }) => request.mode === 'navigate',
  new NetworkFirst({
    cacheName: 'zacast-pages-cache',
    networkTimeoutSeconds: 4,
  })
);

// Web Push Event Listener
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload: { title?: string; body?: string; url?: string; tag?: string } = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: 'ZACAST STUDENT CONNECT', body: event.data.text() };
  }

  const iconUrl = new URL('pwa-192x192.png', self.registration.scope).href;
  const fallbackUrl = new URL('./', self.registration.scope).href;
  const title = payload.title || 'ZACAST STUDENT CONNECT';
  const options: NotificationOptions = {
    body: payload.body || 'You have a new update.',
    icon: iconUrl,
    badge: iconUrl,
    tag: payload.tag || 'zacast-notification',
    data: { url: payload.url || fallbackUrl },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Notification Click Deep Link
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const fallbackUrl = new URL('./', self.registration.scope).href;
  const targetUrl = (event.notification.data as { url?: string } | undefined)?.url || fallbackUrl;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.postMessage({ type: 'NOTIFICATION_DEEP_LINK', url: targetUrl });
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    })
  );
});
