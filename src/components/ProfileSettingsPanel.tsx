import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  Camera,
  Database,
  Download,
  ExternalLink,
  Fingerprint,
  HelpCircle,
  IdCard,
  KeyRound,
  Lock,
  LogOut,
  MessageSquarePlus,
  Moon,
  Phone,
  Save,
  Share2,
  Shield,
  ShieldCheck,
  Smartphone,
  Sun,
  Type,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  formatFileSize,
  getLatestAppRelease,
  getRoleDisplayLabel,
  resolveBrandLogoUrl,
  supabase,
  updateMyAdmissionNumber,
} from '../lib/supabase';
import { formatDisplayAdmission } from '../data/nd2StudentsRoster';
import {
  getFontStack,
  loadFontPreferences,
  saveAndApplyFontPreferences,
  ZACAST_FONT_OPTIONS,
  type ZACASTFontName,
} from '../lib/fontPreferences';
import {
  resolveDisplayUsername,
  sanitizeUsername,
  saveLocalUsername,
} from '../lib/usernameHelper';
import { extractSupabaseErrorMessage, validateFullNameInput, validatePhoneInput } from '../lib/validation';
import { compressImageForFastUpload, triggerFastDownloadLink } from '../lib/mediaSpeed';
import {
  clearAppLockConfig,
  configureAppLockPin,
  enrollBiometricUnlock,
  getAppLockConfig,
  isBiometricSupported,
  isValidPinFormat,
  updateAppLockSettings,
  verifyAppLockPin,
} from '../lib/appLock';
import type { AppReleaseRecord, AppRole, Profile, UserPreferences } from '../types/database';
import { exportPersonalDataBackup } from '../lib/dataExport';
import { HelpFeedbackPanel, type HelpPanelTab } from './HelpFeedbackPanel';
import { Avatar } from './Avatar';
import { PWAInstallButton } from './PWAInstallButton';
import { TransparentLogo } from './TransparentLogo';

interface ProfileSettingsPanelProps {
  currentUser: Profile;
  globalRole: AppRole;
  preferences: UserPreferences | null;
  theme: 'light' | 'dark';
  brandLogo?: string;
  brandTitle?: string;
  onToggleTheme: (next: 'light' | 'dark') => void;
  onProfileUpdated: () => void;
  onLockNow: () => void;
  onAppLockChanged: () => void;
  onOpenIdCard?: () => void;
  onOpenTools?: () => void;
  onSignOut: () => void;
}

