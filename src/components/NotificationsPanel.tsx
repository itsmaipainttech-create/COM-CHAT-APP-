import React, { useEffect, useState } from 'react';
import { Bell, BellRing, CheckCheck, Info } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { formatTimeShort, supabase, VAPID_PUBLIC_KEY } from '../lib/supabase';
import type { NotificationRecord, Profile } from '../types/database';

interface NotificationsPanelProps {
  currentUser: Profile;
  notifications: NotificationRecord[];
  onRefresh: () => void;
  onNavigateEntity: (notif: NotificationRecord) => void;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export const NotificationsPanel: React.FC<NotificationsPanelProps> = ({
  currentUser,
  notifications,
  onRefresh,
  onNavigateEntity,
}) => {
  const [pushStatus, setPushStatus] = useState<string>('Checking device push status...');
  const [subscribing, setSubscribing] = useState(false);

  const isNative = Capacitor.isNativePlatform();
  const isWebPushSupported =
    typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;

  useEffect(() => {
    if (isNative) {
      setPushStatus('Android native app detected. Tap Enable Push to register FCM device token.');
      return;
    }
    if (!isWebPushSupported) {
      setPushStatus('Web Push is not supported in this browser. Install the PWA or Android APK.');
      return;
    }
    if (Notification.permission === 'granted') {
      setPushStatus(
        VAPID_PUBLIC_KEY
          ? 'Browser push notifications are enabled.'
          : 'Browser permission granted. Set VITE_VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY on Supabase Edge Function for background Web Push.'
      );
    } else if (Notification.permission === 'denied') {
      setPushStatus('Notification permission is blocked in browser/OS settings.');
    } else {
      setPushStatus('Tap Enable Push Notifications to receive background alerts.');
    }
  }, [isNative, isWebPushSupported]);

  const handleEnablePush = async () => {
    setSubscribing(true);
    try {
      if (isNative) {
        const { PushNotifications } = await import('@capacitor/push-notifications');
        const perm = await PushNotifications.requestPermissions();
        if (perm.receive !== 'granted') {
          setPushStatus('Android notification permission was denied.');
          return;
        }
        await PushNotifications.removeAllListeners();
        await PushNotifications.addListener('registration', async (token) => {
          const { data: existingDev } = await supabase
            .from('devices')
            .select('id')
            .eq('user_id', currentUser.id)
            .eq('platform', 'android')
            .maybeSingle();

          if (existingDev?.id) {
            await supabase
              .from('devices')
              .update({
                push_token: token.value,
                last_active_at: new Date().toISOString(),
              })
              .eq('id', existingDev.id);
          } else {
            await supabase.from('devices').insert({
              user_id: currentUser.id,
              device_name: 'Android Device',
              platform: 'android',
              app_type: 'native',
              push_token: token.value,
              last_active_at: new Date().toISOString(),
            });
          }
          setPushStatus('Android FCM push token registered.');
        });
        await PushNotifications.register();
        return;
      }

      if (!isWebPushSupported) {
        setPushStatus('This browser does not support Web Push subscriptions.');
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setPushStatus('Permission was not granted.');
        return;
      }

      if (!VAPID_PUBLIC_KEY) {
        setPushStatus(
          'Notification permission granted. Configure VITE_VAPID_PUBLIC_KEY and Supabase VAPID_PRIVATE_KEY secret to activate background Web Push.'
        );
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });

      const json = sub.toJSON();
      if (json.endpoint && json.keys?.p256dh && json.keys?.auth) {
        await supabase.from('push_subscriptions').upsert(
          {
            user_id: currentUser.id,
            endpoint: json.endpoint,
            p256dh: json.keys.p256dh,
            auth_secret: json.keys.auth,
            user_agent: navigator.userAgent,
            is_active: true,
          },
          { onConflict: 'endpoint' }
        );
        setPushStatus('Web Push subscription saved and active!');
      }
    } catch (err) {
      setPushStatus(err instanceof Error ? err.message : 'Unable to register push subscription.');
    } finally {
      setSubscribing(false);
    }
  };

  const markAllRead = async () => {
    await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('recipient_id', currentUser.id)
      .eq('is_read', false);
    onRefresh();
  };

  const handleTapNotification = async (n: NotificationRecord) => {
    if (!n.is_read) {
      await supabase
        .from('notifications')
        .update({ is_read: true, read_at: new Date().toISOString() })
        .eq('id', n.id);
      onRefresh();
    }
    onNavigateEntity(n);
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B111A] p-4 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#0B2348] dark:text-white">
              Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
            </h2>
            <p className="text-xs text-slate-500">Messages, group invites, documents, and announcements</p>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllRead()}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#087A45] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCheck className="w-4 h-4" /> Mark all read
            </button>
          )}
        </div>

        {/* Device Push Setup Card */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45] flex items-center justify-center shrink-0">
              <BellRing className="w-5 h-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-[#0B2348] dark:text-white">Device Push Notifications</p>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 flex items-start gap-1">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                <span>{pushStatus}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={subscribing}
            onClick={() => void handleEnablePush()}
            className="min-h-[40px] px-4 rounded-xl bg-[#0B2348] hover:bg-[#133468] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {subscribing ? 'Configuring...' : 'Enable Push'}
          </button>
        </div>

        {/* Activity Feed */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {notifications.length === 0 ? (
            <div className="p-10 text-center">
              <Bell className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No notifications yet</p>
              <p className="text-xs text-slate-500 mt-1">
                You will be notified about new messages, documents, and group updates.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {notifications.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => void handleTapNotification(n)}
                  className={`w-full px-4 py-3.5 flex items-start justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer ${
                    !n.is_read ? 'bg-[#E6F4EC]/50 dark:bg-emerald-950/20' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      {!n.is_read && <span className="w-2 h-2 rounded-full bg-[#087A45] shrink-0" />}
                      <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{n.title}</p>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2">{n.body}</p>
                  </div>
                  <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                    {formatTimeShort(n.created_at)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
