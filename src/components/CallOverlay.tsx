import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, PhoneOff, Video, VideoOff, Volume2, RefreshCw, AlertTriangle } from 'lucide-react';
import { supabase } from '../lib/supabase';
import type { CallType, Profile } from '../types/database';
import { Avatar } from './Avatar';

export interface ActiveCallSession {
  callId: string;
  direction: 'outgoing' | 'incoming';
  callType: CallType;
  peer: Profile;
  offerSdp?: RTCSessionDescriptionInit;
}

interface CallOverlayProps {
  session: ActiveCallSession;
  currentUser: Profile;
  onClose: () => void;
}

function getIceServers(): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: import.meta.env.VITE_STUN_URL || 'stun:stun.l.google.com:19302' },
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

export const CallOverlay: React.FC<CallOverlayProps> = ({ session, currentUser, onClose }) => {
  const [statusText, setStatusText] = useState(
    session.direction === 'incoming' ? 'Incoming call...' : 'Ringing...'
  );
  const [isConnected, setIsConnected] = useState(false);
  const [accepted, setAccepted] = useState(session.direction === 'outgoing');
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(session.callType === 'voice');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const cleanupMedia = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    if (channelRef.current) {
      void supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
  };

  const endCall = async (finalStatus: 'ended' | 'rejected' | 'missed' | 'failed' = 'ended') => {
    void channelRef.current?.send({
      type: 'broadcast',
      event: 'signal',
      payload: { type: 'hangup', from: currentUser.id },
    });
    await supabase
      .from('calls')
      .update({ call_status: finalStatus, ended_at: new Date().toISOString() })
      .eq('id', session.callId);
    cleanupMedia();
    onClose();
  };

  useEffect(() => {
    if (!isConnected) return;
    const timer = setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isConnected]);

  const startPeerConnection = async (mode: 'caller' | 'callee', offerSdp?: RTCSessionDescriptionInit) => {
    if (typeof RTCPeerConnection === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('WebRTC media calling is not supported on this browser/device.');
      setStatusText('Calling unavailable');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: session.callType === 'video' ? { facingMode } : false,
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      const pc = new RTCPeerConnection({ iceServers: getIceServers() });
      pcRef.current = pc;

      stream.getTracks().forEach((track) => pc.addTrack(track, stream));

      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          void channelRef.current?.send({
            type: 'broadcast',
            event: 'signal',
            payload: { type: 'ice', candidate: ev.candidate, from: currentUser.id },
          });
        }
      };

      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          setIsConnected(true);
          setStatusText('Connected');
        } else if (st === 'connecting') {
          setStatusText('Connecting WebRTC...');
        } else if (st === 'failed' || st === 'disconnected') {
          setIsConnected(false);
          setStatusText('Connection interrupted (TURN server may be needed across strict NATs)');
        }
      };

      if (mode === 'caller') {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        // Send incoming call invite on peer's user channel + call room channel
        const peerInviteChannel = supabase.channel(`incoming-calls:${session.peer.id}`);
        await peerInviteChannel.subscribe();
        await peerInviteChannel.send({
          type: 'broadcast',
          event: 'incoming-call',
          payload: {
            callId: session.callId,
            callType: session.callType,
            caller: currentUser,
            offer,
          },
        });
        void supabase.removeChannel(peerInviteChannel);
      } else if (offerSdp) {
        await pc.setRemoteDescription(new RTCSessionDescription(offerSdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await channelRef.current?.send({
          type: 'broadcast',
          event: 'signal',
          payload: { type: 'answer', answer, from: currentUser.id },
        });
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Media access failed: ${err.message}`
          : 'Microphone/camera permission is required.'
      );
      setStatusText('Call not connected');
    }
  };

  useEffect(() => {
    const channel = supabase.channel(`call-signal:${session.callId}`);
    channel
      .on('broadcast', { event: 'signal' }, async ({ payload }) => {
        if (payload.from === currentUser.id) return;
        if (payload.type === 'answer' && pcRef.current && payload.answer) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.answer));
          setStatusText('Connecting media...');
        } else if (payload.type === 'ice' && pcRef.current && payload.candidate) {
          try {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {
            // Ignore late ICE candidates
          }
        } else if (payload.type === 'hangup') {
          cleanupMedia();
          onClose();
        }
      })
      .subscribe();
    channelRef.current = channel;

    if (session.direction === 'outgoing') {
      void startPeerConnection('caller');
    }

    return () => {
      cleanupMedia();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.callId]);

  const handleAcceptIncoming = async () => {
    setAccepted(true);
    setStatusText('Connecting WebRTC...');
    await supabase
      .from('calls')
      .update({ call_status: 'accepted', started_at: new Date().toISOString() })
      .eq('id', session.callId);
    await startPeerConnection('callee', session.offerSdp);
  };

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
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
      // Device has single camera
    }
  };

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B2348] text-white flex flex-col justify-between p-6">
      {/* Video Streams */}
      {session.callType === 'video' && (
        <div className="absolute inset-0 pointer-events-none">
          <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover opacity-80" />
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className="absolute top-5 right-5 w-28 h-40 rounded-2xl object-cover border-2 border-white/30 bg-black"
          />
        </div>
      )}

      {/* Top Info */}
      <div className="relative z-10 text-center mt-10">
        <div className="flex justify-center mb-4">
          <Avatar src={session.peer.avatar_url} name={session.peer.full_name} size="xl" />
        </div>
        <h2 className="text-2xl font-bold">{session.peer.full_name}</h2>
        <p className="mt-1 text-sm text-emerald-300 font-medium">
          {isConnected ? formatDuration(elapsedSec) : statusText}
        </p>
        {errorMsg && (
          <div className="mt-4 max-w-sm mx-auto rounded-xl bg-amber-500/20 border border-amber-400/40 px-4 py-2.5 text-xs text-amber-100 flex items-center gap-2 text-left">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="relative z-10 flex items-center justify-center gap-4 mb-6">
        {!accepted ? (
          <>
            <button
              type="button"
              onClick={() => void endCall('rejected')}
              className="w-16 h-16 rounded-full bg-red-600 hover:bg-red-700 flex items-center justify-center cursor-pointer"
              aria-label="Reject call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => void handleAcceptIncoming()}
              className="w-16 h-16 rounded-full bg-[#087A45] hover:bg-[#066337] flex items-center justify-center cursor-pointer"
              aria-label="Accept call"
            >
              {session.callType === 'video' ? <Video className="w-6 h-6" /> : <Volume2 className="w-6 h-6" />}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMute}
              className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer ${
                muted ? 'bg-white text-[#0B2348]' : 'bg-white/15 hover:bg-white/25'
              }`}
              aria-label={muted ? 'Unmute' : 'Mute'}
            >
              {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            </button>
            {session.callType === 'video' && (
              <>
                <button
                  type="button"
                  onClick={toggleCamera}
                  className={`w-12 h-12 rounded-full flex items-center justify-center cursor-pointer ${
                    cameraOff ? 'bg-white text-[#0B2348]' : 'bg-white/15 hover:bg-white/25'
                  }`}
                  aria-label="Toggle camera"
                >
                  {cameraOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => void switchCamera()}
                  className="w-12 h-12 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                  aria-label="Switch camera"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void endCall('ended')}
              className="w-14 h-14 rounded-full bg-red-600 hover:bg-red-700 flex items-center justify-center cursor-pointer"
              aria-label="End call"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