export const ProfileSettingsPanel: React.FC<ProfileSettingsPanelProps> = ({
  currentUser,
  globalRole,
  preferences,
  theme,
  brandLogo,
  brandTitle = 'ZACAST STUDENT CONNECT',
  onToggleTheme,
  onProfileUpdated,
  onLockNow,
  onAppLockChanged,
  onOpenIdCard,
  onOpenTools,
  onSignOut,
}) => {
  const [fullName, setFullName] = useState(currentUser.full_name);
  const [username, setUsername] = useState(() => resolveDisplayUsername(currentUser) || '');
  const [phone, setPhone] = useState(currentUser.phone_number);
  const [about, setAbout] = useState(currentUser.about || '');
  const [level, setLevel] = useState(currentUser.programme_level || 'ND 2');
  const [admissionInput, setAdmissionInput] = useState(
    currentUser.admission_number?.startsWith('NOADM-') || currentUser.admission_number?.startsWith('TEMP-')
      ? ''
      : currentUser.admission_number || ''
  );
  const [savingAdm, setSavingAdm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [blockedList, setBlockedList] = useState<Array<{ id: string; blocked_id: string; profile?: Profile }>>([]);

  // App Lock state
  const [lockConfig, setLockConfig] = useState(() => getAppLockConfig(currentUser.id));
  const [bioSupport, setBioSupport] = useState<{ available: boolean; label: string }>({
    available: false,
    label: 'Fingerprint',
  });
  const [pinModalMode, setPinModalMode] = useState<'setup' | 'change' | 'disable' | null>(null);
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmPinInput, setConfirmPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSaving, setPinSaving] = useState(false);
  const [latestApk, setLatestApk] = useState<(AppReleaseRecord & { public_url: string }) | null>(null);
  const [fontPrefs, setFontPrefs] = useState(() => loadFontPreferences(currentUser.id));
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpInitialTab, setHelpInitialTab] = useState<HelpPanelTab>('ai');
  const [exportingData, setExportingData] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [exportSummary, setExportSummary] = useState<string | null>(null);

  useEffect(() => {
    setFullName(currentUser.full_name);
    setUsername(resolveDisplayUsername(currentUser) || '');
    setPhone(currentUser.phone_number);
    setAbout(currentUser.about || '');
    setLevel(currentUser.programme_level || 'ND 2');
    setAdmissionInput(
      currentUser.admission_number?.startsWith('NOADM-') || currentUser.admission_number?.startsWith('TEMP-')
        ? ''
        : currentUser.admission_number || ''
    );
    setLockConfig(getAppLockConfig(currentUser.id));
    setFontPrefs(loadFontPreferences(currentUser.id));
  }, [currentUser]);

  useEffect(() => {
    void isBiometricSupported().then(setBioSupport);
    void getLatestAppRelease().then(setLatestApk);
  }, []);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase
        .from('blocked_users')
        .select('id, blocked_id, profile:profiles!blocked_users_blocked_id_fkey(*)')
        .eq('blocker_id', currentUser.id);
      setBlockedList((data || []) as unknown as Array<{ id: string; blocked_id: string; profile?: Profile }>);
    })();
  }, [currentUser.id]);

  const handleUploadAvatar = async (rawFile: File) => {
    const file = await compressImageForFastUpload(rawFile);
    const ext = file.name.split('.').pop() || 'png';
    const path = `${currentUser.id}/avatar-${Date.now()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from('avatars')
      .upload(path, file, { upsert: true, cacheControl: '3600' });
    if (upErr) {
      setStatusMsg(upErr.message);
      return;
    }
    const { data } = supabase.storage.from('avatars').getPublicUrl(path);
    await supabase.from('profiles').update({ avatar_url: data.publicUrl }).eq('id', currentUser.id);
    setStatusMsg('Profile photo updated.');
    onProfileUpdated();
  };

  const openPinModal = (mode: 'setup' | 'change' | 'disable') => {
    setPinModalMode(mode);
    setCurrentPinInput('');
    setNewPinInput('');
    setConfirmPinInput('');
    setPinError(null);
  };

  const handlePinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinSaving(true);
    try {
      if (pinModalMode === 'change' || pinModalMode === 'disable') {
        const check = await verifyAppLockPin(currentUser.id, currentPinInput);
        if (!check.ok) {
          setPinError(check.error || 'Current PIN is incorrect.');
          return;
        }
      }

      if (pinModalMode === 'disable') {
        clearAppLockConfig(currentUser.id);
        setLockConfig(null);
        setPinModalMode(null);
        setStatusMsg('App Lock has been turned off.');
        onAppLockChanged();
        return;
      }

      if (!isValidPinFormat(newPinInput)) {
        setPinError('Enter a valid 4-digit numeric PIN.');
        return;
      }
      if (newPinInput !== confirmPinInput) {
        setPinError('The two PIN entries do not match.');
        return;
      }

      const nextCfg = await configureAppLockPin(currentUser.id, newPinInput);
      setLockConfig(nextCfg);
      setPinModalMode(null);
      setStatusMsg(pinModalMode === 'change' ? 'App Lock PIN updated.' : 'App Lock enabled with your 4-digit PIN.');
      onAppLockChanged();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not update App Lock settings.');
    } finally {
      setPinSaving(false);
    }
  };

  const handleToggleBiometric = async () => {
    if (!lockConfig?.enabled) {
      setStatusMsg('Set a 4-digit PIN first before enabling fingerprint unlock.');
      return;
    }
    if (lockConfig.biometricEnabled) {
      const updated = updateAppLockSettings(currentUser.id, { biometricEnabled: false });
      setLockConfig(updated);
      setStatusMsg('Fingerprint unlock disabled. PIN remains active.');
      onAppLockChanged();
      return;
    }

    const res = await enrollBiometricUnlock(
      currentUser.id,
      currentUser.full_name,
      currentUser.admission_number
    );
    if (!res.ok) {
      setStatusMsg(res.error || 'Could not enable fingerprint unlock on this device.');
      return;
    }
    setLockConfig(getAppLockConfig(currentUser.id));
    setStatusMsg('Fingerprint unlock enabled.');
    onAppLockChanged();
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    const nameErr = validateFullNameInput(fullName);
    if (nameErr) {
      setStatusMsg(nameErr);
      return;
    }
    const phoneErr = validatePhoneInput(phone);
    if (phoneErr) {
      setStatusMsg(phoneErr);
      return;
    }
    const cleanUsername = sanitizeUsername(username);
    if (cleanUsername && cleanUsername.length < 3) {
      setStatusMsg('Username must be at least 3 characters (letters, numbers, _ or .).');
      return;
    }
    setSaving(true);
    saveLocalUsername(currentUser.id, cleanUsername);
    const basePayload = {
      full_name: fullName.trim(),
      phone_number: phone.trim(),
      about: about.trim(),
      programme_level: level,
    };
    let { error } = await supabase
      .from('profiles')
      .update({ ...basePayload, username: cleanUsername || null })
      .eq('id', currentUser.id);

    // Graceful retry if SQL migration 008 (username column) has not been applied yet
    if (error && /username|column|PGRST204/i.test(error.message || '')) {
      const retry = await supabase
        .from('profiles')
        .update(basePayload)
        .eq('id', currentUser.id);
      error = retry.error;
    }
    void supabase.auth.updateUser({ data: { username: cleanUsername || null } }).catch(() => {});
    setSaving(false);
    if (error) {
      setStatusMsg(extractSupabaseErrorMessage(error, 'Failed to save profile.'));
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

  const handleSaveAdmissionNumber = async () => {
    const cleaned = admissionInput.trim();
    if (!cleaned || cleaned.length < 4) {
      setStatusMsg('Enter a valid admission number (at least 4 characters).');
      return;
    }
    setSavingAdm(true);
    setStatusMsg(null);
    try {
      const res = await updateMyAdmissionNumber(cleaned);
      if (!res.ok) {
        setStatusMsg(res.error || 'Could not update admission number.');
        return;
      }
      setStatusMsg(
        res.claimed_messages && res.claimed_messages > 0
          ? `Admission number saved! Delivered ${res.claimed_messages} pending message(s) waiting for you.`
          : 'Admission number updated successfully.'
      );
      onProfileUpdated();
    } finally {
      setSavingAdm(false);
    }
  };

  const handleShareApp = async () => {
    const shareData = {
      title: 'ZACAST STUDENT CONNECT',
      text: 'Join ZACAST STUDENT CONNECT — Official ZACAST Department communication app.',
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

  const handleExportMyData = async () => {
    if (exportingData) return;
    setExportingData(true);
    setExportSummary(null);
    setExportProgress('Starting backup...');
    try {
      const res = await exportPersonalDataBackup(currentUser, globalRole, (label) =>
        setExportProgress(label)
      );
      setExportSummary(
        `Saved ${res.fileName} (${formatFileSize(res.sizeBytes)}) — ${res.counts.conversations} chats, ${res.counts.messages} messages, ${res.counts.groups} groups, ${res.counts.localItems} saved hub/AI items.`
      );
      setStatusMsg('Your personal chat & data backup has been exported.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Could not export your data.');
    } finally {
      setExportingData(false);
      setExportProgress(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F6F8] dark:bg-[#0B111A] p-4 sm:p-6">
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
            <h2 className="text-xl font-bold text-[#0B2348] dark:text-[#E9EDEF] truncate">{currentUser.full_name}</h2>
            {resolveDisplayUsername(currentUser) && (
              <p className="text-xs font-medium text-slate-500 dark:text-[#8696A0]">
                ~{resolveDisplayUsername(currentUser)}
              </p>
            )}
            <p className="text-xs text-slate-500 font-mono mt-0.5">
              {currentUser.serial_number ? `#${currentUser.serial_number} · ` : ''}
              {formatDisplayAdmission(currentUser.admission_number)} ·{' '}
              {getRoleDisplayLabel(globalRole, null, currentUser.is_lecturer)}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {currentUser.department} · {currentUser.programme_level || 'ND 2'} · Account: {currentUser.account_status}
            </p>
            {currentUser.is_lecturer && (currentUser.courses_taught?.length || 0) > 0 && (
              <div className="mt-2 flex flex-wrap justify-center sm:justify-start gap-1.5">
                {currentUser.courses_taught!.map((c) => (
                  <span
                    key={c}
                    className="px-2 py-0.5 rounded-md bg-[#E6F4EC] dark:bg-[#005C4B]/50 text-[#087A45] dark:text-[#00A884] text-[10px] font-bold"
                  >
                    {c}
                  </span>
                ))}
              </div>
            )}
          </div>
          <PWAInstallButton compact />
        </div>

        {(onOpenIdCard || onOpenTools) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {onOpenIdCard && (
              <button
                type="button"
                onClick={onOpenIdCard}
                className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 flex items-center gap-3 text-left hover:bg-emerald-50/40 dark:hover:bg-[#202C33] transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-[#00A884] flex items-center justify-center shrink-0">
                  <IdCard className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                    Digital Student ID &amp; QR
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#8696A0] truncate">
                    Offline QR verification &amp; shareable ID card
                  </p>
                </div>
              </button>
            )}
            {onOpenTools && (
              <button
                type="button"
                onClick={onOpenTools}
                className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 flex items-center gap-3 text-left hover:bg-emerald-50/40 dark:hover:bg-[#202C33] transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B] text-[#087A45] dark:text-[#00A884] flex items-center justify-center shrink-0">
                  <CalendarClock className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF]">
                    ZACAST Student Hub
                  </p>
                  <p className="text-xs text-slate-500 dark:text-[#8696A0] truncate">
                    Timetable · Deadlines · CGPA · Bookmarks
                  </p>
                </div>
              </button>
            )}
          </div>
        )}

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
              <label className="block text-xs font-semibold mb-1">Username (~handle)</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">~</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(sanitizeUsername(e.target.value))}
                  placeholder="e.g. danmoyi"
                  maxLength={24}
                  className="w-full min-h-[42px] pl-7 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
              </div>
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
                placeholder={`Available for ${currentUser.department || 'Department'} ${currentUser.programme_level || 'ND 2'} discussions`}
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
            {!currentUser.is_lecturer && (
              <div className="sm:col-span-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                <label className="block text-xs font-semibold mb-1">
                  Admission Number (ND 1 students can add theirs once issued)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={admissionInput}
                    onChange={(e) => setAdmissionInput(e.target.value)}
                    placeholder="e.g. 2407022001 or ND/CS/24/001"
                    className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono"
                  />
                  <button
                    type="button"
                    disabled={savingAdm}
                    onClick={() => void handleSaveAdmissionNumber()}
                    className="min-h-[42px] px-4 rounded-xl bg-[#007A33] hover:bg-[#006128] text-white text-xs font-bold shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    {savingAdm ? 'Saving...' : 'Save Admission No.'}
                  </button>
                </div>
              </div>
            )}
          </div>
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] px-5 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Profile'}
          </button>
        </form>

        {/* App Lock & Fingerprint Security */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-white flex items-center gap-2">
                {lockConfig?.enabled ? (
                  <ShieldCheck className="w-4 h-4 text-[#087A45]" />
                ) : (
                  <Lock className="w-4 h-4 text-[#0B2348] dark:text-slate-300" />
                )}
                App Lock &amp; Fingerprint Security
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Protect your ZACAST chats and admin controls with a 4-digit PIN and fingerprint unlock
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                lockConfig?.enabled
                  ? 'bg-[#E6F4EC] text-[#087A45] dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              {lockConfig?.enabled ? 'Protected' : 'Off'}
            </span>
          </div>

          {!lockConfig?.enabled ? (
            <button
              type="button"
              onClick={() => openPinModal('setup')}
              className="min-h-[44px] px-4 rounded-xl bg-[#0B2348] hover:bg-[#133468] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
            >
              <KeyRound className="w-4 h-4" /> Enable PIN &amp; Fingerprint Lock
            </button>
          ) : (
            <div className="space-y-3.5 pt-1">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={onLockNow}
                  className="min-h-[42px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" /> Lock App Now
                </button>
                <button
                  type="button"
                  onClick={() => openPinModal('change')}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" /> Change PIN
                </button>
                <button
                  type="button"
                  onClick={() => openPinModal('disable')}
                  className="min-h-[42px] px-3.5 rounded-xl border border-red-200 dark:border-red-900 text-red-600 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" /> Turn Off Lock
                </button>
              </div>

              <div className="flex items-center justify-between py-2.5 border-t border-slate-100 dark:border-slate-800 gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium flex items-center gap-2">
                    <Fingerprint className="w-4 h-4 text-[#087A45]" />
                    <span>{bioSupport.label}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {bioSupport.available
                      ? 'Use your device fingerprint sensor to unlock faster'
                      : 'Device fingerprint sensor unavailable in this browser — 4-digit PIN is active'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!bioSupport.available}
                  onClick={() => void handleToggleBiometric()}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold shrink-0 cursor-pointer transition-colors disabled:opacity-45 ${
                    lockConfig.biometricEnabled
                      ? 'bg-[#087A45] text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {lockConfig.biometricEnabled ? 'Enabled' : 'Enable'}
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800 min-w-0">
                <div className="min-w-0">
                  <p className="text-sm font-medium">Auto-lock Timing</p>
                  <p className="text-xs text-slate-500">Choose when the app locks after leaving</p>
                </div>
                <select
                  value={lockConfig.autoLockSeconds}
                  onChange={(e) => {
                    const seconds = Number(e.target.value);
                    const updated = updateAppLockSettings(currentUser.id, { autoLockSeconds: seconds });
                    setLockConfig(updated);
                    onAppLockChanged();
                  }}
                  className="w-full sm:w-auto max-w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                >
                  <option value={0}>Immediately when leaving app</option>
                  <option value={60}>After 1 minute</option>
                  <option value={300}>After 5 minutes</option>
                  <option value={-1}>Only on launch / manual lock</option>
                </select>
              </div>
            </div>
          )}
        </div>

        {/* App & Chat Font Customizer */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222E35] p-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
                <Type className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> App &amp; Chat Text Fonts
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Customize both the interface font and your chat message typography
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-semibold mb-1.5">App Interface Font</label>
              <select
                value={fontPrefs.appFont}
                onChange={(e) => {
                  const next = { ...fontPrefs, appFont: e.target.value as ZACASTFontName };
                  setFontPrefs(next);
                  saveAndApplyFontPreferences(next, currentUser.id);
                  setStatusMsg(`App font updated to ${next.appFont}.`);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm"
              >
                {ZACAST_FONT_OPTIONS.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name} — {f.tagline}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Chat Message Font</label>
              <select
                value={fontPrefs.chatFont}
                onChange={(e) => {
                  const next = { ...fontPrefs, chatFont: e.target.value as ZACASTFontName };
                  setFontPrefs(next);
                  saveAndApplyFontPreferences(next, currentUser.id);
                  setStatusMsg(`Chat text font updated to ${next.chatFont}.`);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm"
              >
                {ZACAST_FONT_OPTIONS.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name} — {f.tagline}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Font Preview Strip */}
          <div className="rounded-xl bg-[#EFEAE2] dark:bg-[#0B141A] border border-slate-200 dark:border-[#222E35] p-3.5 space-y-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Live Preview</p>
            <div className="flex justify-start">
              <div
                style={{ fontFamily: getFontStack(fontPrefs.chatFont) }}
                className="max-w-[85%] rounded-2xl rounded-bl-sm bg-white dark:bg-[#202C33] text-slate-900 dark:text-[#E9EDEF] px-3 py-2 text-[13.5px] shadow-2xs"
              >
                Assalamu alaikum! Class starts at 9:00 AM in CS Lab 2.
              </div>
            </div>
            <div className="flex justify-end">
              <div
                style={{ fontFamily: getFontStack(fontPrefs.chatFont) }}
                className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#D9FDD3] dark:bg-[#005C4B] text-[#0B2348] dark:text-[#E9EDEF] px-3 py-2 text-[13.5px] shadow-2xs"
              >
                Ina kwana! Mun shirya sosai ({fontPrefs.chatFont}).
              </div>
            </div>
          </div>
        </div>

        {/* Appearance & Privacy */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <h3 className="text-sm font-bold text-[#0B2348] dark:text-[#E9EDEF] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#087A45] dark:text-[#00A884]" /> Appearance &amp; Privacy
          </h3>

          <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-[#222E35]">
            <div>
              <p className="text-sm font-medium">Theme (WhatsApp Style)</p>
              <p className="text-xs text-slate-500">Switch between Light Mode and WhatsApp Dark Mode</p>
            </div>
            <button
              type="button"
              onClick={() => {
                const next = theme === 'light' ? 'dark' : 'light';
                onToggleTheme(next);
                void updatePreference({ theme: next });
              }}
              className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-white dark:bg-[#202C33] text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              {theme === 'light' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4 text-[#00A884]" />}
              <span>{theme === 'light' ? 'WhatsApp Dark' : 'Light Mode'}</span>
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

        {/* Official Android APK Download & Share */}
        {latestApk && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45] flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#0B2348] dark:text-white">
                  Android App APK (v{latestApk.version_name})
                </p>
                <p className="text-xs text-slate-500 truncate">
                  {latestApk.file_name} · {formatFileSize(latestApk.file_size_bytes)}
                </p>
                {latestApk.release_notes && (
                  <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">{latestApk.release_notes}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerFastDownloadLink(latestApk.public_url, latestApk.file_name);
                  void supabase.rpc('increment_apk_download', { p_release_id: latestApk.id });
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download APK
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (navigator.share) {
                    try {
                      await navigator.share({
                        title: `ZACAST STUDENT CONNECT v${latestApk.version_name} APK`,
                        text: `Download ZACAST STUDENT CONNECT Android App (v${latestApk.version_name}):`,
                        url: latestApk.public_url,
                      });
                      return;
                    } catch {
                      // fallback copy
                    }
                  }
                  await navigator.clipboard?.writeText(latestApk.public_url);
                  setStatusMsg('APK download link copied to share with classmates.');
                }}
                className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5 text-[#087A45]" /> Share APK
              </button>
            </div>
          </div>
        )}

        {/* Data Export & Backup (Every User: Student, Lecturer, Admin, Super Admin) */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45] dark:text-[#00A884] flex items-center justify-center shrink-0">
                <Database className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">
                  Export My Chats &amp; Data
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Download a personal JSON backup of your profile, chats, messages, groups, calls, notifications, and Student Hub items in case of app issues.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={exportingData}
              onClick={() => void handleExportMyData()}
              className="min-h-[42px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {exportingData ? exportProgress || 'Exporting...' : 'Export My Chats & Data'}
            </button>
          </div>
          {exportSummary && (
            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-[11px] font-medium text-[#087A45] dark:text-emerald-300">
              {exportSummary}
            </div>
          )}
        </div>

        {/* Help Center (Role-Scoped AI) & Feedback */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45] dark:text-[#00A884] flex items-center justify-center shrink-0">
              <HelpCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">
                Help Center &amp; Feedback
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ask the role-scoped Help AI anything about using the app, browse guides &amp; FAQs, or send feedback and bug reports.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setHelpInitialTab('ai');
                setHelpOpen(true);
              }}
              className="min-h-[42px] px-4 rounded-xl bg-[#0B2348] hover:bg-[#133468] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" /> Open Help &amp; AI Guide
            </button>
            <button
              type="button"
              onClick={() => {
                setHelpInitialTab('feedback');
                setHelpOpen(true);
              }}
              className="min-h-[42px] px-4 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-[#007A33] dark:text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-emerald-100/80 dark:hover:bg-emerald-950/50"
            >
              <MessageSquarePlus className="w-4 h-4" /> Send Feedback
            </button>
          </div>
        </div>

        {/* About, NACOSS Chapter Publisher & Developer Contact */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <div className="flex items-center justify-center gap-4">
            <div className="w-18 h-18 sm:w-20 sm:h-20">
              <TransparentLogo
                src={resolveBrandLogoUrl(brandLogo)}
                alt={`${brandTitle} Logo`}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="w-18 h-18 sm:w-20 sm:h-20 rounded-full overflow-hidden border-2 border-[#EAB308] shadow-sm shrink-0">
              <TransparentLogo
                src={`${import.meta.env.BASE_URL}nacoss-logo.jpg`}
                alt="NACOSS ZACAST CHAPTER Logo"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
          <div>
            <h3 className="font-display text-lg font-extrabold text-[#007A33] dark:text-white">{brandTitle}</h3>
            <p className="text-xs text-[#087A45] font-semibold">Chat · Share · Connect · v1.0.0</p>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              A professional communication platform for {currentUser.department || 'Computer Science'} ({currentUser.programme_level || 'ND 2'}), Zamfara College of Arts, Science and Technology (ZACAST).
            </p>
          </div>

          <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/60 px-4 py-3 text-center space-y-1 max-w-md mx-auto">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#007A33] dark:text-emerald-300">
              Published by NACOSS ZACAST CHAPTER 2026
            </p>
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Software Director · NACOSS ZACAST Chapter
            </p>
          </div>

          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2.5 text-sm">
            <p className="text-xs font-bold text-slate-500">Developer Contact</p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
              <a
                href="tel:09133584293"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-[#007A33] dark:text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <Phone className="w-4 h-4 text-[#087A45]" /> 09133584293
              </a>
              <a
                href="https://useemaipaint-pixel.github.io/IT-S-MAIPAINT-TECH-/"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-[#007A33] dark:text-white text-xs font-semibold inline-flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-slate-700"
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

          <div className="pt-1 space-y-0.5">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Copyright © 2026 NACOSS ZACAST CHAPTER. All rights reserved.
            </p>
            <p className="text-[10px] text-slate-400 dark:text-slate-500">
              ZACAST STUDENT CONNECT · Office of the Software Director
            </p>
          </div>
        </div>
      </div>

      {/* PIN Setup / Change / Disable Modal */}
      <AnimatePresence>
        {pinModalMode && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handlePinSubmit}
              className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white">
                  {pinModalMode === 'setup'
                    ? 'Set 4-Digit App PIN'
                    : pinModalMode === 'change'
                      ? 'Change App PIN'
                      : 'Disable App Lock'}
                </h3>
                <button type="button" onClick={() => setPinModalMode(null)} className="p-1 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {(pinModalMode === 'change' || pinModalMode === 'disable') && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Current 4-Digit PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    pattern="\d{4}"
                    required
                    value={currentPinInput}
                    onChange={(e) => setCurrentPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="••••"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base tracking-[0.4em] text-center font-mono"
                  />
                </div>
              )}

              {pinModalMode !== 'disable' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-1">New 4-Digit PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      pattern="\d{4}"
                      required
                      value={newPinInput}
                      onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base tracking-[0.4em] text-center font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Confirm 4-Digit PIN</label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      pattern="\d{4}"
                      required
                      value={confirmPinInput}
                      onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="••••"
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base tracking-[0.4em] text-center font-mono"
                    />
                  </div>
                </>
              )}

              {pinError && <p className="text-xs text-red-600 font-medium">{pinError}</p>}

              <button
                type="submit"
                disabled={pinSaving}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold cursor-pointer ${
                  pinModalMode === 'disable' ? 'bg-red-600 hover:bg-red-700' : 'bg-[#087A45] hover:bg-[#066337]'
                }`}
              >
                {pinSaving
                  ? 'Saving...'
                  : pinModalMode === 'disable'
                    ? 'Turn Off App Lock'
                    : 'Save App PIN'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      <HelpFeedbackPanel
        open={helpOpen}
        initialTab={helpInitialTab}
        currentUser={currentUser}
        globalRole={globalRole}
        onClose={() => setHelpOpen(false)}
        onExportPersonalData={() => void handleExportMyData()}
      />
    </div>
  );
};
