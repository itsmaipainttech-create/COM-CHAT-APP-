import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { GraduationCap } from 'lucide-react';
import { resolveBrandLogoUrl } from '../lib/supabase';
import { TransparentLogo } from './TransparentLogo';

interface SplashScreenProps {
  onComplete: () => void;
  logoUrl?: string | null;
}

const DOT_ROWS = 9;
const DOT_COLS = 6;

const DotMatrix: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    aria-hidden="true"
    className={`grid grid-cols-6 gap-2.5 pointer-events-none select-none ${className}`}
  >
    {Array.from({ length: DOT_ROWS * DOT_COLS }).map((_, idx) => {
      const col = idx % DOT_COLS;
      const row = Math.floor(idx / DOT_COLS);
      const fade = Math.max(0.14, 0.58 - col * 0.07 - row * 0.035);
      return (
        <span
          key={idx}
          style={{ opacity: fade }}
          className="w-1.5 h-1.5 rounded-full bg-[#34A853]"
        />
      );
    })}
  </div>
);

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete, logoUrl }) => {
  useEffect(() => {
    const timer = window.setTimeout(onComplete, 2000);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  const resolvedLogo = resolveBrandLogoUrl(logoUrl);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.02 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      onClick={onComplete}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between overflow-hidden cursor-pointer select-none bg-white"
      role="button"
      tabIndex={0}
      aria-label="Skip splash screen"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onComplete();
      }}
    >
      {/* Dot matrix accents matching exact Splash mockup */}
      <motion.div
        initial={{ opacity: 0, x: 12 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.6, delay: 0.1 }}
        className="absolute top-14 right-3 sm:right-6 z-0"
      >
        <DotMatrix className="[transform:scaleX(-1)]" />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 0.85, x: 0 }}
        transition={{ duration: 0.6, delay: 0.15 }}
        className="absolute top-[37%] left-2 sm:left-6 z-0"
      >
        <DotMatrix />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 0.9, x: 0 }}
        transition={{ duration: 0.6, delay: 0.2 }}
        className="absolute bottom-24 left-2 sm:left-6 z-0"
      >
        <DotMatrix />
      </motion.div>

      {/* Top-left Sweeping Emerald Green & Gold Curved Ribbons */}
      <motion.div
        initial={{ y: -24, opacity: 0.9 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full h-28 sm:h-32 z-10 shrink-0 pointer-events-none"
      >
        <svg
          viewBox="0 0 1440 260"
          className="w-full h-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {/* Gold sweeping under-ribbon */}
          <path
            d="M0,220 C190,120 460,56 960,0 L860,0 C400,52 150,115 0,192 Z"
            fill="#FACC15"
          />
          {/* Bright green mid accent */}
          <path
            d="M0,192 C165,105 425,45 875,0 L760,0 C360,42 135,98 0,165 Z"
            fill="#16A34A"
          />
          {/* Deep ZACAST forest green main wave */}
          <path
            d="M0,165 C140,92 380,38 770,0 L0,0 Z"
            fill="#007A33"
          />
        </svg>
      </motion.div>

      {/* Center Content */}
      <div className="relative z-20 flex flex-col items-center justify-center px-6 text-center my-auto -mt-4">
        {/* Official ZACAST Triangle Emblem */}
        <motion.div
          initial={{ opacity: 0, scale: 0.85, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          className="relative flex items-center justify-center"
        >
          <div className="relative w-52 h-52 sm:w-60 sm:h-60 flex items-center justify-center">
            <TransparentLogo
              src={resolvedLogo}
              alt="ZACAST Official Logo"
              className="w-full h-full object-contain drop-shadow-[0_10px_22px_rgba(0,132,61,0.14)]"
            />
          </div>
        </motion.div>

        {/* Stacked ZACAST / STUDENT CONNECT Typography */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="mt-2 flex flex-col items-center leading-none"
        >
          <h1 className="font-display text-[2.9rem] sm:text-[3.4rem] font-black tracking-tight text-[#007A33]">
            ZACAST
          </h1>
          <span className="font-display text-[1.55rem] sm:text-[1.95rem] font-extrabold tracking-wide text-[#087A45] mt-1">
            STUDENT CONNECT
          </span>
        </motion.div>

        {/* Divider with Centered Graduation Cap */}
        <motion.div
          initial={{ opacity: 0, scaleX: 0.8 }}
          animate={{ opacity: 1, scaleX: 1 }}
          transition={{ duration: 0.45, delay: 0.28 }}
          className="mt-4 flex items-center justify-center gap-3 w-full max-w-[300px]"
        >
          <span className="h-[1.5px] flex-1 bg-[#087A45]/70 rounded-full" />
          <span className="w-2 h-2 rounded-full bg-[#007A33]" />
          <GraduationCap className="w-7 h-7 text-[#007A33] shrink-0" />
          <span className="w-2 h-2 rounded-full bg-[#007A33]" />
          <span className="h-[1.5px] flex-1 bg-[#087A45]/70 rounded-full" />
        </motion.div>

        {/* Bold Italic Green Motto */}
        <motion.p
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.34 }}
          className="mt-2.5 font-display text-[1.05rem] sm:text-lg font-extrabold italic tracking-tight text-[#007A33] leading-snug uppercase max-w-[290px]"
        >
          OH MY GOD INCREASE
          <br />
          ME IN KNOWLEDGE
        </motion.p>

        {/* Gold-to-Green Gradient Circular Spinner + Initializing... */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.44 }}
          className="mt-5 flex flex-col items-center gap-2.5"
        >
          <div className="relative w-12 h-12" aria-hidden="true">
            <svg className="w-full h-full animate-spin" style={{ animationDuration: '1.15s' }} viewBox="0 0 48 48">
              <defs>
                <linearGradient id="zacastSplashSpinGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#007A33" />
                  <stop offset="55%" stopColor="#22C55E" />
                  <stop offset="100%" stopColor="#FACC15" />
                </linearGradient>
              </defs>
              <circle
                cx="24"
                cy="24"
                r="19"
                fill="none"
                stroke="#E2F4E9"
                strokeWidth="5"
              />
              <circle
                cx="24"
                cy="24"
                r="19"
                fill="none"
                stroke="url(#zacastSplashSpinGrad)"
                strokeWidth="5"
                strokeLinecap="round"
                strokeDasharray="82 40"
              />
            </svg>
          </div>
          <p className="text-base font-bold tracking-tight text-[#007A33]">
            Initializing...
          </p>
          <div className="mt-2 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50/90 border border-emerald-200/70">
            <img
              src={`${import.meta.env.BASE_URL}nacoss-logo.jpg`}
              alt="NACOSS ZACAST CHAPTER"
              className="w-6 h-6 rounded-full object-cover border border-[#EAB308]"
            />
            <div className="text-left leading-tight">
              <p className="text-[10px] font-extrabold text-[#007A33] tracking-wide uppercase">
                Published by NACOSS ZACAST CHAPTER 2026
              </p>
              <p className="text-[10px] font-semibold text-slate-600">
                Software Director · © 2026 All Rights Reserved
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Bottom Sweeping Layered Gold + Green Waves */}
      <motion.div
        initial={{ y: 24, opacity: 0.9 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full h-24 sm:h-28 z-10 shrink-0 pointer-events-none"
      >
        <svg
          viewBox="0 0 1440 240"
          className="w-full h-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {/* Gold top edge sweeping upward to right */}
          <path
            d="M0,78 C360,210 920,175 1440,8 L1440,240 L0,240 Z"
            fill="#FACC15"
          />
          {/* Bright emerald wave */}
          <path
            d="M0,104 C380,224 940,185 1440,36 L1440,240 L0,240 Z"
            fill="#16A34A"
          />
          {/* Deep ZACAST green base curve */}
          <path
            d="M0,145 C420,235 980,195 1440,84 L1440,240 L0,240 Z"
            fill="#007A33"
          />
        </svg>
      </motion.div>
    </motion.div>
  );
};
