import React, { useEffect, useState } from 'react';
import {
  Camera,
  ExternalLink,
  LogOut,
  Moon,
  Phone,
  Save,
  Share2,
  Shield,
  Sun,
  UserCheck,
} from 'lucide-react';
import { getRoleDisplayLabel, supabase } from '../lib/supabase';
import type { AppRole, Profile, UserPreferences } from '../types/database';
import { Avatar } from './Avatar';
import { PWAInstallButton } from './PWAInstallButton';

interface ProfileSettingsPanelProps {
  currentUser: Profile;
  globalRole: AppRole;
  preferences: UserPreferences | null;
  theme: 'light' | 'dark';
  onToggleTheme: (next: 'light' | 'dark') => void;
  onProfileUpdated: () => void;
  onSignOut: () => void;
}

export const ProfileSettingsPanel: React.FC<ProfileSettingsPanelProps> = ({
  currentUser,
  globalRole,
  preferences,
  theme,
  onToggleTheme,
  onProfileUpdated,
  onSignOut,
}) => {
  const [fullName, setFullName] = useState(currentUser.full_name);
  const [phone, setPhone] = useState(currentUser.phone_number);
  const [about, setAbout] = useState(currentUser.about || '');
  const [level, setLevel] = useState(currentUser.programme_level || 'ND 2');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [blockedList, setBlockedList] = useState<Array<{ id: string; blocked_id: string; profile?: Profile }>>([]);

  useEffect(() => {
    setFullName(currentUser.full_name);
    setPhone(currentUser.phone_number);
    setAbout(currentUser.about || '');
    setLevel(currentUser.programme_level || 'ND 2');
  }, [currentUser]);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase
        .from('blocked_users')
        .select('id, blocked_id, profile:profiles!blocked_users_blocked_id_fkey(*)')
        .eq('blocker_id', currentUser.id);
      setBlockedList((data || []) as unknown as Array<{ id: string; blocked_id: string; profile?: Profile }>);
    })();
  }, [currentUser.id]);

  const handleUploadAvatar = async (file: File) => {
    const ext = file.name.split('.').pop() || 'png';
    const path = `${currentUser.id}/avatar-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage.from('avatars').upload(path, file, { upsert: true });
    if (upErr) {
      setStatusMsg(upErr.message);
      return;
    }
    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    await supabase.from('profiles').update({ avatar_url: data.publicUrl }).eq('id', currentUser.id);
    setStatusMsg('Profile photo updated.');
    onProfileUpdated();
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: fullName.trim(),
        phone_number: phone.trim(),
        about: about.trim(),
        programme_level: level,
      })
      .eq('id', currentUser.id);
    setSaving(false);
    if (error) {
      setStatusMsg(error.message);
    } else {
      setStatusMsg('Profile saved.');
      onProfileUpdated();
    }
  };

  const updatePreference = async (patch: Partial<UserPreferences>) => {
    await supabase
      .from('user_preferences')
      .upsert({ user_id: currentUser.id, ...patch }, { onConflict: 'user_id' });
    onProfileUpdated();
  };

  const handleShareApp = async () => {
    const shareData = {
      title: 'ZACAST CS CONNECT',
      text: 'Join ZACAST CS CONNECT — Computer Science Department ND 2 communication app.',
      url: window.location.origin,
    };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // User cancelled share
      }
    }
    await navigator.clipboard?.writeText(window.location.origin);
    setStatusMsg('App link copied to clipboard.');
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F4F6F8] dark:bg-[#0B111A] p-4 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-5">
        {/* Profile Header */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col sm:flex-row items-center gap-5">
          <div className="relative">
            <Avatar src={currentUser.avatar_url} name={currentUser.full_name} size="xl" />
            <label
              className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#087A45] text-white flex items-center justify-center cursor-pointer shadow-sm hover:bg-[#066337]"
              title="Change profile photo"
            >
              <Camera className="w-4 h-4" />
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadAvatar(f);
                }}
              />
            </label>
          </div>
          <div className="text-center sm:text-left flex-1 min-w-0">
            <h2 className="text-xl font-bold text-[#0B2348] dark:text-white truncate">{currentUser.full_name}</h2>
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              {currentUser.admission_number} · {getRoleDisplayLabel(globalRole)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {currentUser.department} · {currentUser.programme_level || 'ND 2'} · Account: {currentUser.account_status}
            </p>
          </div>
          <PWAInstallButton compact />
        </div>

        {statusMsg && (
          <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-4 py-2.5 text-xs text-[#087A45] dark:text-emerald-300">
            {statusMsg}
          </div>
        )}

        {/* Edit Profile Form */}
        <form
          onSubmit={handleSaveProfile}
          className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4"
        >
          <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">Personal Information</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold mb-1">Full Name</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Phone Number</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">About / Bio</label>
              <input
                type="text"
                value={about}
                onChange={(e) => setAbout(e.target.value)}
                placeholder="Available for CS ND 2 group discussions"
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Programme Level</label>
              <select
                value={level}
                onChange={(e) => setLevel(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
              >
                <option value="ND 2">ND 2</option>
                <option value="ND 1">ND 1</option>
                <option value="Staff / Lecturer">Staff / Lecturer</option>
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] px-5 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>

        {/* Appearance & Privacy */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#087A45]" /> Appearance &amp; Privacy
          </h3>

          <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <p className="text-sm font-medium">Theme</p>
              <p className="text-xs text-slate-500">Switch between Light and Dark mode</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = theme === 'light' ? 'dark' : 'light';
                onToggleTheme(next);
                void updatePreference({ theme: next });
              }}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
              <span>{theme === 'light' ? 'Dark Mode' : 'Light Mode'}</span>
            </button>
          </div>

          <label className="flex items-center justify-between py-1.5 text-sm cursor-pointer">
            <span>Show Online &amp; Last Seen status</span>
            <input
              type="checkbox"
              checked={preferences?.show_online_status ?? true}
              onChange={(e) => void updatePreference({ show_online_status: e.target.checked, show_last_seen: e.target.checked })}
            />
          </label>

          <label className="flex items-center justify-between py-1.5 text-sm cursor-pointer">
            <span>Send Read Receipts</span>
            <input
              type="checkbox"
              checked={preferences?.read_receipts_enabled ?? true}
              onChange={(e) => void updatePreference({ read_receipts_enabled: e.target.checked })}
            />
          </label>

          <label className="flex items-center justify-between py-1.5 text-sm cursor-pointer">
            <span>Notification Sound &amp; Vibration</span>
            <input
              type="checkbox"
              checked={preferences?.sound_enabled ?? true}
              onChange={(e) => void updatePreference({ sound_enabled: e.target.checked, vibration_enabled: e.target.checked })}
            />
          </label>

          {blockedList.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">Blocked Users</p>
              <div className="space-y-1.5">
                {blockedList.map((b) => (
                  <div key={b.id} className="flex items-center justify-between text-xs">
                    <span>{b.profile?.full_name || 'User'}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await supabase.from('blocked_users').delete().eq('id', b.id);
                        setBlockedList((prev) => prev.filter((x) => x.id !== b.id));
                      }}
                      className="text-[#087A45] font-semibold cursor-pointer inline-flex items-center gap-1"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Unblock
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* About & Developer Contact (Exact specifications) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <div className="w-20 h-20 mx-auto">
            <img src={`${import.meta.env.BASE_URL}zacast-logo.png`} alt="ZACAST CS CONNECT Logo" className="w-full h-full object-contain" />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-[#0B2348] dark:text-white">ZACAST CS CONNECT</h3>
            <p className="text-xs text-[#087A45] font-semibold">Chat · Share · Connect · v1.0.0</p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              A professional communication platform for the Computer Science Department, ND 2, Zamfara College of Arts, Science and Technology (ZACAST).
            </p>
          </div>

          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2.5 text-sm">
            <p className="text-xs font-bold text-slate-500">Developer Contact</p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <a
                href="tel:09133584293"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-[#0B2348] dark:text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <Phone className="w-4 h-4 text-[#087A45]" /> 09133584293
              </a>
              <a
                href="https://useemaipaint-pixel.github.io/IT-S-MAIPAINT-TECH/"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-[#0B2348] dark:text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <ExternalLink className="w-4 h-4 text-[#087A45]" /> Developer Portfolio
              </a>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2 justify-center">
            <button
              type="button"
              onClick={() => void handleShareApp()}
              className="min-h-[44px] px-6 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <Share2 className="w-4 h-4" /> Share App
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[44px] px-6 rounded-xl border border-red-200 dark:border-red-900 text-red-600 text-xs font-semibold inline-flex items-center justify-center gap-2 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>

          <p className="text-[11px] text-slate-400">© 2026 ZACAST CS CONNECT. All rights reserved.</p>
        </div>
      </div>
    </div>
  );
};
