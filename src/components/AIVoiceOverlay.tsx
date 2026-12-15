import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Keyboard,
  Mic,
  MicOff,
  MoreVertical,
  Pause,
  Play,
  Send,
  Sparkles,
  Square,
  Volume2,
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
  playZacastSpeech,
  sendAIVoiceTurn,
  speakWithBrowserTTS,
  stopZacastSpeech,
  type AIVoicePreset,
} from '../lib/aiVoiceClient';
import { getDefaultZacastLogoUrl, resolveBrandLogoUrl } from '../lib/supabase';

interface AIVoiceOverlayProps {
  history: AIChatMessage[];
  selectedVoice: AIVoicePreset;
  onChangeVoice: (voice: AIVoicePreset) => void;
  onTurnComplete: (userText: string, aiText: string) => void;
  onClose: () => void;
  brandTitle?: string;
  brandLogo?: string;
  departmentName?: string;
  programmeLevel?: string;
  userName?: string;
  getAppContext?: () => Promise<string>;
}

type VoiceEngineMode = 'live' | 'turn';
type VoiceStatus = 'connecting' | 'listening' | 'recording' | 'thinking' | 'speaking' | 'ready' | 'error';

const WAVEFORM_BASE_WEIGHTS = [
  0.22, 0.34, 0.56, 0.36, 0.72, 0.58, 0.38, 0.88, 0.66, 0.44, 0.52,
  0.94, 0.62, 0.42, 0.78, 0.58, 0.36, 0.72, 0.48, 0.62, 0.34, 0.24,
];

const RobotAssistantGraphic: React.FC<{ active: boolean; speaking: boolean }> = ({ active, speaking }) => (
  <svg
    viewBox="0 0 140 140"
    className="w-full h-full select-none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="robotBgGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#07A84D" />
        <stop offset="100%" stopColor="#005D24" />
      </linearGradient>
      <linearGradient id="robotWhiteBody" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#FFFFFF" />
        <stop offset="100%" stopColor="#E6F2EA" />
      </linearGradient>
      <linearGradient id="robotHeadphone" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#35E06C" />
        <stop offset="100%" stopColor="#008936" />
      </linearGradient>
    </defs>

    <circle cx="70" cy="70" r="68" fill="url(#robotBgGrad)" />

    {/* Antenna */}
    <rect x="68" y="18" width="4" height="12" rx="2" fill="#D9EFE0" />
    <circle cx="70" cy="17" r="5" fill="#46EC7D" />

    {/* Headphone band */}
    <path
      d="M 30 67 C 30 34, 110 34, 110 67"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="6"
      strokeLinecap="round"
    />

    {/* Shoulders / torso */}
    <path
      d="M 41 124 C 42 103, 53 96, 70 96 C 87 96, 98 103, 99 124 Z"
      fill="url(#robotWhiteBody)"
    />
    {/* Green shoulder accent */}
    <path
      d="M 47 124 C 48 117, 57 114, 70 114 C 83 114, 92 117, 93 124 Z"
      fill="#0FA94E"
      opacity="0.9"
    />
    {/* Chest power indicator */}
    <circle cx="70" cy="107" r="4.5" fill={speaking || active ? '#28E066' : '#0EA24B'} />

    {/* Neck */}
    <rect x="61" y="88" width="18" height="11" rx="4" fill="#9BB5A6" />

    {/* Head outer white shell */}
    <rect x="33" y="34" width="74" height="58" rx="28" fill="url(#robotWhiteBody)" />

    {/* Left & right green headphone earcups */}
    <rect x="23" y="49" width="14" height="29" rx="7" fill="url(#robotHeadphone)" />
    <rect x="103" y="49" width="14" height="29" rx="7" fill="url(#robotHeadphone)" />
    <rect x="20" y="57" width="4" height="13" rx="2" fill="#9FF5BA" />
    <rect x="116" y="57" width="4" height="13" rx="2" fill="#9FF5BA" />

    {/* Mic boom arm */}
    <path
      d="M 108 75 C 108 91, 95 95, 83 94"
      fill="none"
      stroke="#E6F4EB"
      strokeWidth="2.8"
      strokeLinecap="round"
    />
    <ellipse cx="81" cy="94" rx="4" ry="2.5" fill="#18B852" />

    {/* Dark glossy face visor */}
    <rect x="43" y="45" width="54" height="32" rx="14" fill="#0D1924" />

    {/* Glowing cyan-emerald eyes */}
    <ellipse
      cx="57"
      cy="60"
      rx="6"
      ry={speaking ? 6.5 : 5}
      fill="#4CF2FF"
    />
    <ellipse
      cx="83"
      cy="60"
      rx="6"
      ry={speaking ? 6.5 : 5}
      fill="#4CF2FF"
    />
    <circle cx="55.5" cy="58.5" r="1.8" fill="#FFFFFF" opacity="0.85" />
    <circle cx="81.5" cy="58.5" r="1.8" fill="#FFFFFF" opacity="0.85" />

    {/* Friendly smile */}
    <path
      d="M 63 82 Q 70 87 77 82"
      fill="none"
      stroke="#15803D"
      strokeWidth="2.6"
      strokeLinecap="round"
    />
  </svg>
);

