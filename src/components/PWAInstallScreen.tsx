import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ArrowRight, CheckCircle2, Download, Share2, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getLatestAppRelease, supabase } from '../lib/supabase';

interface PWAInstallScreenProps {
  onContinue: () => void;
  logoUrl?: string | null;
}

export const PWAInstallScreen: React.FC<PWAInstallScreenProps> = ({ onContinue, logoUrl }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [apkUrl, setApkUrl] = useState<string | null>(null);
  const [apkVersion, setApkVersion] = useState<string | null>(null);
  const [apkId, setApkId] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (isInstalled || Capacitor.isNativePlatform()) {
      onContinue();
      return;
    }
    void getLatestAppRelease().then((rel) => {
      if (rel) {
        setApkUrl(rel.public_url);
        setApkVersion(rel.version_name);
        setApkId(rel.id);
      }
    });
  }, [isInstalled, onContinue]);

  const handleInstallClick = async () => {
    setInstalling(true);
    try {
      const ok = await install();
      if (ok) {
        onContinue();
      }
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#F4FAF6] via-white to-[#ECFDF3] dark:from-[#0B141A] dark:via-[#111B21] dark:to-[#0F2419] flex flex-col items-center justify-center px-5 py-8">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-slate-800 shadow-[0_24px_60px_rgba(0,132,61,0.12)] overflow-hidden">
        <div className="bg-gradient-to-r from-[#007A33] to-[#087A45] px-6 pt-7 pb-6 text-white text-center relative">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-white p-2 shadow-lg flex items-center justify-center">
            <img
              src={logoUrl || `${import.meta.env.BASE_URL}zacast-logo.png`}
              alt="ZACAST STUDENT CONNECT"
              className="w-full h-full object-contain"
            />
          </div>
          <h1 className="mt-4 font-display text-xl font-extrabold tracking-tight">
            Install ZACAST STUDENT CONNECT
          </h1>
          <p className="mt-1 text-xs text-emerald-100">
            Add the app to your home screen for offline chats, instant notifications, and faster access.
          </p>
        </div>

        <div className="p-6 space-y-4">
          <div className="space-y-2.5 text-sm text-slate-700 dark:text-slate-300">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#00843D] shrink-0 mt-0.5" />
              <span>Read all your chats anytime even when offline.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#00843D] shrink-0 mt-0.5" />
              <span>Instant notifications for lectures, documents & chats in your Department and ND.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-[#00843D] shrink-0 mt-0.5" />
              <span>Full-screen app launch without browser tabs.</span>
            </div>
          </div>

          {isInstallable ? (
            <button
              type="button"
              onClick={handleInstallClick}
              disabled={installing}
              className="w-full min-h-[48px] rounded-2xl bg-[#00843D] hover:bg-[#006B31] text-white font-bold text-sm inline-flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{installing ? 'Opening Install Prompt...' : 'Install App Now (PWA)'}</span>
            </button>
          ) : (
            <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 p-4 space-y-2">
              <p className="text-xs font-bold text-[#007A33] dark:text-emerald-300 flex items-center gap-1.5">
                <Smartphone className="w-4 h-4" />
                {isIOS ? 'How to Install on iPhone / iPad' : 'How to Install App'}
              </p>
              {isIOS ? (
                <ol className="text-xs text-slate-700 dark:text-slate-300 space-y-1 list-decimal pl-4">
                  <li>Tap the <strong>Share</strong> button at the bottom of Safari.</li>
                  <li>Choose <strong>Add to Home Screen</strong>.</li>
                  <li>Tap <strong>Add</strong> to open ZACAST STUDENT CONNECT like a native app.</li>
                </ol>
              ) : (
                <ol className="text-xs text-slate-700 dark:text-slate-300 space-y-1 list-decimal pl-4">
                  <li>Tap the browser menu (<strong>⋮</strong>) at the top-right.</li>
                  <li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                </ol>
              )}
            </div>
          )}

          {apkUrl && (
            <a
              href={apkUrl}
              download
              onClick={() => {
                if (apkId) void supabase.rpc('increment_apk_download', { p_release_id: apkId });
              }}
              className="w-full min-h-[46px] rounded-2xl border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-slate-700 text-[#007A33] dark:text-emerald-300 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Share2 className="w-4 h-4" />
              <span>Download Android APK {apkVersion ? `(v${apkVersion})` : ''}</span>
            </a>
          )}

          <button
            type="button"
            onClick={onContinue}
            className="w-full min-h-[44px] rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <span>Continue to App</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
