import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Pause, Play } from 'lucide-react';
import { Avatar } from './Avatar';

interface VoiceMessagePlayerProps {
  src: string;
  seedKey: string;
  senderName: string;
  senderAvatarUrl?: string | null;
  isMine: boolean;
  isPlayed?: boolean;
  onFirstPlay?: () => void;
}

const BAR_COUNT = 28;
const SPEEDS = [1, 1.5, 2] as const;

export function buildVoiceWaveform(seedKey: string, count = BAR_COUNT): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seedKey.length; i++) {
    hash ^= seedKey.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const norm = Math.abs(hash) % 100;
    // Envelope keeps edges slightly lower and middle expressive like real voice audio
    const envelope = 0.55 + 0.45 * Math.sin(((i + 1) / (count + 1)) * Math.PI);
    const heightPct = Math.round(24 + (norm / 100) * 76 * envelope);
    bars.push(Math.min(100, Math.max(22, heightPct)));
  }
  return bars;
}

export function formatVoiceDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const VoiceMessagePlayer: React.FC<VoiceMessagePlayerProps> = ({
  src,
  seedKey,
  senderName,
  senderAvatarUrl,
  isMine,
  isPlayed = false,
  onFirstPlay,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const notifiedPlayRef = useRef(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasPlayed, setHasPlayed] = useState(isMine || isPlayed);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(0);

  const bars = useMemo(() => buildVoiceWaveform(seedKey), [seedKey]);
  const currentSpeed = SPEEDS[speedIdx];
  const progressRatio = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = currentSpeed;
  }, [currentSpeed]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      if (audio) {
        audio.pause();
      }
    };
  }, []);

  const togglePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      try {
        await audio.play();
        setIsPlaying(true);
        setHasPlayed(true);
        if (!notifiedPlayRef.current) {
          notifiedPlayRef.current = true;
          onFirstPlay?.();
        }
      } catch {
        setIsPlaying(false);
      }
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const track = trackRef.current;
    const audio = audioRef.current;
    if (!track || !audio || !duration || !Number.isFinite(duration)) return;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const nextTime = ratio * duration;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const cycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSpeedIdx((i) => (i + 1) % SPEEDS.length);
  };

  const displayedSeconds = isPlaying || currentTime > 0 ? currentTime : duration;

  return (
    <div className="flex items-center gap-2.5 w-[230px] sm:w-[265px] max-w-full py-1 select-none">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
        onPause={() => setIsPlaying(false)}
      />

      {/* Play / Pause Trigger */}
      <button
        type="button"
        onClick={(e) => void togglePlay(e)}
        aria-label={isPlaying ? 'Pause voice message' : 'Play voice message'}
        className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-95 cursor-pointer ${
          isMine
            ? 'text-[#0B2348] dark:text-emerald-200 hover:bg-black/5 dark:hover:bg-white/10'
            : 'text-[#087A45] dark:text-emerald-300 hover:bg-black/5 dark:hover:bg-white/10'
        }`}
      >
        {isPlaying ? (
          <Pause className="w-5 h-5 fill-current" />
        ) : (
          <Play className="w-5 h-5 fill-current translate-x-0.5" />
        )}
      </button>

      {/* Interactive Waveform + Duration */}
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div
          ref={trackRef}
          onClick={handleSeek}
          role="slider"
          aria-label="Voice note progress"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration || 0)}
          aria-valuenow={Math.round(currentTime)}
          tabIndex={0}
          className="relative h-7 flex items-center gap-[2px] cursor-pointer"
        >
          {/* Scrubber indicator dot */}
          <span
            className={`absolute top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full shadow-xs pointer-events-none transition-[left] duration-75 ${
              hasPlayed ? 'bg-[#087A45] dark:bg-emerald-400' : 'bg-[#0EA5E9]'
            }`}
            style={{ left: `calc(${progressRatio * 100}% - 5px)` }}
          />
          {bars.map((heightPct, idx) => {
            const barPos = idx / Math.max(1, bars.length - 1);
            const active = barPos <= progressRatio;
            return (
              <span
                key={idx}
                className={`flex-1 min-w-[2px] rounded-full transition-colors ${
                  active
                    ? hasPlayed
                      ? 'bg-[#087A45] dark:bg-emerald-400'
                      : 'bg-[#0EA5E9]'
                    : 'bg-slate-400/45 dark:bg-slate-500/50'
                }`}
                style={{ height: `${heightPct}%` }}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
          <span>{formatVoiceDuration(displayedSeconds)}</span>
          {(isPlaying || speedIdx > 0) && (
            <button
              type="button"
              onClick={cycleSpeed}
              className="px-1.5 py-0.5 rounded-full bg-black/10 dark:bg-white/15 font-bold text-[10px] cursor-pointer leading-none"
            >
              {currentSpeed}x
            </button>
          )}
        </div>
      </div>

      {/* Sender Avatar with Corner Mic Badge */}
      <div className="relative shrink-0">
        <Avatar src={senderAvatarUrl} name={senderName} size="sm" />
        <span
          className={`absolute -bottom-0.5 -left-1 w-4 h-4 rounded-full flex items-center justify-center ring-2 ${
            isMine
              ? 'ring-[#D9FDD3] dark:ring-[#0B3B2B]'
              : 'ring-white dark:ring-slate-800'
          } ${
            hasPlayed
              ? 'bg-[#087A45] text-white'
              : 'bg-[#0EA5E9] text-white'
          }`}
        >
          <Mic className="w-2.5 h-2.5" />
        </span>
      </div>
    </div>
  );
};
