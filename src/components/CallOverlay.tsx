import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  RefreshCw,
  User,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { motion } from 'motion/react';
import { supabase } from '../lib/supabase';
import { encodeCallLogPayload } from '../lib/pollCodec';
import { startCallRingAndVibration, type RingController } from '../lib/callSounds';
import type { CallType, Profile } from '../types/database';
import { Avatar } from './Avatar';

export interface ActiveCallSession {
  callId: string;
  direction: 'outgoing' | 'incoming';
  callType: CallType;
  peer: Profile;
  conversationId?: string | null;
  offerSdp?: RTCSessionDescriptionInit;
}

interface CallOverlayProps {
  session: ActiveCallSession;
  currentUser: Profile;
  soundEnabled?: boolean;
  vibrationEnabled?: boolean;
  onViewProfile?: (peer: Profile) => void;
  onCallLogged?: (conversationId: string) => void;
  onClose: () => void;
}

function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: import.meta.env.VITE_STUN_URL || 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ];
  const turnUrl = import.meta.env.VITE_TURN_URL;
  if (turnUrl) {
    servers.push({
      urls: turnUrl,
      username: import.meta.env.VITE_TURN_USERNAME || undefined,
      credential: import.meta.env.VITE_TURN_CREDENTIAL || undefined,
    });
  }
  return servers;
}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  session,
  currentUser,
  soundEnabled = true,
  vibrationEnabled = true,
  onViewProfile,
  onCallLogged,
  onClose,
}) => {
  const [statusText, setStatusText] = useState(
    session.direction === 'incoming'
      ? `Incoming ${session.callType === 'video' ? 'video' : 'voice'} call...`
      : 'Calling...'
  );
  const [isConnected, setIsConnected] = useState(false);
  const [accepted, setAccepted] = useState(session.direction === 'outgoing');
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(session.callType === 'video');
  const [cameraOff, setCameraOff] = useState(session.callType === 'voice');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [minimized, setMinimized] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const channelReadyPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const sentIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const latestOfferRef = useRef<RTCSessionDescriptionInit | undefined>(session.offerSdp);
  const answerSetRef = useRef(false);
  const offerRetryTimerRef = useRef<number | null>(null);
  const ringCtrlRef = useRef<RingController | null>(null);
  const callLoggedRef = useRef(false);
  const closedRef = useRef(false);
  const isConnectedRef = useRef(false);
  const elapsedSecRef = useRef(0);

  useEffect(() => {
    isConnectedRef.current = isConnected;
  }, [isConnected]);

  useEffect(() => {
    elapsedSecRef.current = elapsedSec;
  }, [elapsedSec]);

  // Rebind local & remote media streams whenever toggling minimized <-> expanded view
  useEffect(() => {
    if (remoteAudioRef.current && remoteStreamRef.current && remoteAudioRef.current.srcObject !== remoteStreamRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
      void remoteAudioRef.current.play().catch(() => {});
    }
    if (!minimized) {
      if (remoteVideoRef.current && remoteStreamRef.current && remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      if (localVideoRef.current && localStreamRef.current && localVideoRef.current.srcObject !== localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
    }
  }, [minimized]);

  const stopRinging = useCallback(() => {
    ringCtrlRef.current?.stop();
    ringCtrlRef.current = null;
  }, []);

  const cleanupMedia = useCallback(() => {
    stopRinging();
    if (offerRetryTimerRef.current !== null) {
      window.clearInterval(offerRetryTimerRef.current);
      offerRetryTimerRef.current = null;
    }
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (channelRef.current) {
      void supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    pendingIceRef.current = [];
    sentIceCandidatesRef.current = [];
    answerSetRef.current = false;
  }, [stopRinging]);

  const persistCallLogToChat = useCallback(
    async (outcome: 'no_answer' | 'missed' | 'declined' | 'ended', durationSeconds?: number) => {
      if (callLoggedRef.current) return;
      callLoggedRef.current = true;
      try {
        let convId = session.conversationId || null;
        if (!convId) {
          const { data: rpcConvId } = await supabase.rpc('get_or_create_direct_conversation', {
            p_other_user_id: session.peer.id,
          });
          if (typeof rpcConvId === 'string') convId = rpcConvId;
        }
        if (!convId) return;

        const payloadBody = encodeCallLogPayload({
          callId: session.callId,
          callType: session.callType,
          outcome,
          durationSeconds,
        });
        await supabase.from('messages').insert({
          conversation_id: convId,
          sender_id: currentUser.id,
          message_type: 'text',
          body: payloadBody,
        });
        await supabase
          .from('conversations')
          .update({ last_message_at: new Date().toISOString() })
          .eq('id', convId);
        onCallLogged?.(convId);
      } catch {
        // Non-blocking chat call-card log
      }
    },
    [currentUser.id, onCallLogged, session.callId, session.callType, session.conversationId, session.peer.id]
  );

  const endCall = useCallback(
    async (finalStatus: 'ended' | 'rejected' | 'missed' | 'failed' = 'ended') => {
      if (closedRef.current) return;
      closedRef.current = true;
      stopRinging();

      try {
        await channelRef.current?.send({
          type: 'broadcast',
          event: 'signal',
          payload: { type: 'hangup', from: currentUser.id, finalStatus },
        });
      } catch {
        // Ignore broadcast errors during teardown
      }

      try {
        await supabase
          .from('calls')
          .update({ call_status: finalStatus, ended_at: new Date().toISOString() })
          .eq('id', session.callId);
      } catch {
        // Non-blocking DB status update
      }

      if (finalStatus === 'rejected') {
        await persistCallLogToChat('declined');
      } else if (finalStatus === 'missed') {
        await persistCallLogToChat(session.direction === 'outgoing' ? 'no_answer' : 'missed');
      } else if (session.direction === 'outgoing') {
        if (isConnectedRef.current && elapsedSecRef.current > 0) {
          await persistCallLogToChat('ended', elapsedSecRef.current);
        } else {
          await persistCallLogToChat('no_answer');
        }
      }

      cleanupMedia();
      onClose();
    },
    [cleanupMedia, currentUser.id, onClose, persistCallLogToChat, session.callId, session.direction, stopRinging]
  );

  // Call duration clock
  useEffect(() => {
    if (!isConnected) return;
    stopRinging();
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [isConnected, stopRinging]);

  // Ringtone + vibration lifecycle
  useEffect(() => {
    if (isConnected || (session.direction === 'incoming' && accepted)) {
      stopRinging();
      return;
    }
    ringCtrlRef.current = startCallRingAndVibration(session.direction, {
      soundEnabled,
      vibrationEnabled,
    });
    return () => {
      stopRinging();
    };
  }, [accepted, isConnected, session.direction, soundEnabled, stopRinging, vibrationEnabled]);

  // 45s missed-call timeout if not connected
  useEffect(() => {
    if (isConnected) return;
    const timeout = window.setTimeout(() => {
      if (!isConnectedRef.current && !closedRef.current) {
        void endCall('missed');
      }
    }, 45_000);
    return () => window.clearTimeout(timeout);
  }, [endCall, isConnected]);

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription || pendingIceRef.current.length === 0) return;
    const queued = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const startPeerConnection = async (mode: 'caller' | 'callee', offerSdp?: RTCSessionDescriptionInit) => {
    if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('WebRTC calling is not supported in this browser or device.');
      setStatusText('Calling unavailable');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video:
          session.callType === 'video'
            ? { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } }
            : false,
      });

      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      const pc = new RTCPeerConnection({
        iceServers: getIceServers(),
        iceCandidatePoolSize: 6,
      });
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.ontrack = (ev) => {
        const remoteStream = ev.streams[0] || remoteStreamRef.current || new MediaStream([ev.track]);
        if (!remoteStream.getTracks().includes(ev.track)) {
          remoteStream.addTrack(ev.track);
        }
        remoteStreamRef.current = remoteStream;
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
          void remoteVideoRef.current.play().catch(() => {});
        }
        if (remoteAudioRef.current) {
          remoteAudioRef.current.muted = false;
          remoteAudioRef.current.volume = speakerOn ? 1 : 0.75;
          remoteAudioRef.current.srcObject = remoteStream;
          void remoteAudioRef.current.play().catch(() => {});
        }
      };

      pc.onicecandidate = (ev) => {
        const candidate = ev.candidate;
        if (candidate) {
          const jsonCandidate = candidate.toJSON();
          sentIceCandidatesRef.current.push(jsonCandidate);
          void channelReadyPromiseRef.current.then(() =>
            channelRef.current?.send({
              type: 'broadcast',
              event: 'signal',
              payload: { type: 'ice', candidate: jsonCandidate, from: currentUser.id },
            })
          );
        }
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          setIsConnected(true);
          setStatusText('Connected');
          setErrorMsg(null);
          if (offerRetryTimerRef.current !== null) {
            window.clearInterval(offerRetryTimerRef.current);
            offerRetryTimerRef.current = null;
          }
        } else if (st === 'connecting') {
          setStatusText('Connecting...');
        } else if (st === 'disconnected') {
          setStatusText('Reconnecting...');
          try {
            pc.restartIce();
          } catch {
            // Ignore ICE restart fallback
          }
        } else if (st === 'failed') {
          setIsConnected(false);
          setStatusText('Network blocked direct peer connection');
          setErrorMsg('Could not establish peer connection across strict network NAT.');
        }
      };

      await channelReadyPromiseRef.current;

      if (mode === 'caller') {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: session.callType === 'video',
        });
        await pc.setLocalDescription(offer);
        latestOfferRef.current = offer;
        setStatusText('Ringing...');

        const sendCallerInvite = async () => {
          if (closedRef.current || answerSetRef.current) return;
          try {
            const peerInviteChannel = supabase.channel(`incoming-calls:${session.peer.id}`);
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(resolve, 2000);
              peerInviteChannel.subscribe((status) => {
                if (status === 'SUBSCRIBED') {
                  window.clearTimeout(timer);
                  resolve();
                }
              });
            });
            await peerInviteChannel.send({
              type: 'broadcast',
              event: 'incoming-call',
              payload: {
                callId: session.callId,
                callType: session.callType,
                conversationId: session.conversationId || null,
                caller: currentUser,
                offer,
              },
            });
            void supabase.removeChannel(peerInviteChannel);
          } catch {
            // Fallback polling handles invite delivery
          }
          void channelRef.current?.send({
            type: 'broadcast',
            event: 'signal',
            payload: { type: 'offer', offer, from: currentUser.id },
          });
        };

        await sendCallerInvite();
        if (offerRetryTimerRef.current === null) {
          let attempts = 0;
          offerRetryTimerRef.current = window.setInterval(() => {
            attempts += 1;
            if (closedRef.current || answerSetRef.current || attempts >= 8) {
              if (offerRetryTimerRef.current !== null) {
                window.clearInterval(offerRetryTimerRef.current);
                offerRetryTimerRef.current = null;
              }
              return;
            }
            void sendCallerInvite();
          }, 2200);
        }
      } else {
        // Wait briefly for offer if incoming screen opened via DB notification before broadcast arrived
        let activeOffer = offerSdp || latestOfferRef.current;
        if (!activeOffer) {
          void channelRef.current?.send({
            type: 'broadcast',
            event: 'signal',
            payload: { type: 'need-offer', from: currentUser.id },
          });
          const waitStart = Date.now();
          while (!latestOfferRef.current && Date.now() - waitStart < 6000 && !closedRef.current) {
            await new Promise((r) => setTimeout(r, 250));
          }
          activeOffer = latestOfferRef.current;
        }
        if (activeOffer) {
          await pc.setRemoteDescription(new RTCSessionDescription(activeOffer));
          await flushPendingIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          await channelRef.current?.send({
            type: 'broadcast',
            event: 'signal',
            payload: { type: 'answer', answer, from: currentUser.id },
          });
        } else {
          setErrorMsg('Caller connection timed out. Please call back.');
          setStatusText('Connection unavailable');
        }
      }
    } catch (err) {
      stopRinging();
      setErrorMsg(
        err instanceof Error
          ? `Permission or audio/video error: ${err.message}`
          : 'Microphone/camera access is required to place calls.'
      );
      setStatusText('Call failed');
    }
  };

  useEffect(() => {
    const channel = supabase.channel(`call-signal:${session.callId}`);
    channelRef.current = channel;

    channelReadyPromiseRef.current = new Promise<void>((resolve) => {
      const timeout = window.setTimeout(resolve, 2500);
      channel
        .on('broadcast', { event: 'signal' }, async ({ payload }) => {
          if (payload.from === currentUser.id) return;
          if (payload.type === 'offer' && payload.offer) {
            latestOfferRef.current = payload.offer as RTCSessionDescriptionInit;
          } else if (payload.type === 'need-offer' && session.direction === 'outgoing' && latestOfferRef.current) {
            void channelRef.current?.send({
              type: 'broadcast',
              event: 'signal',
              payload: { type: 'offer', offer: latestOfferRef.current, from: currentUser.id },
            });
            for (const c of sentIceCandidatesRef.current) {
              void channelRef.current?.send({
                type: 'broadcast',
                event: 'signal',
                payload: { type: 'ice', candidate: c, from: currentUser.id },
              });
            }
          } else if (payload.type === 'answer' && pcRef.current && payload.answer) {
            if (!answerSetRef.current) {
              answerSetRef.current = true;
              if (offerRetryTimerRef.current !== null) {
                window.clearInterval(offerRetryTimerRef.current);
                offerRetryTimerRef.current = null;
              }
              await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.answer));
              await flushPendingIce(pcRef.current);
              setStatusText('Connecting media...');
            }
          } else if (payload.type === 'ice' && payload.candidate) {
            if (pcRef.current && pcRef.current.remoteDescription) {
              try {
                await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate));
              } catch {
                // Ignore stale ICE
              }
            } else {
              pendingIceRef.current.push(payload.candidate);
            }
          } else if (payload.type === 'hangup') {
            if (!closedRef.current) {
              closedRef.current = true;
              cleanupMedia();
              onClose();
            }
          }
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            window.clearTimeout(timeout);
            resolve();
            if (session.direction === 'incoming' && !latestOfferRef.current) {
              void channel.send({
                type: 'broadcast',
                event: 'signal',
                payload: { type: 'need-offer', from: currentUser.id },
              });
            }
          }
        });
    });

    if (session.direction === 'outgoing') {
      void startPeerConnection('caller');
    }

    return () => {
      cleanupMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.callId]);

  const handleAcceptIncoming = async () => {
    stopRinging();
    setAccepted(true);
    setStatusText('Connecting...');
    if (remoteAudioRef.current) {
      // Prime audio element on direct user tap so mobile WebViews never block voice playback
      remoteAudioRef.current.muted = false;
      void remoteAudioRef.current.play().catch(() => {});
    }
    await supabase
      .from('calls')
      .update({ call_status: 'accepted', started_at: new Date().toISOString() })
      .eq('id', session.callId);
    await startPeerConnection('callee', latestOfferRef.current || session.offerSdp);
  };

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  };

  const toggleSpeaker = async () => {
    const next = !speakerOn;
    setSpeakerOn(next);
    const el = (remoteAudioRef.current || remoteVideoRef.current) as
      | (HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (el) {
      el.volume = next ? 1 : 0.7;
    }
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
    setCameraOff(next);
  };

  const switchCamera = async () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextMode);
    if (session.callType !== 'video' || !pcRef.current) return;
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextMode } });
      const newTrack = newStream.getVideoTracks()[0];
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      if (newTrack && localStreamRef.current) {
        newTrack.enabled = !cameraOff;
        localStreamRef.current.addTrack(newTrack);
      } else {
        localStreamRef.current = newStream;
      }
      if (localVideoRef.current) localVideoRef.current.srcObject = localStreamRef.current;
    } catch {
      // Single camera device
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <>
      {/* Single persistent remote audio element so audio never drops when minimizing/expanding */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {minimized ? (
        <motion.div
          initial={{ y: -20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="fixed top-3 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-md rounded-2xl bg-[#0B2348] text-white border border-white/15 shadow-2xl px-3.5 py-2.5 flex items-center justify-between gap-3"
        >
          <button
            type="button"
            onClick={() => setMinimized(false)}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            <Avatar src={session.peer.avatar_url} name={session.peer.full_name} size="sm" />
            <div className="min-w-0">
              <p className="text-xs font-bold truncate">{session.peer.full_name}</p>
              <p className="text-[11px] text-emerald-300 font-medium truncate">
                {isConnected ? formatDuration(elapsedSec) : statusText}
              </p>
            </div>
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {accepted && (
              <button
                type="button"
                onClick={toggleMute}
                className={`p-2 rounded-full cursor-pointer ${
                  muted ? 'bg-white text-[#0B2348]' : 'bg-white/15 text-white'
                }`}
                aria-label={muted ? 'Unmute' : 'Mute'}
              >
                {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMinimized(false)}
              className="p-2 rounded-full bg-white/15 text-white cursor-pointer"
              aria-label="Expand call"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void endCall(accepted ? 'ended' : 'rejected')}
              className="p-2 rounded-full bg-red-600 text-white cursor-pointer"
              aria-label="End call"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>
        </motion.div>
      ) : (
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          className="fixed inset-0 z-50 wa-call-doodle text-white flex flex-col justify-between p-4 sm:p-6 overflow-hidden"
        >
          {/* Video Streams */}
          {session.callType === 'video' && (
            <div className="absolute inset-0 pointer-events-none">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover bg-black/40"
              />
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="absolute top-20 right-4 w-28 h-40 rounded-2xl object-cover border-2 border-white/30 bg-black shadow-xl"
              />
            </div>
          )}

      {/* Top WhatsApp-style Header Row */}
      <div className="relative z-10 flex items-center justify-between gap-3 pt-safe">
        <button
          type="button"
          onClick={() => setMinimized(true)}
          aria-label="Minimize call"
          className="w-11 h-11 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95"
        >
          <Minimize2 className="w-5 h-5" />
        </button>

        <div className="text-center min-w-0 flex-1 px-2">
          <h2 className="text-lg sm:text-xl font-bold truncate">{session.peer.full_name}</h2>
          <p className="text-xs text-slate-300 mt-0.5 flex items-center justify-center gap-1.5">
            {isConnected ? (
              <span className="text-emerald-300 font-semibold tabular-nums">
                {formatDuration(elapsedSec)}
              </span>
            ) : (
              <span>{statusText}</span>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (onViewProfile) {
              setMinimized(true);
              onViewProfile(session.peer);
            }
          }}
          aria-label="View classmate profile"
          className="w-11 h-11 rounded-full bg-white/12 hover:bg-white/20 backdrop-blur-sm flex items-center justify-center cursor-pointer transition-transform active:scale-95"
        >
          <User className="w-5 h-5" />
        </button>
      </div>

      {/* Center Caller Portrait & Ring Pulse */}
      <div className="relative z-10 flex flex-col items-center justify-center my-auto">
        {(!isConnected || session.callType === 'voice') && (
          <div className="relative flex items-center justify-center">
            {!isConnected && (
              <span
                aria-hidden="true"
                className="zacast-call-pulse absolute -inset-4 rounded-full pointer-events-none"
              />
            )}
            <div className="w-40 h-40 sm:w-44 sm:h-44 rounded-full overflow-hidden ring-4 ring-white/15 shadow-2xl bg-[#0B2348] flex items-center justify-center">
              <Avatar src={session.peer.avatar_url} name={session.peer.full_name} size="xl" />
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="mt-6 max-w-sm mx-auto rounded-2xl bg-amber-500/20 border border-amber-400/40 px-4 py-2.5 text-xs text-amber-100 flex items-center gap-2 text-left backdrop-blur-md">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Bottom WhatsApp-style Floating Dock */}
      <div className="relative z-10 w-full max-w-md mx-auto pb-safe">
        {!accepted ? (
          <div className="rounded-[28px] bg-[#1F2C34]/95 border border-white/10 backdrop-blur-md p-5 flex items-center justify-around shadow-2xl">
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => void endCall('rejected')}
                className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 flex items-center justify-center cursor-pointer shadow-lg transition-transform active:scale-95"
                aria-label="Decline call"
              >
                <PhoneOff className="w-7 h-7" />
              </button>
              <span className="text-xs text-slate-300 font-medium">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <motion.button
                type="button"
                animate={{ scale: [1, 1.07, 1] }}
                transition={{ repeat: Infinity, duration: 1.4 }}
                onClick={() => void handleAcceptIncoming()}
                className="w-16 h-16 rounded-full bg-[#087A45] hover:bg-[#066337] flex items-center justify-center cursor-pointer shadow-lg"
                aria-label="Accept call"
              >
                {session.callType === 'video' ? (
                  <Video className="w-7 h-7" />
                ) : (
                  <Phone className="w-7 h-7" />
                )}
              </motion.button>
              <span className="text-xs text-emerald-300 font-semibold">Accept</span>
            </div>
          </div>
        ) : (
          <div className="rounded-[28px] bg-[#1F2C34]/95 border border-white/10 backdrop-blur-md px-5 py-5 shadow-2xl">
            <div className="grid grid-cols-3 gap-y-5 gap-x-4 place-items-center">
              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void toggleSpeaker()}
                  className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    speakerOn ? 'bg-white text-[#111B21]' : 'bg-[#2A3942] text-white hover:bg-[#364752]'
                  }`}
                  aria-label="Speaker"
                >
                  {speakerOn ? <Volume2 className="w-6 h-6" /> : <VolumeX className="w-6 h-6" />}
                </button>
                <span className="text-[11px] text-slate-300">Speaker</span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleCamera}
                  disabled={session.callType === 'voice'}
                  className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                    session.callType === 'voice'
                      ? 'bg-[#2A3942]/50 text-slate-500 cursor-not-allowed'
                      : !cameraOff
                        ? 'bg-white text-[#111B21] cursor-pointer'
                        : 'bg-[#2A3942] text-white hover:bg-[#364752] cursor-pointer'
                  }`}
                  aria-label="Toggle video"
                >
                  {cameraOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
                </button>
                <span className="text-[11px] text-slate-300">Video</span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                    muted ? 'bg-white text-[#111B21]' : 'bg-[#2A3942] text-white hover:bg-[#364752]'
                  }`}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                >
                  {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                </button>
                <span className="text-[11px] text-slate-300">{muted ? 'Unmute' : 'Mute'}</span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void switchCamera()}
                  disabled={session.callType === 'voice'}
                  className={`w-14 h-14 rounded-full flex items-center justify-center transition-colors ${
                    session.callType === 'voice'
                      ? 'bg-[#2A3942]/50 text-slate-500 cursor-not-allowed'
                      : 'bg-[#2A3942] text-white hover:bg-[#364752] cursor-pointer'
                  }`}
                  aria-label="Flip camera"
                >
                  <RefreshCw className="w-6 h-6" />
                </button>
                <span className="text-[11px] text-slate-300">Flip</span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setMinimized(true)}
                  className="w-14 h-14 rounded-full bg-[#2A3942] text-white hover:bg-[#364752] flex items-center justify-center cursor-pointer transition-colors"
                  aria-label="Minimize call"
                >
                  <Minimize2 className="w-6 h-6" />
                </button>
                <span className="text-[11px] text-slate-300">Minimize</span>
              </div>

              <div className="flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void endCall('ended')}
                  className="w-14 h-14 rounded-full bg-[#F13C4E] hover:bg-red-600 text-white flex items-center justify-center cursor-pointer shadow-lg transition-transform active:scale-95"
                  aria-label="End call"
                >
                  <PhoneOff className="w-6 h-6" />
                </button>
                <span className="text-[11px] text-slate-300">End</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
      )}
    </>
  );
};
