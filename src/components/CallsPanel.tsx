import React, { useCallback, useEffect, useState } from 'react';
import { Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Video, Users } from 'lucide-react';
import { formatTimeShort, normalizeStrictProgrammeLevel, supabase } from '../lib/supabase';
import { formatDisplayAdmission } from '../data/nd2StudentsRoster';
import type { CallRecord, Profile } from '../types/database';
import { Avatar } from './Avatar';

interface CallsPanelProps {
  currentUser: Profile;
  allProfiles: Profile[];
  activeStatusUserIds?: Set<string>;
  onViewProfile?: (user: Profile) => void;
  onStartCall: (target: Profile, callType: 'voice' | 'video', conversationId: string | null) => void;
}

const CALLS_CACHE_PREFIX = 'zacast_cache_calls_v2_';

export const CallsPanel: React.FC<CallsPanelProps> = ({
  currentUser,
  allProfiles,
  activeStatusUserIds,
  onViewProfile,
  onStartCall,
}) => {
  const myStrictLevel = normalizeStrictProgrammeLevel(currentUser.programme_level);
  const callsCacheKey = `${CALLS_CACHE_PREFIX}${currentUser.id}_${currentUser.department_id || 'cs'}_${myStrictLevel}`;

  const [calls, setCalls] = useState<CallRecord[]>(() => {
    try {
      const raw = localStorage.getItem(callsCacheKey);
      return raw ? (JSON.parse(raw) as CallRecord[]) : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(calls.length === 0);
  const [pickerOpen, setPickerOpen] = useState(false);

  const loadCalls = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('calls')
        .select(
          `*,
           caller:profiles!calls_caller_id_fkey(*),
           callee:profiles!calls_callee_id_fkey(*)`
        )
        .or(`caller_id.eq.${currentUser.id},callee_id.eq.${currentUser.id}`)
        .order('created_at', { ascending: false })
        .limit(40);
      if (!error && data) {
        setCalls(data as CallRecord[]);
        try {
          localStorage.setItem(callsCacheKey, JSON.stringify(data));
        } catch {
          // Ignore quota issues
        }
      }
    } finally {
      setLoading(false);
    }
  }, [callsCacheKey, currentUser.id]);

  useEffect(() => {
    void loadCalls();
    const channel = supabase
      .channel(`calls-history:${currentUser.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, () => {
        void loadCalls();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [currentUser.id, loadCalls]);

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-[#0B2348] dark:text-white">Calls</h2>
            <p className="text-xs text-slate-500">High-clarity WebRTC voice and video calls with ring alerts</p>
          </div>
          <button
            type="button"
            onClick={() => setPickerOpen((s) => !s)}
            className="min-h-[42px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <Phone className="w-4 h-4" /> New Call
          </button>
        </div>

        {pickerOpen && (
          <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-2">
            <p className="text-xs font-bold text-[#0B2348] dark:text-white">Select classmate to call</p>
            <div className="max-h-60 overflow-y-auto scroll-smooth-touch divide-y divide-slate-100 dark:divide-slate-800">
              {allProfiles
                .filter((p) => p.id !== currentUser.id)
                .map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onViewProfile?.(p)}
                      className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                    >
                      <Avatar
                        src={p.avatar_url}
                        name={p.full_name}
                        size="sm"
                        isOnline={p.is_online}
                        showOnline
                        hasActiveStatus={activeStatusUserIds?.has(p.id)}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate text-[#0B2348] dark:text-white">
                          {p.full_name}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono truncate">
                          {formatDisplayAdmission(p.admission_number)}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setPickerOpen(false);
                          onStartCall(p, 'voice', null);
                        }}
                        className="p-2 rounded-lg bg-[#E6F4EC] text-[#087A45] hover:bg-[#d1ebd9] cursor-pointer"
                        aria-label={`Voice call ${p.full_name}`}
                      >
                        <Phone className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPickerOpen(false);
                          onStartCall(p, 'video', null);
                        }}
                        className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#0B2348] dark:text-white cursor-pointer"
                        aria-label={`Video call ${p.full_name}`}
                      >
                        <Video className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
          {loading ? (
            <div className="p-6 text-center text-xs text-slate-500">Loading call history...</div>
          ) : calls.length === 0 ? (
            <div className="p-10 text-center">
              <Users className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No calls yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Start a voice or video call from a chat or tap New Call above.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {calls.map((c) => {
                const isOutgoing = c.caller_id === currentUser.id;
                const peer = isOutgoing ? c.callee : c.caller;
                const isMissed = c.call_status === 'missed' || c.call_status === 'rejected';
                return (
                  <div key={c.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => peer && onViewProfile?.(peer)}
                      className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                    >
                      <Avatar
                        src={peer?.avatar_url}
                        name={peer?.full_name || 'Student'}
                        size="md"
                        isOnline={peer?.is_online}
                        showOnline
                        hasActiveStatus={peer ? activeStatusUserIds?.has(peer.id) : false}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">
                          {peer?.full_name || 'Student'}
                        </p>
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-0.5">
                          {isMissed ? (
                            <PhoneMissed className="w-3.5 h-3.5 text-red-500" />
                          ) : isOutgoing ? (
                            <PhoneOutgoing className="w-3.5 h-3.5 text-[#087A45]" />
                          ) : (
                            <PhoneIncoming className="w-3.5 h-3.5 text-[#0B2348] dark:text-emerald-400" />
                          )}
                          <span className="capitalize">{c.call_status}</span>
                          <span>·</span>
                          <span>{formatTimeShort(c.created_at)}</span>
                        </div>
                      </div>
                    </button>
                    {peer && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onStartCall(peer, c.call_type, c.conversation_id)}
                          className="p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-[#087A45] cursor-pointer"
                          aria-label="Call back"
                        >
                          {c.call_type === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
