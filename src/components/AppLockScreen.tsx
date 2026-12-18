import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Delete, Fingerprint, Lock, LogOut, ShieldCheck } from 'lucide-react';
import type { Profile } from '../types/database';
import {
  clearAppLockConfig,
  getAppLockConfig,
  isBiometricSupported,
  verifyAppLockPin,
  verifyBiometricUnlock,
} from '../lib/appLock';
import { Avatar } from './Avatar';
import { TransparentLogo } from './TransparentLogo';
import { resolveBrandLogoUrl } from '../lib/supabase';

interface AppLockScreenProps {
  profile: Profile;
  roleLabel: string;
  brandLogo?: string;
  brandTitle?: string;
  onUnlocked: () => void;
  onSignOut: () => void;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  profile,
  roleLabel,
  brandLogo,
  brandTitle = 'ZACAST STUDENT CONNECT',
  onUnlocked,
  onSignOut,
}) => {
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [checkingBio, setCheckingBio] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);

  const cfg = getAppLockConfig(profile.id);
  const canUseBiometric = Boolean(cfg?.biometricEnabled && biometricAvailable);

  const triggerBiometricPrompt = useCallback(async () => {
    if (checkingBio) return;
    setCheckingBio(true);
    setErrorMsg(null);
    const res = await verifyBiometricUnlock(profile.id);
    setCheckingBio(false);
    if (res.ok) {
      onUnlocked();
    } else if (res.error) {
      setErrorMsg(res.error);
    }
  }, [checkingBio, onUnlocked, profile.id]);

  // Check biometric capability and auto-prompt once on mount if enabled
  useEffect(() => {
    let active = true;
    void (async () => {
      const support = await isBiometricSupported();
      if (!active) return;
      setBiometricAvailable(support.available);

      const currentCfg = getAppLockConfig(profile.id);
      if (currentCfg?.biometricEnabled && support.available) {
        void triggerBiometricPrompt();
      }
    })();
    return () => {
      active = false;
    };
    // Run once for this lock mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  // Lockout countdown timer
  useEffect(() => {
    const updateRemaining = () => {
      const latest = getAppLockConfig(profile.id);
      if (latest?.lockoutUntil && latest.lockoutUntil > Date.now()) {
        setLockoutSeconds(Math.ceil((latest.lockoutUntil - Date.now()) / 1000));
      } else {
        setLockoutSeconds(0);
      }
    };
    updateRemaining();
    const interval = window.setInterval(updateRemaining, 500);
    return () => window.clearInterval(interval);
  }, [profile.id, shakeKey]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (lockoutSeconds > 0) return;
      const res = await verifyAppLockPin(profile.id, candidate);
      if (res.ok) {
        setPin('');
        setErrorMsg(null);
        onUnlocked();
      } else {
        setPin('');
        setShakeKey((k) => k + 1);
        setErrorMsg(res.error || 'Incorrect PIN.');
        if (res.lockoutRemainingMs) {
          setLockoutSeconds(Math.ceil(res.lockoutRemainingMs / 1000));
        }
      }
    },
    [lockoutSeconds, onUnlocked, profile.id]
  );

  const handleDigit = useCallback(
    (digit: string) => {
      if (lockoutSeconds > 0) return;
      setErrorMsg(null);
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        if (next.length === 4) {
          window.setTimeout(() => void submitPin(next), 90);
        }
        return next;
      });
    },
    [lockoutSeconds, submitPin]
  );

  const handleBackspace = useCallback(() => {
    setErrorMsg(null);
    setPin((prev) => prev.slice(0, -1));
  }, []);

  // Keyboard support for desktop testing & accessibility
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) handleDigit(e.key);
      else if (e.key === 'Backspace') handleBackspace();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleBackspace, handleDigit]);

  const handleForgotPinSignOut = () => {
    clearAppLockConfig(profile.id);
    onSignOut();
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.02 }}
      transition={{ duration: 0.22 }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-gradient-to-b from-[#0B2348] via-[#0B2348] to-[#061834] text-white px-5 py-7 overflow-y-auto select-none"
      role="dialog"
      aria-modal="true"
      aria-label={`${brandTitle} App Lock`}
    >
      {/* Top Identity Header */}
      <div className="flex flex-col items-center text-center mt-2">
        <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-emerald-300">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>App Locked</span>
        </div>

        <div className="mt-5 relative">
          <div className="w-16 h-16 flex items-center justify-center">
            <TransparentLogo
              src={resolveBrandLogoUrl(brandLogo)}
              alt={`${brandTitle} Logo`}
              className="w-full h-full object-contain drop-shadow-md"
            />
          </div>
          <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#087A45] border-2 border-[#0B2348] flex items-center justify-center shadow-sm">
            <Lock className="w-3.5 h-3.5 text-white" />
          </span>
        </div>

        <h1 className="mt-4 text-lg font-extrabold tracking-tight">{brandTitle}</h1>

        <div className="mt-2 flex items-center gap-2 text-xs text-slate-300">
          <Avatar src={profile.avatar_url} name={profile.full_name} size="sm" />
          <div className="text-left">
            <p className="font-semibold text-white leading-tight">{profile.full_name}</p>
            <p className="text-[11px] text-slate-300 font-mono">
              {profile.admission_number} · {roleLabel}
            </p>
          </div>
        </div>
      </div>

      {/* PIN Dots + Feedback + Keypad */}
      <div className="w-full max-w-xs flex flex-col items-center my-auto py-4">
        <p className="text-xs font-medium text-slate-200 mb-4">
          {lockoutSeconds > 0
            ? `Locked for ${lockoutSeconds}s due to wrong PIN attempts`
            : 'Enter your 4-digit passcode'}
        </p>

        {/* Animated PIN Dots */}
        <motion.div
          key={shakeKey}
          animate={shakeKey > 0 ? { x: [0, -10, 10, -8, 8, -4, 4, 0] } : undefined}
          transition={{ duration: 0.35 }}
          className="flex items-center gap-4 mb-3"
        >
          {[0, 1, 2, 3].map((idx) => {
            const filled = idx < pin.length;
            return (
              <motion.span
                key={idx}
                animate={{
                  scale: filled ? [1, 1.25, 1] : 1,
                  backgroundColor: filled ? '#10B981' : 'rgba(255,255,255,0.12)',
                  borderColor: filled ? '#10B981' : 'rgba(255,255,255,0.35)',
                }}
                transition={{ duration: 0.16 }}
                className="w-4 h-4 rounded-full border-2"
              />
            );
          })}
        </motion.div>

        <div className="min-h-[20px] mb-4 text-center">
          {errorMsg && (
            <p className="text-xs font-medium text-amber-300">{errorMsg}</p>
          )}
        </div>

        {/* Numeric Keypad (44px+ accessible touch targets) */}
        <div className="grid grid-cols-3 gap-3.5 w-full max-w-[264px]">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <motion.button
              key={digit}
              type="button"
              whileTap={{ scale: 0.91 }}
              disabled={lockoutSeconds > 0}
              onClick={() => handleDigit(digit)}
              className="h-16 rounded-2xl bg-white/10 hover:bg-white/16 active:bg-white/25 disabled:opacity-40 text-xl font-bold flex items-center justify-center transition-colors cursor-pointer"
            >
              {digit}
            </motion.button>
          ))}

          {/* Bottom-left: Fingerprint if enabled & supported, else spacer */}
          {canUseBiometric ? (
            <motion.button
              type="button"
              whileTap={{ scale: 0.91 }}
              disabled={checkingBio}
              onClick={() => void triggerBiometricPrompt()}
              aria-label="Unlock with fingerprint"
              className="h-16 rounded-2xl bg-[#087A45]/85 hover:bg-[#087A45] text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <Fingerprint className={`w-7 h-7 ${checkingBio ? 'animate-pulse' : ''}`} />
            </motion.button>
          ) : (
            <div />
          )}

          <motion.button
            type="button"
            whileTap={{ scale: 0.91 }}
            disabled={lockoutSeconds > 0}
            onClick={() => handleDigit('0')}
            className="h-16 rounded-2xl bg-white/10 hover:bg-white/16 active:bg-white/25 disabled:opacity-40 text-xl font-bold flex items-center justify-center transition-colors cursor-pointer"
          >
            0
          </motion.button>

          <motion.button
            type="button"
            whileTap={{ scale: 0.91 }}
            onClick={handleBackspace}
            aria-label="Delete digit"
            className="h-16 rounded-2xl bg-white/8 hover:bg-white/16 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Delete className="w-6 h-6" />
          </motion.button>
        </div>

        {canUseBiometric && (
          <button
            type="button"
            onClick={() => void triggerBiometricPrompt()}
            className="mt-5 inline-flex items-center gap-2 text-xs font-semibold text-emerald-300 hover:text-emerald-200 cursor-pointer py-2 px-3"
          >
            <Fingerprint className="w-4 h-4" />
            <span>Tap to unlock with fingerprint</span>
          </button>
        )}
      </div>

      {/* Recovery Escape Hatch */}
      <button
        type="button"
        onClick={handleForgotPinSignOut}
        className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white py-2 px-3 rounded-xl hover:bg-white/10 transition-colors cursor-pointer"
      >
        <LogOut className="w-3.5 h-3.5" />
        <span>Forgot PIN? Sign out to reset</span>
      </button>
    </motion.div>
  );
};
