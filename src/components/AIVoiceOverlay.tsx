import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  Mic,
  MicOff,
  Radio,
  Send,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { AIChatMessage } from '../lib/aiAssistant';
import {
  AI_VOICE_PRESETS,
  LiveAudioPlayer,
  blobToBase64,
  buildLiveWebSocketUrl,
  downsampleTo16kHz,
  float32ToInt16Base64,
  playAudioBase64,
  sendAIVoiceTurn,
  speakWithBrowserTTS,
  stopZacastSpeech,
  type AIVoicePreset,
} from '../lib/aiVoiceClient';

interface AIVoiceOverlayProps {
  history: AIChatMessage[];
  selectedVoice: AIVoicePreset;
  onChangeVoice: (voice: AIVoicePreset) => void;
  onTurnComplete: (userText: string, aiText: string) => void;
  onClose: () => void;
}

type VoiceEngineMode = 'live' | 'turn';
type VoiceStatus = 'connecting' | 'listening' | 'recording' | 'thinking' | 'speaking' | 'ready' | 'error';

export const AIVoiceOverlay: React.FC<AIVoiceOverlayProps> = ({
  history,
  selectedVoice,
  onChangeVoice,
  onTurnComplete,
  onClose,
}) => {
  const [engineMode, setEngineMode] = useState<VoiceEngineMode>(() =>
    buildLiveWebSocketUrl(selectedVoice) ? 'live' : 'turn'
  );
  const [status, setStatus] = useState<VoiceStatus>(() =>
    buildLiveWebSocketUrl(selectedVoice) ? 'connecting' : 'ready'
  );
  const [muted, setMuted] = useState(false);
  const [userCaption, setUserCaption] = useState('');
  const [aiCaption, setAiCaption] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);

  // Refs prevent stale closures inside ScriptProcessor & WebSocket callbacks
  const wsRef = useRef<WebSocket | null>(null);
  const playerRef = useRef<LiveAudioPlayer | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const mutedRef = useRef(false);
  const userTranscriptAccRef = useRef('');
  const aiTranscriptAccRef = useRef('');
  const onTurnCompleteRef = useRef(onTurnComplete);
  const historyRef = useRef(history);
  const voiceRef = useRef(selectedVoice);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const mountedRef = useRef(true);

  useEffect(() => {
    onTurnCompleteRef.current = onTurnComplete;
  }, [onTurnComplete]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    voiceRef.current = selectedVoice;
  }, [selectedVoice]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const stopLiveResources = useCallback(() => {
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      void inputAudioCtxRef.current.close().catch(() => {});
    }
    inputAudioCtxRef.current = null;

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }

    if (playerRef.current) {
      playerRef.current.close();
      playerRef.current = null;
    }
  }, []);

  const stopTurnRecorder = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore
      }
    }
    mediaRecorderRef.current = null;
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
  }, []);

  const commitTurnIfPresent = useCallback(() => {
    const u = userTranscriptAccRef.current.trim();
    const a = aiTranscriptAccRef.current.trim();
    if (u || a) {
      onTurnCompleteRef.current(u || '(Voice message)', a || '(Voice reply)');
    }
    userTranscriptAccRef.current = '';
    aiTranscriptAccRef.current = '';
  }, []);

  // Real-time Gemini Live connection lifecycle
  useEffect(() => {
    mountedRef.current = true;
    const wsUrl = buildLiveWebSocketUrl(selectedVoice);

    if (!wsUrl) {
      setEngineMode('turn');
      setStatus('ready');
      return () => {
        mountedRef.current = false;
        stopTurnRecorder();
        stopZacastSpeech();
      };
    }

    setEngineMode('live');
    setStatus('connecting');
    setErrorMessage(null);
    userTranscriptAccRef.current = '';
    aiTranscriptAccRef.current = '';

    let cancelled = false;
    let openedOnce = false;
    const player = new LiveAudioPlayer();
    playerRef.current = player;

    const fallbackToTurnMode = () => {
      if (cancelled || !mountedRef.current) return;
      stopLiveResources();
      setEngineMode('turn');
      setStatus('ready');
      setErrorMessage(null);
    };

    const connectTimer = window.setTimeout(() => {
      if (!openedOnce && !cancelled) {
        fallbackToTurnMode();
      }
    }, 4500);

    const startLiveSession = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;

        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          fallbackToTurnMode();
          return;
        }
        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        inputAudioCtxRef.current = inputCtx;
        if (inputCtx.state === 'suspended') {
          void inputCtx.resume().catch(() => {});
        }

        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        processorRef.current = processor;
        source.connect(processor);
        processor.connect(inputCtx.destination);

        processor.onaudioprocess = (event) => {
          if (cancelled || mutedRef.current) {
            setAudioLevel(0);
            return;
          }
          const rawSamples = event.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < rawSamples.length; i += 16) {
            sumSq += rawSamples[i] * rawSamples[i];
          }
          const rms = Math.sqrt(sumSq / Math.max(1, Math.floor(rawSamples.length / 16)));
          setAudioLevel(Math.min(1, rms * 6));

          const activeWs = wsRef.current;
          if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
          const resampled = downsampleTo16kHz(rawSamples, inputCtx.sampleRate);
          const base64 = float32ToInt16Base64(resampled);
          activeWs.send(JSON.stringify({ type: 'audio', data: base64 }));
        };

        ws.onopen = () => {
          openedOnce = true;
          window.clearTimeout(connectTimer);
        };

        ws.onmessage = (event) => {
          if (cancelled || !mountedRef.current) return;
          try {
            const msg = JSON.parse(event.data as string) as {
              type?: string;
              data?: string;
              text?: string;
              message?: string;
            };
            if (msg.type === 'ready') {
              setStatus('listening');
              setErrorMessage(null);
            } else if (msg.type === 'inputTranscript' && msg.text) {
              if (!userTranscriptAccRef.current) {
                aiTranscriptAccRef.current = '';
              }
              userTranscriptAccRef.current += msg.text;
              setUserCaption(userTranscriptAccRef.current.trim());
              setStatus('listening');
            } else if (msg.type === 'outputTranscript' && msg.text) {
              aiTranscriptAccRef.current += msg.text;
              setAiCaption(aiTranscriptAccRef.current.trim());
            } else if (msg.type === 'audio' && msg.data) {
              setStatus('speaking');
              player.enqueueBase64Pcm(msg.data, () => {
                if (mountedRef.current && !cancelled) {
                  setStatus('listening');
                }
              });
            } else if (msg.type === 'interrupted') {
              player.interrupt();
              setStatus('listening');
            } else if (msg.type === 'turnComplete') {
              commitTurnIfPresent();
            } else if (msg.type === 'error') {
              if (!openedOnce) {
                fallbackToTurnMode();
              } else {
                setErrorMessage(msg.message || 'Voice connection error.');
              }
            }
          } catch {
            // Ignore malformed message
          }
        };

        ws.onerror = () => {
          if (!openedOnce) {
            fallbackToTurnMode();
          }
        };

        ws.onclose = () => {
          window.clearTimeout(connectTimer);
          if (!openedOnce) {
            fallbackToTurnMode();
          } else if (mountedRef.current && !cancelled) {
            commitTurnIfPresent();
          }
        };
      } catch (err) {
        window.clearTimeout(connectTimer);
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Microphone permission denied. Please allow mic access to use ZACAST Voice Chat.'
            : 'Could not start microphone for voice chat.';
        if (mountedRef.current && !cancelled) {
          setErrorMessage(msg);
          setStatus('error');
        }
      }
    };

    void startLiveSession();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.clearTimeout(connectTimer);
      commitTurnIfPresent();
      stopLiveResources();
      stopTurnRecorder();
      stopZacastSpeech();
    };
  }, [commitTurnIfPresent, selectedVoice, stopLiveResources, stopTurnRecorder]);

  // Voice-Turn Recorder controls (used automatically on Capacitor APK / GitHub Pages or if Live WS falls back)
  const startTurnRecording = async () => {
    if (status === 'thinking') return;
    stopZacastSpeech();
    setErrorMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        if (chunks.length === 0 || !mountedRef.current) {
          setStatus('ready');
          return;
        }
        const blob = new Blob(chunks, { type: mimeType });
        if (blob.size < 400) {
          setStatus('ready');
          return;
        }
        setStatus('thinking');
        try {
          const base64 = await blobToBase64(blob);
          const result = await sendAIVoiceTurn({
            audioBase64: base64,
            mimeType: mimeType.split(';')[0],
            voiceName: voiceRef.current,
            history: historyRef.current,
          });
          if (!mountedRef.current) return;
          setUserCaption(result.transcript);
          setAiCaption(result.reply);
          onTurnCompleteRef.current(result.transcript, result.reply);

          setStatus('speaking');
          if (result.audioBase64) {
            await playAudioBase64(result.audioBase64, result.mimeType || 'audio/wav');
          } else {
            await speakWithBrowserTTS(result.reply);
          }
          if (mountedRef.current) setStatus('ready');
        } catch (err) {
          if (!mountedRef.current) return;
          setErrorMessage(err instanceof Error ? err.message : 'Voice request failed.');
          setStatus('ready');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setStatus('recording');
    } catch {
      setErrorMessage('Microphone permission is required for voice chat.');
      setStatus('error');
    }
  };

  const stopAndSendTurnRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  };

  const handleToggleMute = () => {
    if (engineMode === 'live') {
      const next = !muted;
      setMuted(next);
      if (next && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'audioStreamEnd' }));
      }
      return;
    }

    if (status === 'recording') {
      stopAndSendTurnRecording();
    } else if (status === 'speaking') {
      stopZacastSpeech();
      setStatus('ready');
    } else {
      void startTurnRecording();
    }
  };

  const handleClose = () => {
    commitTurnIfPresent();
    stopLiveResources();
    stopTurnRecorder();
    stopZacastSpeech();
    onClose();
  };

  const statusText =
    status === 'connecting'
      ? 'Connecting to ZACAST Voice...'
      : status === 'listening'
        ? muted
          ? 'Microphone muted'
          : 'Listening... Speak naturally'
        : status === 'recording'
          ? 'Recording... Tap Send when done'
          : status === 'thinking'
            ? 'ZACAST AI is thinking...'
            : status === 'speaking'
              ? 'ZACAST AI is speaking...'
              : status === 'error'
                ? 'Microphone unavailable'
                : 'Tap the mic button to speak';

  const orbScale =
    status === 'speaking'
      ? 1.14
      : status === 'listening' || status === 'recording'
        ? 1 + Math.min(0.22, audioLevel * 0.25)
        : 1;

  return (
    <div
      role="dialog"
      aria-label="ZACAST AI Voice Chat"
      className="fixed inset-0 z-50 bg-gradient-to-b from-[#07111A] via-[#0B141A] to-[#061816] text-white flex flex-col justify-between p-4 sm:p-6 overflow-hidden"
    >
      {/* Top Bar */}
      <div className="flex flex-col gap-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full zacast-ai-ring p-[2px] shrink-0">
              <div className="w-full h-full rounded-full bg-[#0B141A] flex items-center justify-center">
                <AudioLines className="w-4 h-4 text-emerald-300" />
              </div>
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight truncate">ZACAST AI Voice</p>
              <p className="text-[11px] text-emerald-300/85 flex items-center gap-1">
                <Radio className="w-3 h-3" />
                {engineMode === 'live' ? 'Gemini Live Audio' : 'Voice Chat'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Close voice chat"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Preset Voice Selector */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
          <span className="text-[11px] text-slate-400 font-semibold shrink-0 mr-1 inline-flex items-center gap-1">
            <Volume2 className="w-3.5 h-3.5 text-emerald-400" /> Voice:
          </span>
          {AI_VOICE_PRESETS.map((preset) => {
            const active = selectedVoice === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangeVoice(preset.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#00A884] text-[#07111A]'
                    : 'bg-white/10 text-slate-300 hover:bg-white/15'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Center Animated Gemini-style Orb & Live Captions */}
      <div className="flex-1 flex flex-col items-center justify-center gap-6 min-h-0 px-2">
        <div className="relative flex items-center justify-center">
          {/* Outer Halo */}
          <motion.div
            animate={{
              scale: status === 'speaking' ? [1, 1.28, 1] : status === 'listening' || status === 'recording' ? [1, 1.15, 1] : 1,
              opacity: status === 'speaking' ? [0.45, 0.85, 0.45] : status === 'listening' || status === 'recording' ? [0.3, 0.6, 0.3] : 0.25,
            }}
            transition={{ duration: status === 'speaking' ? 1.4 : 2.2, repeat: Infinity, ease: 'easeInOut' }}
            className="absolute w-56 h-56 sm:w-64 sm:h-64 rounded-full bg-gradient-to-tr from-[#00A884]/35 via-sky-500/25 to-emerald-300/35 blur-2xl pointer-events-none"
          />

          {/* Interactive Voice Orb */}
          <motion.button
            type="button"
            onClick={engineMode === 'turn' ? handleToggleMute : undefined}
            animate={{ scale: orbScale }}
            transition={{ type: 'spring', stiffness: 180, damping: 16 }}
            aria-label={engineMode === 'turn' ? 'Tap voice orb to speak' : 'ZACAST AI live voice orb'}
            className="relative w-40 h-40 sm:w-48 sm:h-48 rounded-full zacast-ai-ring p-[4px] shadow-2xl cursor-pointer focus:outline-none"
          >
            <div className="w-full h-full rounded-full bg-gradient-to-br from-[#0D2136] via-[#0B141A] to-[#083A2E] flex flex-col items-center justify-center gap-2 border border-white/15">
              {status === 'thinking' ? (
                <Sparkles className="w-10 h-10 text-emerald-300 animate-spin" />
              ) : status === 'speaking' ? (
                <AudioLines className="w-11 h-11 text-emerald-300 animate-pulse" />
              ) : (
                <Sparkles className="w-10 h-10 text-emerald-300" />
              )}
              <span className="text-[11px] font-bold tracking-wide uppercase text-emerald-200/90">
                {status === 'speaking'
                  ? 'Speaking'
                  : status === 'recording'
                    ? 'Recording'
                    : status === 'thinking'
                      ? 'Thinking'
                      : status === 'listening'
                        ? muted
                          ? 'Muted'
                          : 'Listening'
                        : 'ZACAST AI'}
              </span>
            </div>
          </motion.button>
        </div>

        <p className="text-sm font-semibold text-emerald-200 text-center">{statusText}</p>

        {/* Live Captions */}
        <div className="w-full max-w-md space-y-2 max-h-40 overflow-y-auto px-1">
          {errorMessage && (
            <div className="rounded-xl bg-red-950/70 border border-red-500/40 px-3.5 py-2.5 text-xs text-red-200 text-center">
              {errorMessage}
            </div>
          )}
          {userCaption && (
            <div className="rounded-xl bg-white/10 px-3.5 py-2 text-xs text-slate-100">
              <span className="font-bold text-emerald-300">You: </span>
              {userCaption}
            </div>
          )}
          {aiCaption && (
            <div className="rounded-xl bg-[#005C4B]/45 border border-emerald-400/20 px-3.5 py-2 text-xs text-white">
              <span className="font-bold text-emerald-300">ZACAST AI: </span>
              {aiCaption}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Controls */}
      <div className="flex items-center justify-center gap-5 pb-3 shrink-0">
        {engineMode === 'live' ? (
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors shadow-lg ${
              muted
                ? 'bg-amber-500/25 border border-amber-400/50 text-amber-200'
                : 'bg-white/15 hover:bg-white/25 text-white'
            }`}
          >
            {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleToggleMute}
            disabled={status === 'thinking'}
            aria-label={
              status === 'recording'
                ? 'Send voice message'
                : status === 'speaking'
                  ? 'Stop speaking'
                  : 'Start speaking'
            }
            className={`w-16 h-16 rounded-full flex items-center justify-center cursor-pointer transition-transform active:scale-95 shadow-xl disabled:opacity-50 ${
              status === 'recording'
                ? 'bg-[#00A884] text-[#07111A]'
                : status === 'speaking'
                  ? 'bg-amber-500 text-white'
                  : 'bg-[#00A884] hover:bg-[#029474] text-[#07111A]'
            }`}
          >
            {status === 'recording' ? (
              <Send className="w-6 h-6" />
            ) : status === 'speaking' ? (
              <Square className="w-6 h-6" />
            ) : (
              <Mic className="w-7 h-7" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={handleClose}
          aria-label="End voice chat"
          className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center cursor-pointer shadow-lg transition-transform active:scale-95"
        >
          <X className="w-6 h-6" />
        </button>
      </div>
    </div>
  );
};
