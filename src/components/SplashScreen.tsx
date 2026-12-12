import React, { useEffect } from 'react';
import { motion } from 'motion/react';

interface SplashScreenProps {
  onComplete: () => void;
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
      const fade = Math.max(0.18, 0.72 - col * 0.08 - row * 0.04);
      return (
        <span
          key={idx}
          style={{ opacity: fade }}
          className="w-1.5 h-1.5 rounded-full bg-[#7BA7E1]"
        />
      );
    })}
  </div>
);

export const SplashScreen: React.FC<SplashScreenProps> = ({ onComplete }) => {
  useEffect(() => {
    const timer = window.setTimeout(onComplete, 2000);
    return () => window.clearTimeout(timer);
  }, [onComplete]);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.02 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      onClick={onComplete}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between overflow-hidden cursor-pointer select-none"
      style={{
        background:
          'radial-gradient(circle at 50% 44%, #FFFFFF 0%, #EEF4FD 52%, #DCE9FB 100%)',
      }}
      role="button"
      tabIndex={0}
      aria-label="Skip splash screen"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onComplete();
      }}
    >
      {/* Subtle diagonal sweeping light ribbons */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <div
          className="absolute -top-1/4 -left-1/4 w-[160%] h-44 -rotate-[22deg] bg-white/55 blur-[2px]"
        />
        <div
          className="absolute top-[28%] -left-1/4 w-[160%] h-52 -rotate-[22deg] bg-white/40 blur-[2px]"
        />
        <div
          className="absolute bottom-[8%] -left-1/4 w-[160%] h-48 -rotate-[22deg] bg-white/45 blur-[2px]"
        />
      </div>

      {/* Dot matrix accents matching reference */}
      <motion.div
        initial={{ opacity: 0, x: 12 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.6, delay: 0.1 }}
        className="absolute top-16 right-3 sm:right-6 z-0"
      >
        <DotMatrix className="[transform:scaleX(-1)]" />
      </motion.div>

      <motion.div
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.6, delay: 0.15 }}
        className="absolute top-[33%] left-2 sm:left-6 z-0"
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

      {/* Top Sweeping Layered Navy + Green + White Waves */}
      <motion.div
        initial={{ y: -28, opacity: 0.85 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full h-24 sm:h-28 z-10 shrink-0 pointer-events-none"
      >
        <svg
          viewBox="0 0 1440 220"
          className="w-full h-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {/* Crisp white curve underlayer */}
          <path
            d="M0,188 C360,218 760,96 1160,42 C1290,24 1380,46 1440,68 L1440,0 L0,0 Z"
            fill="#FFFFFF"
          />
          {/* Green accent ribbon */}
          <path
            d="M0,170 C360,200 760,78 1155,24 C1288,6 1380,28 1440,48 L1440,0 L0,0 Z"
            fill="#087A45"
          />
          {/* White separator */}
          <path
            d="M0,146 C340,174 715,56 1130,0 L0,0 Z"
            fill="#FFFFFF"
            fillOpacity="0.92"
          />
          {/* Deep Navy primary top curve */}
          <path
            d="M0,140 C335,168 710,50 1120,0 L1440,0 L1440,26 C1355,6 1255,4 1145,20 C760,74 370,178 0,140 Z"
            fill="#0B2348"
          />
          <path
            d="M0,140 C335,168 710,50 1120,0 L0,0 Z"
            fill="#0B2348"
          />
        </svg>
      </motion.div>

      {/* Center Content */}
      <div className="relative z-20 flex flex-col items-center justify-center px-6 text-center my-auto -mt-2">
        {/* Crisp Original ZACAST Emblem */}
        <motion.div
          initial={{ opacity: 0, scale: 0.82, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          className="relative flex items-center justify-center"
        >
          <motion.div
            aria-hidden="true"
            animate={{ scale: [1, 1.07, 1], opacity: [0.35, 0.65, 0.35] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute inset-0 rounded-full bg-white/80 blur-md"
          />
          <div className="relative w-40 h-40 sm:w-48 sm:h-48 rounded-full bg-white shadow-[0_12px_36px_rgba(11,35,72,0.12)] p-2 flex items-center justify-center">
            <img
              src={`${import.meta.env.BASE_URL}zacast-logo.png`}
              alt="ZACAST Computer Science Department ND 2 Logo"
              className="w-full h-full object-contain"
            />
          </div>
        </motion.div>

        {/* Stacked ZACAST / CS CONNECT Typography */}
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
          className="mt-4 flex flex-col items-center leading-none"
        >
          <h1 className="font-display text-[2.45rem] sm:text-5xl font-black tracking-tight text-[#0B2348]">
            ZACAST
          </h1>
          <span className="font-display text-[2.05rem] sm:text-[2.65rem] font-black tracking-tight text-[#087A45] mt-0.5">
            CS CONNECT
          </span>
        </motion.div>

        {/* Pill Motto with Flanking Navy Lines */}
        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.45, delay: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="mt-3.5 flex items-center justify-center gap-2.5 sm:gap-3 w-full max-w-sm"
        >
          <motion.span
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.4, delay: 0.38 }}
            className="h-[2.5px] w-7 sm:w-10 bg-[#0B2348] rounded-full origin-right shrink-0"
          />
          <div className="px-4 py-1.5 rounded-full border-[1.75px] border-[#0B2348] bg-white/85 backdrop-blur-xs shadow-2xs">
            <p className="text-[13px] sm:text-sm font-bold italic text-[#0B2348] whitespace-nowrap">
              Oh my God increase my knowledge
            </p>
          </div>
          <motion.span
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: 0.4, delay: 0.38 }}
            className="h-[2.5px] w-7 sm:w-10 bg-[#0B2348] rounded-full origin-left shrink-0"
          />
        </motion.div>

        {/* Dual-Tone Navy & Green Circular Spinner + Initializing... */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.45 }}
          className="mt-6 flex flex-col items-center gap-2.5"
        >
          <div className="relative w-11 h-11" aria-hidden="true">
            <svg className="w-full h-full animate-spin" style={{ animationDuration: '1.15s' }} viewBox="0 0 48 48">
              <circle
                cx="24"
                cy="24"
                r="19"
                fill="none"
                stroke="#CFDCEB"
                strokeWidth="4.5"
              />
              {/* Green arc */}
              <circle
                cx="24"
                cy="24"
                r="19"
                fill="none"
                stroke="#087A45"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray="34 86"
                strokeDashoffset="22"
              />
              {/* Navy arc */}
              <circle
                cx="24"
                cy="24"
                r="19"
                fill="none"
                stroke="#0B2348"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray="48 72"
                strokeDashoffset="-26"
              />
            </svg>
          </div>
          <p className="text-sm font-bold tracking-tight text-[#0B2348]">
            Initializing...
          </p>
        </motion.div>
      </div>

      {/* Bottom Sweeping Layered White + Green + Navy Waves */}
      <motion.div
        initial={{ y: 28, opacity: 0.85 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full h-24 sm:h-28 z-10 shrink-0 pointer-events-none"
      >
        <svg
          viewBox="0 0 1440 220"
          className="w-full h-full"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {/* White outer wave edge */}
          <path
            d="M0,22 C240,118 680,148 1120,66 C1260,40 1365,30 1440,36 L1440,220 L0,220 Z"
            fill="#FFFFFF"
          />
          {/* Green sweeping curve */}
          <path
            d="M0,40 C260,136 700,164 1140,78 C1275,52 1370,42 1440,48 L1440,220 L0,220 Z"
            fill="#087A45"
          />
          {/* White separator */}
          <path
            d="M0,104 C380,210 920,164 1440,68 L1440,220 L0,220 Z"
            fill="#FFFFFF"
            fillOpacity="0.95"
          />
          {/* Deep Navy primary bottom curve */}
          <path
            d="M0,116 C395,216 930,170 1440,76 L1440,220 L0,220 Z"
            fill="#0B2348"
          />
        </svg>
      </motion.div>
    </motion.div>
  );
};
