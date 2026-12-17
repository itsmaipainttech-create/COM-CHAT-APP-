import React, { useEffect, useState } from 'react';
import {
  AtSign,
  Bell,
  BellRing,
  CheckCheck,
  FileText,
  Info,
  Megaphone,
  MessageSquare,
  Phone,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { motion } from 'motion/react';
import { formatTimeShort, supabase, VAPID_PUBLIC_KEY } from '../lib/supabase';
import { formatMessagePreview } from '../lib/pollCodec';
import { extractSupabaseErrorMessage } from '../lib/validation';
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
  const [pushStatus, setPushStatus] = useState<string>('Checking device alert status...');
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [subscribing, setSubscribing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const isNative = Capacitor.isNativePlatform();
  const isNotificationSupported = typeof window !== 'undefined' && 'Notification' in window;
  const isWebPushSupported =
    isNotificationSupported && 'serviceWorker' in navigator && 'PushManager' in window;

  useEffect(() => {
    if (isNative) {
      const saved = window.localStorage.getItem(`zacast_alerts_enabled:${currentUser.id}`) === '1';
      setAlertsEnabled(saved);
      setPushStatus(
        saved
          ? 'Android notifications are active on this device.'
          : 'Tap Enable Notifications to receive instant Android alerts.'
      );
      return;
    }

    if (!isNotificationSupported) {
      setAlertsEnabled(false);
      setPushStatus('Notifications are not supported in this browser. Install the PWA or Android APK.');
      return;
    }

    if (Notification.permission === 'granted') {
      window.localStorage.setItem(`zacast_alerts_enabled:${currentUser.id}`, '1');
      setAlertsEnabled(true);
      setPushStatus(
        VAPID_PUBLIC_KEY
          ? 'Push & live browser notifications are active on this device.'
          : 'Live notifications are active! You will receive instant alerts whenever the app is open.'
      );
    } else if (Notification.permission === 'denied') {
      setAlertsEnabled(false);
      setPushStatus('Notifications are blocked in your browser/phone settings. Allow them to receive alerts.');
    } else {
      setAlertsEnabled(false);
      setPushStatus('Tap Enable Notifications to turn on instant alerts for messages and updates.');
    }
  }, [currentUser.id, isNative, isNotificationSupported]);

  const sendTestNotification = async () => {
    setActionError(null);
    try {
      if (isNative) {
        setPushStatus('Android device alerts are ready!');
        return;
      }
      if (!isNotificationSupported || Notification.permission !== 'granted') {
        setActionError('Notification permission is not granted yet.');
        return;
      }
      const title = 'ZACAST CS CONNECT';
      const body = 'Notifications are active and working on your device.';
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          await reg.showNotification(title, {
            body,
            icon: `${import.meta.env.BASE_URL}zacast-logo.png`,
            tag: 'zacast-test-alert',
          });
          setPushStatus('Test notification sent!');
          return;
        }
      }
      new Notification(title, {
        body,
        icon: `${import.meta.env.BASE_URL}zacast-logo.png`,
      });
      setPushStatus('Test notification sent!');
    } catch (err) {
      setActionError(extractSupabaseErrorMessage(err, 'Unable to show test notification.'));
    }
  };

  const handleEnablePush = async () => {
    setSubscribing(true);
    setActionError(null);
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
          window.localStorage.setItem(`zacast_alerts_enabled:${currentUser.id}`, '1');
          setAlertsEnabled(true);
          setPushStatus('Android push notifications enabled and active!');
        });
        await PushNotifications.register();
        window.localStorage.setItem(`zacast_alerts_enabled:${currentUser.id}`, '1');
        setAlertsEnabled(true);
        return;
      }

      if (!isNotificationSupported) {
        setPushStatus('This browser does not support notifications.');
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setAlertsEnabled(false);
        setPushStatus('Permission was not granted.');
        return;
      }

      window.localStorage.setItem(`zacast_alerts_enabled:${currentUser.id}`, '1');
      setAlertsEnabled(true);

      if (!VAPID_PUBLIC_KEY || !isWebPushSupported) {
        setPushStatus(
          'Live notifications are now enabled! You will receive instant alerts for new messages and updates.'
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
        setPushStatus('Push & live browser notifications are active!');
      }
    } catch (err) {
      setPushStatus(extractSupabaseErrorMessage(err, 'Unable to configure notifications.'));
    } finally {
      setSubscribing(false);
    }
  };

  const markAllRead = async () => {
    setActionError(null);
    const { error } = await supabase
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('recipient_id', currentUser.id)
      .eq('is_read', false);
    if (error) {
      setActionError(extractSupabaseErrorMessage(error, 'Failed to mark notifications read.'));
      return;
    }
    onRefresh();
  };

  const handleDeleteNotification = async (id: string) => {
    setActionError(null);
    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('id', id)
      .eq('recipient_id', currentUser.id);
    if (error) {
      setActionError(extractSupabaseErrorMessage(error, 'Could not delete notification. Run migration 003 in Supabase SQL Editor.'));
      return;
    }
    onRefresh();
  };

  const handleClearAllNotifications = async () => {
    setActionError(null);
    const { error } = await supabase
      .from('notifications')
      .delete()
      .eq('recipient_id', currentUser.id);
    if (error) {
      setActionError(extractSupabaseErrorMessage(error, 'Could not clear notifications. Run migration 003 in Supabase SQL Editor.'));
      return;
    }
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
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#0B2348] dark:text-white">
              Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
            </h2>
            <p className="text-xs text-slate-500">Messages, group invites, documents, and announcements</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-[#087A45] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CheckCheck className="w-4 h-4" /> Mark all read
              </button>
            )}
            {notifications.length > 0 && (
              <button
                type="button"
                onClick={() => void handleClearAllNotifications()}
                className="min-h-[38px] px-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-xs font-semibold text-red-600 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear all
              </button>
            )}
          </div>
        </div>

        {/* Device Push Setup Card */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                alertsEnabled
                  ? 'bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45]'
                  : 'bg-slate-100 dark:bg-slate-800 text-[#0B2348] dark:text-slate-200'
              }`}
            >
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-bold text-[#0B2348] dark:text-white">Device Notifications</p>
                {alertsEnabled && (
                  <span className="px-2 py-0.5 rounded-md bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45] dark:text-emerald-300 text-[10px] font-bold">
                    Enabled
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 flex items-start gap-1">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                <span>{pushStatus}</span>
              </p>
            </div>
          </div>

          {alertsEnabled ? (
            <button
              type="button"
              onClick={() => void sendTestNotification()}
              className="min-h-[40px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> Test Alert
            </button>
          ) : (
            <button
              type="button"
              disabled={subscribing}
              onClick={() => void handleEnablePush()}
              className="min-h-[40px] px-4 rounded-xl bg-[#0B2348] hover:bg-[#133468] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {subscribing ? 'Enabling...' : 'Enable Push'}
            </button>
          )}
        </div>

        {actionError && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 px-4 py-2.5 text-xs text-red-700 dark:text-red-300">
            {actionError}
          </div>
        )}

        {/* Activity Feed */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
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
              {notifications.map((n) => {
                const cleanBody = formatMessagePreview(n.body);
                const iconMeta = (() => {
                  switch (n.notification_type) {
                    case 'call':
                      return { Icon: Phone, cls: 'bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-300' };
                    case 'announcement':
                      return { Icon: Megaphone, cls: 'bg-amber-50 text-amber-600 dark:bg-amber-950/50 dark:text-amber-300' };
                    case 'document':
                      return { Icon: FileText, cls: 'bg-purple-50 text-purple-600 dark:bg-purple-950/50 dark:text-purple-300' };
                    case 'group_message':
                    case 'group_invite':
                      return { Icon: Users, cls: 'bg-emerald-50 text-[#087A45] dark:bg-emerald-950/50 dark:text-emerald-300' };
                    case 'mention':
                      return { Icon: AtSign, cls: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-300' };
                    default:
                      return { Icon: MessageSquare, cls: 'bg-[#E6F4EC] text-[#087A45] dark:bg-emerald-950/40 dark:text-[#00A884]' };
                  }
                })();
                const NotifIcon = iconMeta.Icon;

                return (
                <motion.div
                  key={n.id}
                  layout
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className={`px-4 py-3.5 flex items-start justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                    !n.is_read ? 'bg-[#E6F4EC]/50 dark:bg-emerald-950/20' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleTapNotification(n)}
                    className="min-w-0 flex-1 flex items-start gap-3 text-left cursor-pointer"
                  >
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${iconMeta.cls}`}>
                      <NotifIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        {!n.is_read && <span className="w-2 h-2 rounded-full bg-[#087A45] shrink-0" />}
                        <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{n.title}</p>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 line-clamp-2 break-words">
                        {cleanBody}
                      </p>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {formatTimeShort(n.created_at)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteNotification(n.id)}
                      aria-label="Delete notification"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </motion.div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
