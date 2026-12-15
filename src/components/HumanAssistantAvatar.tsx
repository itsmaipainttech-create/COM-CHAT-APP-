import React, { useState } from 'react';
import { User } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import maleAvatarImg from '../assets/images/ai_avatar_male_1797342067237.jpg';
import femaleAvatarImg from '../assets/images/ai_avatar_female_1797342067120.jpg';
import type { AIVoiceGender } from '../lib/aiVoiceClient';

interface HumanAssistantAvatarProps {
  gender: AIVoiceGender;
  speaking?: boolean;
  listening?: boolean;
  thinking?: boolean;
  audioLevel?: number;
  waveTick?: number;
  size?: 'hero' | 'compact';
}

const MINI_EQ_WEIGHTS = [0.45, 0.8, 1.0, 0.78, 0.45];

export const HumanAssistantAvatar: React.FC<HumanAssistantAvatarProps> = ({
  gender,
  speaking = false,
  listening = false,
  thinking = false,
  audioLevel = 0,
  waveTick = 0,
  size = 'hero',
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [failedSrcs, setFailedSrcs] = useState<Record<string, boolean>>({});

  const isFemale = gender === 'female';
  const avatarSrc = isFemale ? femaleAvatarImg : maleAvatarImg;
  const avatarAlt = isFemale
    ? 'ZACAST AI Female Mentor Portrait'
    : 'ZACAST AI Male Mentor Portrait';
  const hasFailed = Boolean(failedSrcs[avatarSrc]);

  const speakingTilt =
    !prefersReducedMotion && speaking
      ? Math.sin(waveTick * 0.42) * 1.4
      : 0;
  const speakingLift =
    !prefersReducedMotion && speaking
      ? Math.abs(Math.sin(waveTick * 0.65)) * -2.2
      : 0;

  const scaleFactor = prefersReducedMotion
    ? 1
    : speaking
      ? 1.035 + Math.abs(Math.sin(waveTick * 0.7)) * 0.02
      : listening
        ? 1 + Math.min(0.055, audioLevel * 0.1)
        : 1;

  if (size === 'compact') {
    return (
      <div
        data-voice-gender={gender}
        className="relative w-20 h-20 mx-auto flex items-center justify-center"
      >
        <div className="relative w-20 h-20 rounded-full zacast-ai-ring p-[3px] shadow-md">
          <div className="w-full h-full rounded-full border-2 border-white dark:border-slate-900 overflow-hidden bg-[#DFF7E8] flex items-center justify-center">
            {hasFailed ? (
              <div className="w-full h-full bg-gradient-to-br from-[#00843D] to-[#005B28] text-white flex items-center justify-center">
                <User className="w-8 h-8" />
              </div>
            ) : (
              <img
                key={avatarSrc}
                src={avatarSrc}
                alt={avatarAlt}
                referrerPolicy="no-referrer"
                onError={() =>
                  setFailedSrcs((prev) => ({ ...prev, [avatarSrc]: true }))
                }
                className={`w-full h-full object-cover ${
                  isFemale
                    ? 'scale-[1.06] object-[50%_20%]'
                    : 'scale-[1.16] object-[50%_26%]'
                }`}
              />
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-voice-gender={gender}
      className="relative flex items-center justify-center select-none"
    >
      {/* Ambient aura behind portrait */}
      <motion.div
        animate={
          prefersReducedMotion
            ? { opacity: 0.3 }
            : {
                scale: speaking
                  ? [1, 1.16, 1]
                  : listening
                    ? [1, 1.09, 1]
                    : [1, 1.03, 1],
                opacity: speaking
                  ? [0.45, 0.82, 0.45]
                  : listening
                    ? [0.3, 0.56, 0.3]
                    : [0.22, 0.34, 0.22],
              }
        }
        transition={{
          duration: speaking ? 1.05 : listening ? 1.7 : 3.2,
          repeat: Infinity,
          ease: 'easeInOut',
        }}
        className="absolute w-48 h-48 sm:w-52 sm:h-52 rounded-full bg-[#3CE877]/35 blur-xl pointer-events-none"
      />

      {/* Live voice ripple ring when speaking or listening */}
      {(speaking || listening) && !prefersReducedMotion && (
        <motion.div
          animate={{
            scale: speaking ? [1, 1.24] : [1, 1.15],
            opacity: speaking ? [0.65, 0] : [0.45, 0],
          }}
          transition={{
            duration: speaking ? 1.15 : 1.6,
            repeat: Infinity,
            ease: 'easeOut',
          }}
          className="absolute w-40 h-40 sm:w-44 sm:h-44 rounded-full border-2 border-[#19C45B] pointer-events-none"
        />
      )}

      {/* Portrait ring with subtle conversational cadence */}
      <motion.div
        animate={{
          scale: scaleFactor,
          rotate: speakingTilt,
          y: speakingLift,
        }}
        transition={{ type: 'spring', stiffness: 220, damping: 20 }}
        className="relative w-40 h-40 sm:w-44 sm:h-44 rounded-full p-[4px] bg-gradient-to-tr from-[#00A859] via-[#E8C41E] to-[#29D66A] shadow-[0_10px_30px_rgba(0,132,61,0.28)]"
      >
        <div className="relative w-full h-full rounded-full border-[3px] border-white overflow-hidden bg-[#D9F4E3]">
          {hasFailed ? (
            <div
              key={`fallback-${gender}`}
              className="w-full h-full bg-gradient-to-br from-[#00843D] to-[#005B28] text-white flex items-center justify-center"
            >
              <User className="w-14 h-14" />
            </div>
          ) : (
            <motion.img
              key={avatarSrc}
              src={avatarSrc}
              alt={avatarAlt}
              referrerPolicy="no-referrer"
              onError={() =>
                setFailedSrcs((prev) => ({ ...prev, [avatarSrc]: true }))
              }
              initial={{ opacity: 0.78, scale: isFemale ? 1.03 : 1.12 }}
              animate={{
                opacity: 1,
                scale: speaking
                  ? [
                      isFemale ? 1.06 : 1.16,
                      isFemale ? 1.085 : 1.185,
                      isFemale ? 1.06 : 1.16,
                    ]
                  : isFemale
                    ? 1.06
                    : 1.16,
              }}
              transition={{
                opacity: { duration: 0.18 },
                scale: speaking
                  ? { duration: 0.9, repeat: Infinity, ease: 'easeInOut' }
                  : { duration: 0.2 },
              }}
              className={`w-full h-full object-cover ${
                isFemale ? 'object-[50%_20%]' : 'object-[50%_26%]'
              }`}
            />
          )}

          {/* Subtle speaking cadence equalizer tucked at the lower collar edge (never covering the face) */}
          {speaking && (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#004D20]/80 via-[#004D20]/30 to-transparent flex items-end justify-center gap-1 pb-1.5"
            >
              {MINI_EQ_WEIGHTS.map((weight, idx) => {
                const wave = Math.abs(Math.sin((waveTick + idx * 1.5) * 0.72));
                const barH = Math.max(4, Math.round((0.35 + wave * 0.65) * weight * 14));
                return (
                  <span
                    key={idx}
                    style={{ height: `${barH}px` }}
                    className="w-1 rounded-full bg-[#A6F7C2] transition-[height] duration-100"
                  />
                );
              })}
            </div>
          )}

          {/* Subtle attentive scrim shimmer when thinking */}
          {thinking && (
            <div
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-amber-500/35 to-transparent pointer-events-none"
            />
          )}
        </div>
      </motion.div>
    </div>
  );
};
