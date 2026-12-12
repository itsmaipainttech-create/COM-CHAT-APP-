import React, { useEffect } from 'react';
import { motion } from 'motion/react';

interface SplashScreenProps {
  onComplete: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  useEffect(() => {
    const timer = setTimeout(onComplete, 950);
    return () => clearTimeout(timer);
  }, [onComplete]);

  return (
    <div
      onClick={onComplete}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between bg-[#FFFFFF] dark:bg-[#0B111A] overflow-hidden cursor-pointer"
      role="button"
      tabIndex={0}
      aria-label="Skip splash screen"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onComplete();
      }}
    >
      {/* Subtle top navy accent bar */}
      <div className="w-full h-1.5 bg-gradient-to-r from-[#0B2348] via-[#087A45] to-[#0B2348]" />

      {/* Center Logo & App Identity */}
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="flex flex-col items-center px-6 text-center"
      >
        <div className="w-36 h-36 sm:w-44 sm:h-44 flex items-center justify-center">
          <img
            src={`${import.meta.env.BASE_URL}zacast-logo.png`}
            alt="ZACAST Computer Science Department ND 2 Logo"
            className="w-full h-full object-contain"
          />
        </div>

        <h1 className="mt-5 text-2xl sm:text-3xl font-extrabold tracking-tight text-[#0B2348] dark:text-white">
          ZACAST <span className="text-[#087A45]">CS CONNECT</span>
        </h1>
        <p className="mt-1.5 text-sm font-medium text-slate-600 dark:text-slate-300">
          Chat · Share · Connect
        </p>

        <div className="mt-7 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="w-5 h-5 rounded-full border-2 border-[#087A45] border-t-transparent animate-spin" />
          <span>Computer Science Dept · ND 2</span>
        </div>
      </motion.div>

      {/* Bottom restrained brand wave */}
      <div className="w-full relative h-20 overflow-hidden">
        <svg viewBox="0 0 1440 120" className="w-full h-full preserve-3d" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M0,64 C320,120 720,0 1440,64 L1440,120 L0,120 Z"
            fill="#0B2348"
            fillOpacity="0.1"
          />
          <path
            d="M0,84 C420,24 980,120 1440,48 L1440,120 L0,120 Z"
            fill="#087A45"
          />
        </svg>
      </div>
    </div>
  );
};
