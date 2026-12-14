import React, { useState } from 'react';
import { Bell, Camera, CheckCircle2, Mic, ShieldCheck, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

interface PermissionPromptModalProps {
  open: boolean;
  onClose: () => void;
  onEnablePush?: () => Promise<void> | void;
}

export const PermissionPromptModal: React.FC<PermissionPromptModalProps> = ({
  open,
  onClose,
  onEnablePush,
}) => {
  const [notifGranted, setNotifGranted] = useState(
    typeof Notification !== 'undefined' && Notification.permission === 'granted'
  );
  const [micGranted, setMicGranted] = useState(false);
  const [camGranted, setCamGranted] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const requestNotifications = async () => {
    setBusy(true);
    try {
      if (typeof Notification !== 'undefined') {
        const res = await Notification.requestPermission();
        if (res === 'granted') {
          setNotifGranted(true);
          await onEnablePush?.();
        }
      } else {
        await onEnablePush?.();
        setNotifGranted(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const requestAudioAndCamera = async (wantCamera: boolean) => {
    setBusy(true);
    try {
      if (navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: wantCamera,
        });
        stream.getTracks().forEach((t) => t.stop());
        setMicGranted(true);
        if (wantCamera) setCamGranted(true);
      }
    } catch {
      // User declined or device unavailable; allow continuing cleanly
    } finally {
      setBusy(false);
    }
  };

  const requestAll = async () => {
    setBusy(true);
    try {
      await requestNotifications();
      await requestAudioAndCamera(true);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permissions-dialog-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-emerald-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="bg-[#00843D] px-6 py-5 text-white flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-[#FACC15]" />
            </div>
            <div>
              <h2 id="permissions-dialog-title" className="text-base font-extrabold leading-tight">
                Allow App Permissions
              </h2>
              <p className="text-xs text-emerald-100 mt-0.5">
                Enable alerts, microphone & camera for the best ZACAST experience.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close permissions dialog"
            className="p-1.5 rounded-lg text-emerald-100 hover:bg-white/15 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-[#00843D] flex items-center justify-center shrink-0">
                <Bell className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">Notifications</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Instant alerts for your Department & ND chats and lectures.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void requestNotifications()}
              disabled={busy || notifGranted}
              className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer ${
                notifGranted
                  ? 'bg-emerald-100 text-[#007A33]'
                  : 'bg-[#00843D] hover:bg-[#006B31] text-white'
              }`}
            >
              {notifGranted ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Allowed
                </span>
              ) : (
                'Allow'
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-[#00843D] flex items-center justify-center shrink-0">
                <Mic className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">Microphone & Recording</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Voice notes, voice/video calls & ZACAST AI Voice Chat.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void requestAudioAndCamera(false)}
              disabled={busy || micGranted}
              className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer ${
                micGranted
                  ? 'bg-emerald-100 text-[#007A33]'
                  : 'bg-[#00843D] hover:bg-[#006B31] text-white'
              }`}
            >
              {micGranted ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Allowed
                </span>
              ) : (
                'Allow'
              )}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-950/60 text-[#00843D] flex items-center justify-center shrink-0">
                <Camera className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">Camera & Media</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Status updates, video calls & sharing photos.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void requestAudioAndCamera(true)}
              disabled={busy || camGranted}
              className={`px-3 py-2 rounded-xl text-xs font-bold shrink-0 cursor-pointer ${
                camGranted
                  ? 'bg-emerald-100 text-[#007A33]'
                  : 'bg-[#00843D] hover:bg-[#006B31] text-white'
              }`}
            >
              {camGranted ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Allowed
                </span>
              ) : (
                'Allow'
              )}
            </button>
          </div>

          <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => void requestAll()}
              disabled={busy}
              className="flex-1 min-h-[46px] rounded-2xl bg-[#00843D] hover:bg-[#006B31] text-white font-bold text-sm cursor-pointer shadow-sm"
            >
              {Capacitor.isNativePlatform() ? 'Allow All Permissions' : 'Allow All & Continue'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[46px] px-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-semibold text-sm hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Not Now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