export const AIVoiceOverlay: React.FC<AIVoiceOverlayProps> = ({
  history,
  selectedVoice,
  onChangeVoice,
  onTurnComplete,
  onClose,
  brandTitle = 'ZACAST STUDENT CONNECT',
  brandLogo,
  departmentName = 'Computer Science',
  programmeLevel = '',
  userName = '',
  getAppContext,
}) => {
  const resolvedBrandLogo = resolveBrandLogoUrl(brandLogo);
  const [engineMode, setEngineMode] = useState<VoiceEngineMode>(() =>
    buildLiveWebSocketUrl(selectedVoice, { userName, departmentName, programmeLevel }) ? 'live' : 'turn'
  );
  const [status, setStatus] = useState<VoiceStatus>(() =>
    buildLiveWebSocketUrl(selectedVoice, { userName, departmentName, programmeLevel }) ? 'connecting' : 'ready'
  );
  const [muted, setMuted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [userCaption, setUserCaption] = useState('');
  const [aiCaption, setAiCaption] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [waveTick, setWaveTick] = useState(0);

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
  const userNameRef = useRef(userName);
  const getAppContextRef = useRef(getAppContext);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const turnMeterCleanupRef = useRef<(() => void) | null>(null);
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
    userNameRef.current = userName;
  }, [userName]);

  useEffect(() => {
    getAppContextRef.current = getAppContext;
  }, [getAppContext]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  // Smooth waveform animation driver when listening, recording, or speaking
  useEffect(() => {
    if (status !== 'listening' && status !== 'recording' && status !== 'speaking' && status !== 'thinking') {
      return;
    }
    const id = window.setInterval(() => {
      setWaveTick((prev) => (prev + 1) % 1000);
    }, 110);
    return () => window.clearInterval(id);
  }, [status]);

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
    turnMeterCleanupRef.current?.();
    turnMeterCleanupRef.current = null;
    setAudioLevel(0);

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

  // Unmount cleanup (keeps turn-mode voice switches from cancelling playback)
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      commitTurnIfPresent();
      stopLiveResources();
      stopTurnRecorder();
      stopZacastSpeech();
    };
  }, [commitTurnIfPresent, stopLiveResources, stopTurnRecorder]);

  // Real-time Gemini Live connection lifecycle
  useEffect(() => {
    const wsUrl = buildLiveWebSocketUrl(selectedVoice, {
      userName: userNameRef.current,
      departmentName,
      programmeLevel,
    });

    if (!wsUrl) {
      setEngineMode('turn');
      setStatus((prev) => (prev === 'connecting' ? 'ready' : prev));
      return;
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
    }, 3500);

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
          void (async () => {
            try {
              const ctxSnapshot = await getAppContextRef.current?.();
              if (ws.readyState === WebSocket.OPEN && (ctxSnapshot || userNameRef.current)) {
                ws.send(
                  JSON.stringify({
                    type: 'context',
                    userName: userNameRef.current,
                    appContext: ctxSnapshot || '',
                  })
                );
              }
            } catch {
              // Ignore context warm-up failures
            }
          })();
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
      window.clearTimeout(connectTimer);
      commitTurnIfPresent();
      stopLiveResources();
    };
  }, [commitTurnIfPresent, departmentName, programmeLevel, selectedVoice, stopLiveResources]);

  // Voice-Turn Recorder controls (used automatically on Capacitor APK / GitHub Pages or if Live WS falls back)
  const startTurnRecording = async () => {
    if (status === 'thinking') return;
    stopZacastSpeech();
    turnMeterCleanupRef.current?.();
    turnMeterCleanupRef.current = null;
    setErrorMessage(null);
    setMuted(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      micStreamRef.current = stream;

      // Live microphone waveform meter for turn mode (APK & static WebView)
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const meterCtx = new AudioCtx();
          if (meterCtx.state === 'suspended') {
            void meterCtx.resume().catch(() => {});
          }
          const src = meterCtx.createMediaStreamSource(stream);
          const analyser = meterCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const dataArray = new Uint8Array(analyser.fftSize);
          const timerId = window.setInterval(() => {
            if (!mountedRef.current) return;
            analyser.getByteTimeDomainData(dataArray);
            let sumSq = 0;
            for (let i = 0; i < dataArray.length; i += 4) {
              const v = (dataArray[i] - 128) / 128;
              sumSq += v * v;
            }
            const rms = Math.sqrt(sumSq / Math.max(1, Math.floor(dataArray.length / 4)));
            setAudioLevel(Math.min(1, rms * 5.5));
          }, 80);
          turnMeterCleanupRef.current = () => {
            window.clearInterval(timerId);
            try {
              src.disconnect();
            } catch {
              // Ignore
            }
            if (meterCtx.state !== 'closed') {
              void meterCtx.close().catch(() => {});
            }
          };
        }
      } catch {
        // Non-fatal: waveform still animates smoothly without AnalyserNode
      }

      const preferredMime =
        typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
          ? MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/mp4')
              ? 'audio/mp4'
              : MediaRecorder.isTypeSupported('audio/webm')
                ? 'audio/webm'
                : ''
          : '';

      let recorder: MediaRecorder;
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      const actualMime = (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0];
      recordedChunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        turnMeterCleanupRef.current?.();
        turnMeterCleanupRef.current = null;
        setAudioLevel(0);

        const chunks = recordedChunksRef.current;
        recordedChunksRef.current = [];
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        if (chunks.length === 0 || !mountedRef.current) {
          setStatus('ready');
          return;
        }
        const blob = new Blob(chunks, { type: actualMime });
        if (blob.size < 350) {
          setStatus('ready');
          return;
        }
        setStatus('thinking');
        try {
          const base64 = await blobToBase64(blob);
          const appContext = await getAppContextRef.current?.();
          const result = await sendAIVoiceTurn({
            audioBase64: base64,
            mimeType: actualMime,
            voiceName: voiceRef.current,
            history: historyRef.current,
            departmentName,
            programmeLevel,
            userName: userNameRef.current,
            appContext,
          });
          if (!mountedRef.current) return;
          setUserCaption(result.transcript);
          setAiCaption(result.reply);
          onTurnCompleteRef.current(result.transcript, result.reply);

          setStatus('speaking');
          try {
            if (result.audioBase64) {
              await playAudioBase64(result.audioBase64, result.mimeType || 'audio/wav');
            } else {
              await playZacastSpeech(result.reply, voiceRef.current);
            }
          } catch {
            // Android WebView / Safari autoplay fallback
            await speakWithBrowserTTS(result.reply, voiceRef.current);
          }
          if (mountedRef.current) setStatus('ready');
        } catch (err) {
          if (!mountedRef.current) return;
          setErrorMessage(err instanceof Error ? err.message : 'Voice request failed.');
          setStatus('ready');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(200);
      setStatus('recording');
    } catch {
      turnMeterCleanupRef.current?.();
      turnMeterCleanupRef.current = null;
      setErrorMessage('Microphone permission is required for voice chat.');
      setStatus('error');
    }
  };

  const stopAndSendTurnRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    } else {
      setStatus('ready');
    }
  };

  const handleToggleMic = () => {
    if (engineMode === 'live') {
      if (status === 'error') {
        stopLiveResources();
        setEngineMode('turn');
        setErrorMessage(null);
        void startTurnRecording();
        return;
      }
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

  const handleTogglePause = () => {
    if (status === 'speaking') {
      playerRef.current?.interrupt();
      stopZacastSpeech();
      setStatus(engineMode === 'live' ? 'listening' : 'ready');
      return;
    }
    if (engineMode === 'live') {
      const next = !muted;
      setMuted(next);
      if (next && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'audioStreamEnd' }));
      }
    } else if (status === 'recording') {
      stopAndSendTurnRecording();
    } else {
      setMuted((prev) => !prev);
    }
  };

  const handleSelectVoice = async (preset: AIVoicePreset) => {
    onChangeVoice(preset);
    setMenuOpen(false);
    if (engineMode === 'turn') {
      setStatus('speaking');
      try {
        await playZacastSpeech(`Voice changed to ${preset}. I am ready to help.`, preset);
      } catch {
        await speakWithBrowserTTS(`Voice changed to ${preset}`, preset);
      } finally {
        if (mountedRef.current) setStatus('ready');
      }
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
          ? 'Paused · Tap mic to resume'
          : 'Listening... Speak now'
        : status === 'recording'
          ? 'Listening... Speak now'
          : status === 'thinking'
            ? 'Thinking... Please wait'
            : status === 'speaking'
              ? `Speaking (${selectedVoice})...`
              : status === 'error'
                ? 'Microphone unavailable'
                : 'Tap the mic button to speak';

  const tapCaption =
    status === 'recording'
      ? 'Tap to send'
      : status === 'listening' && !muted
        ? 'Tap to stop'
        : status === 'speaking'
          ? 'Tap to stop'
          : status === 'thinking'
            ? 'Processing...'
            : 'Tap to speak';

  const isListeningOrRecording = (status === 'listening' && !muted) || status === 'recording';
  const isSpeaking = status === 'speaking';

  return (
    <div
      role="dialog"
      aria-label="ZACAST AI Voice Chat"
      className="fixed inset-0 z-50 bg-gradient-to-b from-[#07A43F] via-[#00843D] to-[#00692D] p-1.5 sm:p-4 flex items-center justify-center overflow-hidden"
    >
      {/* Crisp white rounded phone bezel matching mockup */}
      <div className="relative w-full max-w-md h-full rounded-[28px] border-[3px] border-white bg-[radial-gradient(circle_at_50%_26%,#A8F1BE_0%,#EAFCF0_42%,#FFFFFF_74%,#C2F3D1_100%)] shadow-2xl flex flex-col justify-between overflow-hidden">
        {/* Centered ZACAST Logo Watermark */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute inset-0 flex flex-col items-center justify-center z-0 gap-1"
        >
          <img
            src={getDefaultZacastLogoUrl()}
            alt=""
            className="w-64 h-64 object-contain opacity-[0.065]"
          />
          <span className="font-display text-[10px] font-extrabold tracking-[0.24em] uppercase text-[#006B2E]/20">
            ZACAST STUDENT CONNECT
          </span>
        </div>

        {/* Top Green App Header */}
        <div className="relative z-20 bg-gradient-to-r from-[#007B32] via-[#008637] to-[#006F2D] text-white px-4 py-3.5 flex items-center justify-between gap-2 shrink-0 shadow-sm">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={handleClose}
              aria-label="Back to text chat"
              className="w-9 h-9 -ml-1 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer shrink-0 transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="w-10 h-10 rounded-full bg-white p-0.5 ring-2 ring-[#F2C91E]/85 shadow-sm shrink-0 flex items-center justify-center overflow-hidden">
              <img
                src={resolvedBrandLogo}
                alt={brandTitle}
                onError={(e) => {
                  if (e.currentTarget.dataset.fallbackApplied === '1') return;
                  e.currentTarget.dataset.fallbackApplied = '1';
                  e.currentTarget.src = getDefaultZacastLogoUrl();
                }}
                className="w-full h-full object-contain rounded-full"
              />
            </div>

            <div className="min-w-0">
              <p className="font-display text-[13px] sm:text-[14px] font-extrabold tracking-wide uppercase leading-tight text-white">
                {brandTitle}
              </p>
              <p className="text-[11px] font-medium text-white/90 leading-tight">
                Voice Chat · {selectedVoice}
              </p>
            </div>
          </div>

          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Choose ZACAST AI voice"
              className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center cursor-pointer transition-colors"
            >
              <MoreVertical className="w-5 h-5" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white text-slate-900 shadow-2xl border border-emerald-100 py-1.5 z-50">
                <div className="px-3.5 py-1.5 border-b border-slate-100 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-[#00843D]" />
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#006B2E]">
                    Select AI Voice (5)
                  </span>
                </div>
                {AI_VOICE_PRESETS.map((preset) => {
                  const active = selectedVoice === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => void handleSelectVoice(preset.id)}
                      className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-xs hover:bg-emerald-50 cursor-pointer ${
                        active ? 'bg-emerald-50/80 text-[#007A33] font-bold' : 'text-slate-700 font-medium'
                      }`}
                    >
                      <div>
                        <p className="leading-tight">{preset.label}</p>
                        <p className="text-[10px] text-slate-500">{preset.tone}</p>
                      </div>
                      {active && <Check className="w-4 h-4 text-[#00843D] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Center Hero Area */}
        <div
          onClick={() => {
            if (menuOpen) setMenuOpen(false);
          }}
          className="relative z-10 flex-1 flex flex-col items-center justify-center px-5 py-2 gap-3.5 min-h-0"
        >
          {/* Robot Halo Emblem */}
          <div className="relative flex items-center justify-center">
            <motion.div
              animate={{
                scale: isSpeaking ? [1, 1.15, 1] : isListeningOrRecording ? [1, 1.09, 1] : 1,
                opacity: isSpeaking ? [0.45, 0.85, 0.45] : isListeningOrRecording ? [0.3, 0.55, 0.3] : 0.25,
              }}
              transition={{ duration: isSpeaking ? 1.1 : 1.9, repeat: Infinity, ease: 'easeInOut' }}
              className="absolute w-44 h-44 sm:w-48 sm:h-48 rounded-full bg-[#3CE877]/35 blur-xl pointer-events-none"
            />
            <motion.div
              animate={{
                scale: isSpeaking ? 1.05 : isListeningOrRecording ? 1 + Math.min(0.08, audioLevel * 0.14) : 1,
              }}
              transition={{ type: 'spring', stiffness: 200, damping: 18 }}
              className="relative w-36 h-36 sm:w-40 sm:h-40 rounded-full p-[4px] bg-gradient-to-tr from-[#00A859] via-[#E8C41E] to-[#29D66A] shadow-[0_8px_28px_rgba(0,132,61,0.28)]"
            >
              <div className="w-full h-full rounded-full border-[3px] border-white overflow-hidden bg-[#007D38]">
                <RobotAssistantGraphic active={isListeningOrRecording} speaking={isSpeaking} />
              </div>
            </motion.div>
          </div>

          {/* Bold Brand Heading */}
          <div className="text-center">
            <h2 className="font-display text-[22px] sm:text-[25px] font-extrabold uppercase tracking-tight leading-[1.08] text-[#006B2E]">
              {brandTitle}
            </h2>
          </div>

          {/* Mint AI Voice Assistant Pill */}
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#C6F3D4] border border-[#A2E8BA] shadow-2xs">
            <span
              className={`w-3 h-3 rounded-full ${
                status === 'thinking'
                  ? 'bg-amber-500 animate-ping'
                  : 'bg-[#00993E]'
              }`}
            />
            <span className="text-xs sm:text-sm font-bold text-[#054F24]">
              AI Voice Assistant
            </span>
          </div>

          {/* Crisp Mint Waveform Pill Container */}
          <div className="w-full max-w-[310px] rounded-full bg-[#DDF8E5] border border-[#BFEFD0] px-5 py-3.5 flex items-center justify-center gap-[3.5px] shadow-2xs">
            {WAVEFORM_BASE_WEIGHTS.map((weight, idx) => {
              let dynamicHeight = weight;
              if (isSpeaking) {
                const wave = Math.abs(Math.sin((waveTick + idx * 1.4) * 0.55));
                dynamicHeight = Math.min(1, weight * (0.55 + wave * 0.65));
              } else if (isListeningOrRecording) {
                const boost = Math.max(0.18, audioLevel * 0.9);
                const ripple = Math.abs(Math.cos((waveTick + idx * 0.9) * 0.45));
                dynamicHeight = Math.min(1, weight * (0.45 + boost * ripple));
              } else if (status === 'thinking') {
                const pulse = Math.abs(Math.sin((waveTick + idx) * 0.35));
                dynamicHeight = 0.25 + pulse * 0.35;
              }
              const pxHeight = Math.max(8, Math.round(dynamicHeight * 42));
              return (
                <span
                  key={idx}
                  style={{ height: `${pxHeight}px` }}
                  className="w-[4px] rounded-full bg-gradient-to-b from-[#17BA52] to-[#008C38] transition-[height] duration-100"
                />
              );
            })}
          </div>

          {/* Status Text */}
          <p className="text-[15px] font-semibold text-[#0F172A] text-center">
            {statusText}
          </p>

          {/* Compact Captions / Errors when active */}
          {(errorMessage || userCaption || aiCaption) && (
            <div className="w-full max-w-[340px] space-y-1.5 max-h-24 overflow-y-auto px-1">
              {errorMessage && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-1.5 text-[11px] font-medium text-red-700 text-center">
                  {errorMessage}
                </div>
              )}
              {userCaption && (
                <div className="rounded-xl bg-white/90 border border-emerald-100 px-3 py-1.5 text-[11px] text-slate-800 shadow-2xs">
                  <span className="font-bold text-[#00843D]">
                    {userName ? userName.split(' ')[0] : 'You'}:{' '}
                  </span>
                  {userCaption}
                </div>
              )}
              {aiCaption && (
                <div className="rounded-xl bg-[#E7FBEF] border border-[#B2ECC9] px-3 py-1.5 text-[11px] text-[#053D1B] shadow-2xs">
                  <span className="font-bold text-[#00843D]">ZACAST AI: </span>
                  {aiCaption}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Bottom Controls + Green & Gold Wave Ribbon */}
        <div className="relative z-20 pt-1 pb-7 px-6 shrink-0 flex flex-col items-center">
          <div className="relative z-10 flex items-center justify-center gap-6 sm:gap-8">
            {/* Left Keyboard Button */}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Switch to text keyboard"
              className="w-12 h-12 rounded-full bg-white hover:bg-slate-50 text-[#0F172A] shadow-md border border-emerald-100 flex items-center justify-center cursor-pointer transition-transform active:scale-95"
            >
              <Keyboard className="w-5 h-5" />
            </button>

            {/* Center Glowing Mic Button */}
            <button
              type="button"
              onClick={handleToggleMic}
              disabled={status === 'thinking'}
              aria-label={
                status === 'recording'
                  ? 'Send voice message'
                  : status === 'speaking'
                    ? 'Stop speaking'
                    : engineMode === 'live'
                      ? muted
                        ? 'Unmute microphone'
                        : 'Mute microphone'
                      : 'Start speaking'
              }
              className="relative w-24 h-24 rounded-full bg-[#C3F3D2]/85 p-2.5 flex items-center justify-center cursor-pointer transition-transform active:scale-95 disabled:opacity-60 shadow-md"
            >
              <span
                className={`w-full h-full rounded-full border-[2.5px] border-white shadow-inner flex items-center justify-center text-white ${
                  status === 'recording'
                    ? 'bg-[#008E3B] ring-4 ring-[#2AE16F]/40'
                    : status === 'speaking'
                      ? 'bg-[#D99B08]'
                      : muted
                        ? 'bg-slate-600'
                        : 'bg-[#00993E] hover:bg-[#008435]'
                }`}
              >
                {status === 'thinking' ? (
                  <Sparkles className="w-8 h-8 animate-spin" />
                ) : status === 'recording' ? (
                  <Send className="w-7 h-7" />
                ) : status === 'speaking' ? (
                  <Square className="w-7 h-7" />
                ) : muted ? (
                  <MicOff className="w-8 h-8" />
                ) : (
                  <Mic className="w-9 h-9" />
                )}
              </span>
            </button>

            {/* Right Pause / Resume Button */}
            <button
              type="button"
              onClick={handleTogglePause}
              aria-label={muted ? 'Resume voice' : 'Pause voice'}
              className="w-12 h-12 rounded-full bg-white p-[3px] shadow-md flex items-center justify-center cursor-pointer transition-transform active:scale-95"
            >
              <span className="w-full h-full rounded-full bg-[#00993E] hover:bg-[#008435] text-white flex items-center justify-center">
                {muted ? <Play className="w-5 h-5 fill-current ml-0.5" /> : <Pause className="w-5 h-5 fill-current" />}
              </span>
            </button>
          </div>

          <p className="relative z-10 mt-2 text-sm font-semibold text-[#0F172A]">
            {tapCaption}
          </p>

          {/* Bottom Green + Gold Wave Layers */}
          <svg
            viewBox="0 0 400 72"
            preserveAspectRatio="none"
            className="absolute bottom-0 inset-x-0 w-full h-[64px] pointer-events-none"
            aria-hidden="true"
          >
            <path
              d="M 0 18 Q 145 78 400 8 L 400 72 L 0 72 Z"
              fill="#F2C91E"
            />
            <path
              d="M 0 34 Q 175 84 400 18 L 400 72 L 0 72 Z"
              fill="#008936"
            />
            <path
              d="M 0 50 Q 210 86 400 30 L 400 72 L 0 72 Z"
              fill="#006627"
            />
          </svg>
        </div>
      </div>
    </div>
  );
};
