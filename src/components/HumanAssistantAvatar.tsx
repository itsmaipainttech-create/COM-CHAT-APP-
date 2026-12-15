import React, { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { AIVoiceGender } from '../lib/aiVoiceClient';

export type MentorExpression = 'idle' | 'listening' | 'thinking' | 'speaking' | 'laughing';

interface HumanAssistantAvatarProps {
  gender: AIVoiceGender;
  speaking?: boolean;
  listening?: boolean;
  thinking?: boolean;
  laughing?: boolean;
  /** Outgoing mentor speech energy (0..1) for real-time lip-sync */
  speechLevel?: number;
  /** Incoming user mic energy (0..1) for attentive listening animation */
  audioLevel?: number;
  waveTick?: number;
  size?: 'hero' | 'compact';
  onTapMentor?: () => void;
}

const MINI_EQ_WEIGHTS = [0.45, 0.8, 1.0, 0.78, 0.45];

export const HumanAssistantAvatar: React.FC<HumanAssistantAvatarProps> = ({
  gender,
  speaking = false,
  listening = false,
  thinking = false,
  laughing = false,
  speechLevel = 0,
  audioLevel = 0,
  waveTick = 0,
  size = 'hero',
  onTapMentor,
}) => {
  const uid = useId().replace(/:/g, '');
  const prefersReducedMotion = useReducedMotion();
  const isFemale = gender === 'female';
  const avatarLabel = isFemale
    ? 'ZACAST AI Female Mentor Portrait'
    : 'ZACAST AI Male Mentor Portrait';

  // Local laugh burst triggered when tapping the mentor
  const [tapLaughing, setTapLaughing] = useState(false);
  const tapLaughTimerRef = useRef<number | null>(null);

  // Natural blinking & subtle pupil gaze state
  const [blinkAmount, setBlinkAmount] = useState(0); // 0 = open, 1 = closed
  const [gaze, setGaze] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [animTime, setAnimTime] = useState(0);
  const [smoothSpeech, setSmoothSpeech] = useState(0);

  const isLaughing = laughing || tapLaughing;
  const expression: MentorExpression = isLaughing
    ? 'laughing'
    : speaking
      ? 'speaking'
      : thinking
        ? 'thinking'
        : listening
          ? 'listening'
          : 'idle';

  useEffect(() => {
    return () => {
      if (tapLaughTimerRef.current !== null) {
        window.clearTimeout(tapLaughTimerRef.current);
      }
    };
  }, []);

  // Organic human blink schedule (including occasional natural double-blinks)
  useEffect(() => {
    if (prefersReducedMotion) return;
    let cancelled = false;
    let scheduleTimer: number | null = null;
    const subTimers: number[] = [];

    const runBlinkOnce = (onDone?: () => void) => {
      if (cancelled) return;
      setBlinkAmount(1);
      const openTimer = window.setTimeout(() => {
        if (cancelled) return;
        setBlinkAmount(0);
        if (onDone) {
          const nextTimer = window.setTimeout(onDone, 140);
          subTimers.push(nextTimer);
        }
      }, 135);
      subTimers.push(openTimer);
    };

    const scheduleNextBlink = () => {
      const delay = 2500 + Math.random() * 2300;
      scheduleTimer = window.setTimeout(() => {
        if (cancelled) return;
        const doDouble = Math.random() < 0.25;
        if (doDouble) {
          runBlinkOnce(() => runBlinkOnce(scheduleNextBlink));
        } else {
          runBlinkOnce(scheduleNextBlink);
        }
      }, delay);
    };

    scheduleNextBlink();
    return () => {
      cancelled = true;
      if (scheduleTimer !== null) window.clearTimeout(scheduleTimer);
      subTimers.forEach((t) => window.clearTimeout(t));
    };
  }, [prefersReducedMotion]);

  // Subtle living eye gaze movement by state (listening, thinking, idle, speaking)
  useEffect(() => {
    if (prefersReducedMotion) {
      setGaze({ x: 0, y: 0 });
      return;
    }
    if (thinking) {
      setGaze({ x: 2.1, y: -1.5 });
      const id = window.setInterval(() => {
        setGaze((prev) => (prev.x > 0 ? { x: -1.8, y: -1.3 } : { x: 2.1, y: -1.5 }));
      }, 1300);
      return () => window.clearInterval(id);
    }
    if (speaking || isLaughing) {
      setGaze({ x: 0, y: 0 });
      const id = window.setInterval(() => {
        setGaze({
          x: (Math.random() - 0.5) * 1.1,
          y: (Math.random() - 0.5) * 0.7,
        });
      }, 950);
      return () => window.clearInterval(id);
    }
    if (listening) {
      setGaze({ x: 0, y: 0.2 });
      const id = window.setInterval(() => {
        setGaze({
          x: (Math.random() - 0.5) * 1.4,
          y: (Math.random() - 0.5) * 0.8,
        });
      }, 1600);
      return () => window.clearInterval(id);
    }
    setGaze({ x: 0, y: 0 });
    const id = window.setInterval(() => {
      setGaze({
        x: (Math.random() - 0.5) * 1.8,
        y: (Math.random() - 0.5) * 0.9,
      });
    }, 2400);
    return () => window.clearInterval(id);
  }, [isLaughing, listening, prefersReducedMotion, speaking, thinking]);

  // Smooth syllable & breathing oscillation clock (60ms cadence for crisp lip-sync + natural movement)
  useEffect(() => {
    if (prefersReducedMotion) {
      setSmoothSpeech(speaking ? 0.5 : 0);
      return;
    }
    const intervalMs = speaking || isLaughing ? 50 : 120;
    const id = window.setInterval(() => {
      setAnimTime((prev) => prev + intervalMs / 1000);
      const targetLevel = speaking
        ? Math.max(0.18, speechLevel > 0.03 ? speechLevel : 0.25 + Math.abs(Math.sin(Date.now() * 0.012)) * 0.55)
        : 0;
      setSmoothSpeech((prev) => prev * 0.35 + targetLevel * 0.65);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isLaughing, prefersReducedMotion, speaking, speechLevel]);

  const handleMentorTap = () => {
    if (tapLaughTimerRef.current !== null) {
      window.clearTimeout(tapLaughTimerRef.current);
    }
    setTapLaughing(true);
    tapLaughTimerRef.current = window.setTimeout(() => {
      setTapLaughing(false);
    }, 1900);
    onTapMentor?.();
  };

  // Articulation geometry derived from live speech + expression
  const activeLevel = speaking ? Math.max(smoothSpeech, speechLevel * 0.85) : 0;
  const syllableMod = speaking
    ? 0.72 + 0.28 * Math.sin(animTime * 19 + waveTick * 0.3)
    : 0;
  const mouthOpen = isLaughing
    ? 0.78 + 0.16 * Math.abs(Math.sin(animTime * 15))
    : speaking
      ? Math.min(1, Math.max(0.1, activeLevel * syllableMod * 1.15))
      : 0;
  const lipWidthMod = speaking
    ? Math.sin(animTime * 11) * 2.2
    : isLaughing
      ? 4.2
      : listening
        ? 1.1
        : 0;

  const jawDropY = Number((mouthOpen * 4.4).toFixed(2));
  const smileLift = isLaughing ? 4.2 : listening ? 2.1 : speaking ? 1.5 : 2.3;
  const browLiftY = isLaughing
    ? -2.8
    : speaking
      ? -1.2 - mouthOpen * 1.8
      : thinking
        ? 0.9
        : listening
          ? -1.0
          : 0;
  const headNodY =
    !prefersReducedMotion && (speaking || isLaughing)
      ? Math.sin(animTime * (isLaughing ? 14 : 6.5)) * (isLaughing ? 2.6 : 1.5)
      : !prefersReducedMotion
        ? Math.sin(animTime * 1.7) * 0.8
        : 0;
  const headTiltDeg =
    !prefersReducedMotion && isLaughing
      ? Math.sin(animTime * 9) * 2.8
      : !prefersReducedMotion && speaking
        ? Math.sin(animTime * 3.1) * 1.9
        : !prefersReducedMotion && thinking
          ? 2.6
          : 0;

  // Dynamic SVG mouth paths (centered around x=100, y=128)
  const mouthLeftX = 87 - lipWidthMod * 0.45;
  const mouthRightX = 113 + lipWidthMod * 0.45;
  const mouthTopY = 126.5 - smileLift * 0.35;
  const mouthBottomY = 128 + mouthOpen * 11.5;
  const mouthCornerY = 126.5 - smileLift * 0.75;

  const upperLipOuterPath = `M ${mouthLeftX} ${mouthCornerY} Q 95 ${mouthTopY - 2.6} 100 ${mouthTopY - 1.4} Q 105 ${mouthTopY - 2.6} ${mouthRightX} ${mouthCornerY} Q 100 ${mouthTopY + 1.4} ${mouthLeftX} ${mouthCornerY} Z`;
  const lowerLipOuterPath = `M ${mouthLeftX + 1.2} ${mouthCornerY + 0.5} Q 100 ${mouthBottomY + 4.4} ${mouthRightX - 1.2} ${mouthCornerY + 0.5} Q 100 ${mouthBottomY + 0.8} ${mouthLeftX + 1.2} ${mouthCornerY + 0.5} Z`;
  const mouthCavityPath = `M ${mouthLeftX + 1.8} ${mouthCornerY + 0.4} Q 100 ${mouthTopY + 0.9} ${mouthRightX - 1.8} ${mouthCornerY + 0.4} Q 100 ${mouthBottomY + 1.2} ${mouthLeftX + 1.8} ${mouthCornerY + 0.4} Z`;
  const closedSmilePath = `M ${mouthLeftX} ${mouthCornerY} Q 100 ${mouthTopY + 4.2} ${mouthRightX} ${mouthCornerY}`;

  const renderAnimatedHumanSvg = (compactView: boolean) => {
    const idPrefix = `${uid}-${compactView ? 'c' : 'h'}`;
    const eyeScaleY = blinkAmount > 0.5 ? 0.08 : isLaughing ? 0.42 : 1;

    return (
      <svg
        viewBox="0 0 200 200"
        className="w-full h-full block"
        role="img"
        aria-label={avatarLabel}
      >
        <defs>
          {/* Soft studio portrait backdrop */}
          <radialGradient id={`${idPrefix}-bg`} cx="50%" cy="35%" r="72%">
            <stop offset="0%" stopColor={isFemale ? '#E6FAF0' : '#E2F7EB'} />
            <stop offset="65%" stopColor="#BEEFD0" />
            <stop offset="100%" stopColor="#7FD8A1" />
          </radialGradient>

          {/* Lifelike multi-stop warm skin gradient */}
          <radialGradient id={`${idPrefix}-skin`} cx="48%" cy="40%" r="60%">
            <stop offset="0%" stopColor={isFemale ? '#B8764C' : '#A96942'} />
            <stop offset="55%" stopColor={isFemale ? '#945732' : '#854B2B'} />
            <stop offset="100%" stopColor={isFemale ? '#6E3C1F' : '#5F3219'} />
          </radialGradient>

          {/* Neck shadow */}
          <linearGradient id={`${idPrefix}-neck`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor={isFemale ? '#67371C' : '#582D16'} />
            <stop offset="100%" stopColor={isFemale ? '#8F5330' : '#7C4527'} />
          </linearGradient>

          {/* Blazer / outfit */}
          <linearGradient id={`${idPrefix}-blazer`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={isFemale ? '#0D7840' : '#0B352C'} />
            <stop offset="100%" stopColor={isFemale ? '#064A26' : '#061F1A'} />
          </linearGradient>

          {/* Female emerald-and-gold draped hijab */}
          <linearGradient id={`${idPrefix}-hijab`} x1="15%" y1="0%" x2="85%" y2="100%">
            <stop offset="0%" stopColor="#0E8E49" />
            <stop offset="55%" stopColor="#066533" />
            <stop offset="100%" stopColor="#044422" />
          </linearGradient>

          {/* Hair / Beard */}
          <linearGradient id={`${idPrefix}-hair`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#251B18" />
            <stop offset="100%" stopColor="#120C0A" />
          </linearGradient>

          {/* Clip path for open mouth cavity */}
          <clipPath id={`${idPrefix}-mouthClip`}>
            <path d={mouthCavityPath} />
          </clipPath>
        </defs>

        {/* Portrait Backdrop */}
        <rect width="200" height="200" fill={`url(#${idPrefix}-bg)`} />

        {/* Subtle light bokeh halo */}
        <circle cx="100" cy="86" r="64" fill="#FFFFFF" opacity="0.28" />

        {/* Breathing Torso & Shoulders */}
        <g
          transform={`translate(0, ${
            !prefersReducedMotion ? (Math.sin(animTime * 1.9) * 1.1).toFixed(2) : '0'
          })`}
        >
          {/* Jacket / Shoulders */}
          <path
            d="M 24 202 C 28 164, 58 150, 100 150 C 142 150, 172 164, 176 202 Z"
            fill={`url(#${idPrefix}-blazer)`}
          />
          {/* Crisp white collared shirt V-neck */}
          <path d="M 78 152 L 100 192 L 122 152 Z" fill="#F8FAFC" />
          {/* Blazer lapels */}
          <path d="M 76 151 L 96 196 L 78 202 L 62 168 Z" fill={isFemale ? '#07522A' : '#082721'} />
          <path d="M 124 151 L 104 196 L 122 202 L 138 168 Z" fill={isFemale ? '#07522A' : '#082721'} />
          {/* Subtle gold academic lapel pin */}
          <circle cx="131" cy="176" r="2.6" fill="#EAB308" />

          {/* Neck */}
          <path
            d="M 84 128 L 84 156 Q 100 164 116 156 L 116 128 Z"
            fill={`url(#${idPrefix}-neck)`}
          />
          {/* Chin cast shadow onto neck */}
          <ellipse cx="100" cy="141" rx="18" ry="8" fill="#462210" opacity="0.34" />
        </g>

        {/* Animated Head & Facial Expression Group */}
        <g
          transform={`translate(0, ${headNodY.toFixed(2)}) rotate(${headTiltDeg.toFixed(2)} 100 110)`}
        >
          {/* Female Back Hijab Drape (behind ears/head) */}
          {isFemale && (
            <path
              d="M 46 92 C 42 52, 66 26, 100 26 C 134 26, 158 52, 154 92 L 160 154 C 144 172, 124 178, 100 176 C 76 178, 56 172, 40 154 Z"
              fill={`url(#${idPrefix}-hijab)`}
            />
          )}

          {/* Ears (visible on Male mentor, tucked cleanly under hijab for Female mentor) */}
          {!isFemale && (
            <>
              <ellipse cx="57" cy="96" rx="6.5" ry="12" fill={`url(#${idPrefix}-skin)`} />
              <path d="M 55.5 91 Q 54 96 56.5 101" stroke="#5A2F18" strokeWidth="1.5" fill="none" strokeLinecap="round" />
              <ellipse cx="143" cy="96" rx="6.5" ry="12" fill={`url(#${idPrefix}-skin)`} />
              <path d="M 144.5 91 Q 146 96 143.5 101" stroke="#5A2F18" strokeWidth="1.5" fill="none" strokeLinecap="round" />
            </>
          )}

          {/* Male Fade Haircut Base */}
          {!isFemale && (
            <path
              d="M 57 86 C 55 47, 74 30, 100 30 C 126 30, 145 47, 143 86 C 141 72, 134 59, 126 54 C 110 47, 90 47, 74 54 C 66 59, 59 72, 57 86 Z"
              fill={`url(#${idPrefix}-hair)`}
            />
          )}

          {/* Face / Head Silhouette (chin shifts slightly on wide mouth open) */}
          <path
            d={`M 60 88 C 60 56, 77 45, 100 45 C 123 45, 140 56, 140 88 C 140 118, 124 ${(141 + jawDropY * 0.72).toFixed(1)}, 100 ${(144 + jawDropY * 0.85).toFixed(1)} C 76 ${(141 + jawDropY * 0.72).toFixed(1)}, 60 118, 60 88 Z`}
            fill={`url(#${idPrefix}-skin)`}
          />

          {/* Subtle forehead & cheek volumetric lighting */}
          <ellipse cx="100" cy="68" rx="20" ry="10" fill="#D5956A" opacity="0.22" />
          <ellipse
            cx="74"
            cy={107 - (isLaughing ? 2.2 : 0)}
            rx="10"
            ry="6.5"
            fill={isFemale ? '#E07A68' : '#C96F56'}
            opacity={isLaughing ? 0.34 : 0.16}
          />
          <ellipse
            cx="126"
            cy={107 - (isLaughing ? 2.2 : 0)}
            rx="10"
            ry="6.5"
            fill={isFemale ? '#E07A68' : '#C96F56'}
            opacity={isLaughing ? 0.34 : 0.16}
          />

          {/* Female Soft Under-Scarf Band & Hijab Framing */}
          {isFemale && (
            <>
              <path
                d="M 59 74 C 65 50, 82 43, 100 43 C 118 43, 135 50, 141 74 C 132 58, 117 53, 100 53 C 83 53, 68 58, 59 74 Z"
                fill="#EAB308"
                opacity="0.92"
              />
              <path
                d="M 52 84 C 54 46, 74 30, 100 30 C 126 30, 146 46, 148 84 C 146 66, 134 52, 118 47 C 107 43, 93 43, 82 47 C 66 52, 54 66, 52 84 Z"
                fill={`url(#${idPrefix}-hijab)`}
              />
              {/* Soft hijab shawl fold crossing neck */}
              <path
                d="M 53 114 C 55 138, 72 155, 100 162 C 128 155, 145 138, 147 114 L 154 156 C 138 175, 118 182, 100 180 C 82 182, 62 175, 46 156 Z"
                fill={`url(#${idPrefix}-hijab)`}
              />
              <path
                d="M 59 135 Q 100 164 143 132"
                stroke="#FACC15"
                strokeWidth="1.4"
                fill="none"
                opacity="0.55"
              />
            </>
          )}

          {/* Male Hairline & Temple Trim */}
          {!isFemale && (
            <path
              d="M 60 76 C 63 57, 78 46, 100 46 C 122 46, 137 57, 140 76 C 134 62, 121 55, 100 55 C 79 55, 66 62, 60 76 Z"
              fill={`url(#${idPrefix}-hair)`}
            />
          )}

          {/* Expressive Eyebrows */}
          <g transform={`translate(0, ${browLiftY.toFixed(2)})`}>
            <path
              d={
                isFemale
                  ? 'M 68 78 Q 78 72 89 76.5'
                  : 'M 67 77.5 Q 78 73 90 76'
              }
              stroke="#1E1310"
              strokeWidth={isFemale ? '2.7' : '3.6'}
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={
                isFemale
                  ? 'M 111 76.5 Q 122 72 132 78'
                  : 'M 110 76 Q 122 73 133 77.5'
              }
              stroke="#1E1310"
              strokeWidth={isFemale ? '2.7' : '3.6'}
              strokeLinecap="round"
              fill="none"
            />
          </g>

          {/* Living Eyes (Sclera, Iris, Pupil Tracking, Catchlights & Eyelid Blink) */}
          {[
            { cx: 79, isLeft: true },
            { cx: 121, isLeft: false },
          ].map(({ cx, isLeft }) => (
            <g key={cx} transform={`translate(${cx}, 90)`}>
              {/* Soft upper eye socket crease */}
              <path
                d={isLeft ? 'M -11 -7 Q 0 -11 10 -6' : 'M -10 -6 Q 0 -11 11 -7'}
                stroke="#5A2E17"
                strokeWidth="1.2"
                fill="none"
                opacity="0.45"
              />

              {isLaughing && blinkAmount < 0.5 ? (
                /* Happy Duchenne smiling eyes */
                <g>
                  <path
                    d="M -10 1 Q 0 -7.5 10 1"
                    stroke="#1D120F"
                    strokeWidth="3.2"
                    strokeLinecap="round"
                    fill="none"
                  />
                  {isFemale && (
                    <path
                      d="M -10 0 L -12 -2.5 M 10 0 L 12 -2.5"
                      stroke="#1D120F"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                  )}
                </g>
              ) : (
                /* Open expressive eye scaled on blink */
                <g transform={`scale(1, ${eyeScaleY.toFixed(2)})`}>
                  {/* Sclera */}
                  <path
                    d="M -11 0 Q 0 -8.2 11 0 Q 0 7.2 -11 0 Z"
                    fill="#FFFFFF"
                  />
                  {/* Moving Iris & Pupil */}
                  <g transform={`translate(${gaze.x.toFixed(2)}, ${gaze.y.toFixed(2)})`}>
                    <circle cx="0" cy="0" r="4.9" fill="#3B2314" />
                    <circle cx="0" cy="0" r="2.7" fill="#0F0907" />
                    {/* Lively catchlights */}
                    <circle cx="-1.6" cy="-1.7" r="1.4" fill="#FFFFFF" opacity="0.92" />
                    <circle cx="1.4" cy="1.2" r="0.65" fill="#FFFFFF" opacity="0.6" />
                  </g>
                  {/* Upper lash line */}
                  <path
                    d="M -11.4 0.2 Q 0 -8.4 11.4 0.2"
                    stroke="#1A100D"
                    strokeWidth={isFemale ? '2.5' : '2.0'}
                    strokeLinecap="round"
                    fill="none"
                  />
                  {isFemale && (
                    <path
                      d={isLeft ? 'M -11.4 0.2 L -13.6 -2.2' : 'M 11.4 0.2 L 13.6 -2.2'}
                      stroke="#1A100D"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                    />
                  )}
                </g>
              )}

              {/* Closed eyelid line when blinking */}
              {blinkAmount >= 0.5 && (
                <path
                  d="M -11 0.5 Q 0 3.2 11 0.5"
                  stroke="#1A100D"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  fill="none"
                />
              )}
            </g>
          ))}

          {/* Realistic Sculpted Nose */}
          <path
            d="M 100 88 L 98.5 107 Q 95 112.5 92.5 111.5 M 100 113.5 Q 104 114.2 107.5 111.5"
            stroke="#592C16"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
            opacity="0.68"
          />
          {/* Subtle nose bridge highlight */}
          <path
            d="M 100 88 L 100 107"
            stroke="#DFAA82"
            strokeWidth="2.2"
            strokeLinecap="round"
            opacity="0.32"
          />
          {/* Soft nostrils */}
          <ellipse cx="95.5" cy="112" rx="1.8" ry="1.1" fill="#4A2210" opacity="0.6" />
          <ellipse cx="104.5" cy="112" rx="1.8" ry="1.1" fill="#4A2210" opacity="0.6" />

          {/* Male Jawline Beard & Mustache (anchored softly to jaw movement!) */}
          {!isFemale && (
            <g transform={`translate(0, ${(jawDropY * 0.45).toFixed(2)})`}>
              {/* Jaw beard framing chin */}
              <path
                d="M 60 98 C 60 124, 75 143, 100 145 C 125 143, 140 124, 140 98 C 138 114, 130 127, 118 134 C 110 139, 90 139, 82 134 C 70 127, 62 114, 60 98 Z"
                fill={`url(#${idPrefix}-hair)`}
                opacity="0.92"
              />
              {/* Neat chin goatee patch */}
              <path
                d="M 92 135 Q 100 143 108 135 Q 100 139 92 135 Z"
                fill={`url(#${idPrefix}-hair)`}
                opacity="0.88"
              />
              {/* Neat trimmed mustache above upper lip */}
              <path
                d={`M 85 ${(122.2 - smileLift * 0.25).toFixed(1)} Q 94 ${(118.4 - smileLift * 0.25).toFixed(1)} 100 ${(120.5 - smileLift * 0.25).toFixed(1)} Q 106 ${(118.4 - smileLift * 0.25).toFixed(1)} 115 ${(122.2 - smileLift * 0.25).toFixed(1)} Q 107 ${(123.5 - smileLift * 0.25).toFixed(1)} 100 ${(122.4 - smileLift * 0.25).toFixed(1)} Q 93 ${(123.5 - smileLift * 0.25).toFixed(1)} 85 ${(122.2 - smileLift * 0.25).toFixed(1)} Z`}
                fill={`url(#${idPrefix}-hair)`}
                opacity="0.92"
              />
            </g>
          )}

          {/* Expressive Real-Time Lip-Synced Mouth */}
          <g data-mouth-open={mouthOpen.toFixed(2)}>
            {mouthOpen > 0.06 ? (
              <>
                {/* Dark oral cavity */}
                <path d={mouthCavityPath} fill="#3B1014" />

                {/* Teeth + Tongue clipped inside mouth cavity */}
                <g clipPath={`url(#${idPrefix}-mouthClip)`}>
                  {/* Upper teeth arc */}
                  <rect
                    x={mouthLeftX}
                    y={mouthTopY - 1.2}
                    width={mouthRightX - mouthLeftX}
                    height={isLaughing ? 5.6 : 4.2}
                    rx="2"
                    fill="#F8FAFC"
                  />
                  {/* Soft tongue during speech / laughter */}
                  <ellipse
                    cx="100"
                    cy={mouthBottomY + 0.5}
                    rx="8.5"
                    ry="4.2"
                    fill="#C95E67"
                  />
                  {/* Lower teeth glimpse when laughing widely */}
                  {isLaughing && (
                    <rect
                      x={mouthLeftX + 4}
                      y={mouthBottomY - 2.6}
                      width={mouthRightX - mouthLeftX - 8}
                      height="3.2"
                      rx="1.5"
                      fill="#F1F5F9"
                    />
                  )}
                </g>

                {/* Upper & Lower realistic lips */}
                <path
                  d={upperLipOuterPath}
                  fill={isFemale ? '#8F313D' : '#6A3027'}
                />
                <path
                  d={lowerLipOuterPath}
                  fill={isFemale ? '#A9444E' : '#7D3E33'}
                />
              </>
            ) : (
              /* Warm natural closed smile */
              <>
                <path
                  d={upperLipOuterPath}
                  fill={isFemale ? '#8F313D' : '#6A3027'}
                />
                <path
                  d={`M ${mouthLeftX + 1.5} ${mouthCornerY + 0.2} Q 100 ${mouthTopY + 7.2} ${mouthRightX - 1.5} ${mouthCornerY + 0.2} Q 100 ${mouthTopY + 3.2} ${mouthLeftX + 1.5} ${mouthCornerY + 0.2} Z`}
                  fill={isFemale ? '#A9444E' : '#7D3E33'}
                />
                <path
                  d={closedSmilePath}
                  stroke="#3E1813"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  fill="none"
                />
              </>
            )}

            {/* Smiling corner dimples during laugh or smile */}
            {(isLaughing || listening) && (
              <>
                <path
                  d={`M ${(mouthLeftX - 2.2).toFixed(1)} ${(mouthCornerY - 2.2).toFixed(1)} Q ${(mouthLeftX - 4.2).toFixed(1)} ${(mouthCornerY + 1.4).toFixed(1)} ${(mouthLeftX - 1.6).toFixed(1)} ${(mouthCornerY + 4.4).toFixed(1)}`}
                  stroke="#5A2D16"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                  fill="none"
                  opacity="0.45"
                />
                <path
                  d={`M ${(mouthRightX + 2.2).toFixed(1)} ${(mouthCornerY - 2.2).toFixed(1)} Q ${(mouthRightX + 4.2).toFixed(1)} ${(mouthCornerY + 1.4).toFixed(1)} ${(mouthRightX + 1.6).toFixed(1)} ${(mouthCornerY + 4.4).toFixed(1)}`}
                  stroke="#5A2D16"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                  fill="none"
                  opacity="0.45"
                />
              </>
            )}
          </g>
        </g>
      </svg>
    );
  };

  if (size === 'compact') {
    return (
      <div
        data-voice-gender={gender}
        data-expression={expression}
        data-mouth-open={mouthOpen.toFixed(2)}
        className="relative w-20 h-20 mx-auto flex items-center justify-center"
      >
        <button
          type="button"
          onClick={handleMentorTap}
          title="Tap mentor to smile & laugh"
          aria-label={`Interact with ${avatarLabel}`}
          className="relative w-20 h-20 rounded-full zacast-ai-ring p-[3px] shadow-md cursor-pointer transition-transform active:scale-95"
        >
          <div className="w-full h-full rounded-full border-2 border-white dark:border-slate-900 overflow-hidden bg-[#DFF7E8] flex items-center justify-center">
            {renderAnimatedHumanSvg(true)}
          </div>
        </button>
      </div>
    );
  }

  return (
    <div
      data-voice-gender={gender}
      data-expression={expression}
      data-mouth-open={mouthOpen.toFixed(2)}
      className="relative flex items-center justify-center select-none"
    >
      {/* Ambient aura behind living mentor */}
      <motion.div
        animate={
          prefersReducedMotion
            ? { opacity: 0.3 }
            : {
                scale:
                  speaking || isLaughing
                    ? [1, 1.16, 1]
                    : listening
                      ? [1, 1.09, 1]
                      : [1, 1.03, 1],
                opacity:
                  speaking || isLaughing
                    ? [0.45, 0.82, 0.45]
                    : listening
                      ? [0.3, 0.56, 0.3]
                      : [0.22, 0.34, 0.22],
              }
        }
        transition={{
          duration: speaking || isLaughing ? 1.05 : listening ? 1.7 : 3.2,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        className="absolute w-48 h-48 sm:w-52 sm:h-52 rounded-full bg-[#3CE877]/35 blur-xl pointer-events-none"
      />

      {/* Live voice ripple ring when speaking, laughing or listening */}
      {(speaking || listening || isLaughing) && !prefersReducedMotion && (
        <motion.div
          animate={{
            scale: speaking || isLaughing ? [1, 1.24] : [1, 1.15],
            opacity: speaking || isLaughing ? [0.65, 0] : [0.45, 0],
          }}
          transition={{
            duration: speaking || isLaughing ? 1.15 : 1.6,
            repeat: Infinity,
            ease: 'easeOut',
          }}
          className="absolute w-40 h-40 sm:w-44 sm:h-44 rounded-full border-2 border-[#19C45B] pointer-events-none"
        />
      )}

      {/* Living Interactive Human Mentor Ring */}
      <motion.button
        type="button"
        onClick={handleMentorTap}
        aria-label={`Interact with ${avatarLabel}`}
        title="Tap mentor to laugh & smile"
        animate={{
          scale: prefersReducedMotion
            ? 1
            : isLaughing
              ? 1.05
              : speaking
                ? 1.02 + mouthOpen * 0.025
                : listening
                  ? 1 + Math.min(0.05, audioLevel * 0.09)
                  : 1,
        }}
        transition={{ type: 'spring', stiffness: 220, damping: 20 }}
        className="relative w-40 h-40 sm:w-44 sm:h-44 rounded-full p-[4px] bg-gradient-to-tr from-[#00A859] via-[#E8C41E] to-[#29D66A] shadow-[0_10px_30px_rgba(0,132,61,0.28)] cursor-pointer focus:outline-none focus-visible:ring-4 focus-visible:ring-white/80"
      >
        <div className="relative w-full h-full rounded-full border-[3px] border-white overflow-hidden bg-[#D9F4E3]">
          {renderAnimatedHumanSvg(false)}

          {/* Subtle speaking cadence equalizer tucked at the bottom collar edge */}
          {(speaking || isLaughing) && (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-[#004D20]/75 via-[#004D20]/25 to-transparent flex items-end justify-center gap-1 pb-1"
            >
              {MINI_EQ_WEIGHTS.map((weight, idx) => {
                const wave = Math.abs(Math.sin((waveTick + idx * 1.5) * 0.72));
                const levelBoost = Math.max(0.28, smoothSpeech || 0.55);
                const barH = Math.max(4, Math.round((0.25 + wave * levelBoost * 0.85) * weight * 13));
                return (
                  <span
                    key={idx}
                    style={{ height: `${barH}px` }}
                    className="w-1 rounded-full bg-[#A6F7C2] transition-[height] duration-75"
                  />
                );
              })}
            </div>
          )}

          {/* Subtle attentive shimmer when thinking */}
          {thinking && (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-amber-500/35 to-transparent pointer-events-none"
            />
          )}
        </div>
      </motion.button>
    </div>
  );
};
