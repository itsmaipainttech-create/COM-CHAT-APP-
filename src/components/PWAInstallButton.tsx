import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, Share2, Smartphone, X } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getLatestAppRelease, resolveBrandLogoUrl, supabase } from '../lib/supabase';
import { TransparentLogo } from './TransparentLogo';

interface PWAInstallButtonProps {
  compact?: boolean;
  brandLogo?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false, brandLogo }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled || Capacitor.isNativePlatform()) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center justify-center gap-2 rounded-lg bg-[#087A45] text-white font-medium hover:bg-[#066337] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-2 text-xs min-h-[40px]' : 'px-4 py-2.5 text-sm min-h-[44px]'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[#00843D] dark:text-emerald-300 font-medium hover:bg-emerald-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-2 text-xs min-h-[40px]' : 'px-4 py-2.5 text-sm min-h-[44px]'
        }`}
      >
        <Smartphone className="w-4 h-4 shrink-0 text-[#00843D]" />
        <span>{isIOS ? 'Install on iOS' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <TransparentLogo
                  src={resolveBrandLogoUrl(brandLogo)}
                  alt="ZACAST STUDENT CONNECT"
                  className="w-10 h-10 object-contain shrink-0"
                />
                <h3 id="pwa-install-title" className="text-base font-bold text-[#00843D] dark:text-white">
                  Install ZACAST STUDENT CONNECT
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {isIOS ? (
              <ol className="mt-4 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-decimal pl-5">
                <li>Tap the <strong>Share</strong> icon in the Safari toolbar.</li>
                <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                <li>Tap <strong>Add</strong> to install ZACAST STUDENT CONNECT.</li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2 text-sm text-slate-600 dark:text-slate-300 list-decimal pl-5">
                <li>Open your browser menu (three dots in Chrome/Edge).</li>
                <li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                <li>Or download the official Android APK from your Profile or Docs tab.</li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-[#00843D] text-white text-sm font-semibold hover:bg-[#006B31] transition-colors cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const AutoPWAInstallPrompt: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [open, setOpen] = useState(false);
  const [apkUrl, setApkUrl] = useState<string | null>(null);
  const [apkVersion, setApkVersion] = useState<string | null>(null);
  const [apkId, setApkId] = useState<string | null>(null);

  useEffect(() => {
    if (isInstalled || Capacitor.isNativePlatform()) {
      setOpen(false);
      return;
    }
    const dismissed = sessionStorage.getItem('zacast_pwa_prompt_dismissed');
    if (dismissed === '1') return;

    const timer = window.setTimeout(() => {
      setOpen(true);
    }, 1100);

    void getLatestAppRelease().then((rel) => {
      if (rel) {
        setApkUrl(rel.public_url);
        setApkVersion(rel.version_name);
        setApkId(rel.id);
      }
    });

    return () => window.clearTimeout(timer);
  }, [isInstalled]);

  const dismiss = () => {
    sessionStorage.setItem('zacast_pwa_prompt_dismissed', '1');
    setOpen(false);
  };

  if (isInstalled || Capacitor.isNativePlatform()) return null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 20 }}
          className="fixed bottom-16 lg:bottom-5 left-3 right-3 sm:left-auto sm:right-5 sm:w-96 z-40 rounded-2xl bg-[#006B31] text-white border border-emerald-300/20 shadow-2xl p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 shrink-0 flex items-center justify-center">
                <TransparentLogo
                  src={resolveBrandLogoUrl()}
                  alt="ZACAST Logo"
                  className="w-full h-full object-contain drop-shadow-sm"
                />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold leading-snug">Install ZACAST STUDENT CONNECT</p>
                <p className="text-[11px] text-emerald-100 mt-0.5 leading-snug">
                  {isInstallable
                    ? 'Tap Install now for instant app access & fast notifications.'
                    : isIOS
                      ? 'Tap Share -> Add to Home Screen to install on iPhone/iPad.'
                      : 'Open Chrome menu -> Install App to add to your Home Screen.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Dismiss install prompt"
              className="p-1.5 rounded-lg text-emerald-100 hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {isInstallable && (
              <button
                type="button"
                onClick={async () => {
                  const ok = await install();
                  if (ok) dismiss();
                }}
                className="flex-1 min-h-[38px] px-3.5 rounded-xl bg-[#EAB308] hover:bg-[#CA8A04] text-[#052E16] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Install App Now
              </button>
            )}
            {apkUrl && (
              <a
                href={apkUrl}
                download
                onClick={() => {
                  if (apkId) void supabase.rpc('increment_apk_download', { p_release_id: apkId });
                }}
                className="flex-1 min-h-[38px] px-3.5 rounded-xl bg-white text-[#006B31] text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Share2 className="w-3.5 h-3.5 text-[#00843D]" />
                Android APK {apkVersion ? `v${apkVersion}` : ''}
              </a>
            )}
            {!isInstallable && !apkUrl && (
              <button
                type="button"
                onClick={dismiss}
                className="w-full min-h-[38px] rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
              >
                Continue in Browser
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
