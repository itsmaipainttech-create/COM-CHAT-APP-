import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import {
  admissionToAuthEmail,
  claimLecturerPortalInvite,
  nameToFallbackAuthEmail,
  normalizeAdmissionNumber,
  resetLecturerPasswordByCode,
  resolveLoginIdentity,
  supabase,
  validateRegistrationFields,
  verifyLecturerPortalLogin,
} from '../lib/supabase';
import {
  extractSupabaseErrorMessage,
  validateEmailInput,
  validatePasswordInput,
  validatePhoneInput,
} from '../lib/validation';
import { findRosterStudentByAdmission } from '../data/nd2StudentsRoster';
import { Avatar } from './Avatar';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthScreenProps {
  onSignedIn: () => void;
}

type AuthMode = 'login' | 'register' | 'recovery' | 'lecturer' | 'lecturer_recovery';
type RecoveryChannel = 'email' | 'whatsapp';

interface DetectedRosterInfo {
  serialNumber: number;
  fullName: string;
  admissionNumber: string;
  avatarUrl: string | null;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onSignedIn }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Registration fields
  const [fullName, setFullName] = useState('');
  const [admissionNumber, setAdmissionNumber] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [programmeLevel, setProgrammeLevel] = useState('ND 2');
  const [registerPassword, setRegisterPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [detectedRoster, setDetectedRoster] = useState<DetectedRosterInfo | null>(null);

  // Recovery fields (Gmail OTP & WhatsApp OTP)
  const [recoveryChannel, setRecoveryChannel] = useState<RecoveryChannel>('email');
  const [recoveryEmailInput, setRecoveryEmailInput] = useState('');
  const [recoveryPhoneInput, setRecoveryPhoneInput] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [waNotConfigured, setWaNotConfigured] = useState(false);

  // Lecturer Portal fields
  const [lecName, setLecName] = useState('');
  const [lecCode, setLecCode] = useState('');
  const [lecPassword, setLecPassword] = useState('');
  const [lecNewPassword, setLecNewPassword] = useState('');

  // Auto-open Lecturer Portal when opened via Super Admin share link (?portal=lecturer&name=...&code=...)
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('portal') === 'lecturer') {
        setMode('lecturer');
        const qName = params.get('name');
        const qCode = params.get('code');
        if (qName) setLecName(qName);
        if (qCode) setLecCode(qCode.toUpperCase());
      }
    } catch {
      // Ignore URL parse errors
    }
  }, []);

  // Live admission number auto-detection (local 215 PDF roster + DB student_roster avatar)
  useEffect(() => {
    const trimmed = admissionNumber.trim();
    if (!trimmed) {
      setDetectedRoster(null);
      return;
    }

    const localMatch = findRosterStudentByAdmission(trimmed);
    if (localMatch) {
      setDetectedRoster({
        serialNumber: localMatch.serialNumber,
        fullName: localMatch.fullName,
        admissionNumber: localMatch.admissionNumber,
        avatarUrl: null,
      });
      setFullName(localMatch.fullName);
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next.fullName;
        delete next.admissionNumber;
        return next;
      });
    } else {
      setDetectedRoster(null);
    }

    let cancelled = false;
    const norm = normalizeAdmissionNumber(trimmed);
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await supabase
          .from('student_roster')
          .select('serial_number, full_name, admission_number, avatar_url')
          .eq('admission_number_normalized', norm)
          .maybeSingle();
        if (!cancelled && data) {
          setDetectedRoster({
            serialNumber: data.serial_number,
            fullName: data.full_name,
            admissionNumber: data.admission_number,
            avatarUrl: data.avatar_url || null,
          });
          setFullName(data.full_name);
        }
      } catch {
        // Table student_roster may not exist before migration 003
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [admissionNumber]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (identifier.trim().length < 2) {
      setErrorMsg('Enter your Admission Number or Full Name (at least 2 characters).');
      return;
    }
    if (loginPassword.length < 1) {
      setErrorMsg('Enter your password.');
      return;
    }

    setLoading(true);
    try {
      const resolved = await resolveLoginIdentity(identifier);
      if (!resolved.ok || !resolved.email) {
        setErrorMsg(resolved.error || 'Could not find that account.');
        return;
      }

      if (resolved.account_status === 'suspended') {
        setErrorMsg('Your account has been suspended by an administrator. Contact a department admin.');
        return;
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: resolved.email,
        password: loginPassword,
      });

      if (error) {
        setErrorMsg(
          error.message.includes('Invalid login credentials')
            ? 'Incorrect password. Please check your password and try again.'
            : error.message
        );
        return;
      }

      if (data.session) {
        onSignedIn();
      }
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Sign-in failed. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const validation = validateRegistrationFields({
      fullName,
      admissionNumber,
      phoneNumber,
      password: registerPassword,
      email: recoveryEmail,
    });
    setFieldErrors(validation.errors);
    if (!validation.valid) return;

    setLoading(true);
    try {
      const cleanAdm = admissionNumber.trim();
      if (cleanAdm.length > 0) {
        const { data: available, error: availErr } = await supabase.rpc('is_admission_number_available', {
          p_admission_number: cleanAdm,
        });
        if (availErr) {
          setErrorMsg(
            'Database setup is required before registering. Run migrations in Supabase SQL Editor.'
          );
          return;
        }
        if (available === false) {
          setFieldErrors({ admissionNumber: 'This admission number is already registered.' });
          setErrorMsg('An account with this admission number already exists. Sign in instead.');
          return;
        }
      }

      const authEmail =
        recoveryEmail.trim().length > 0
          ? recoveryEmail.trim().toLowerCase()
          : cleanAdm.length > 0
            ? admissionToAuthEmail(cleanAdm)
            : nameToFallbackAuthEmail(fullName);

      const userMeta: Record<string, string | number> = {
        full_name: fullName.trim(),
        phone_number: phoneNumber.trim(),
        programme_level: programmeLevel,
      };
      if (cleanAdm.length > 0) {
        userMeta.admission_number = cleanAdm.toUpperCase();
      }
      if (detectedRoster?.serialNumber) {
        userMeta.serial_number = detectedRoster.serialNumber;
      }
      if (detectedRoster?.avatarUrl) {
        userMeta.avatar_url = detectedRoster.avatarUrl;
      }

      const { data, error } = await supabase.auth.signUp({
        email: authEmail,
        password: registerPassword,
        options: {
          data: userMeta,
        },
      });

      if (error) {
        if (error.message.toLowerCase().includes('already registered')) {
          setErrorMsg('That email or admission number is already registered. Try signing in.');
        } else {
          setErrorMsg(error.message);
        }
        return;
      }

      if (data.session) {
        onSignedIn();
      } else {
        setInfoMsg(
          recoveryEmail.trim()
            ? 'Account created! Check your Gmail/email to confirm your address, or sign in once verified.'
            : 'Account created! You can now sign in with your full name or admission number.'
        );
        setMode('login');
        setIdentifier(cleanAdm.length > 0 ? normalizeAdmissionNumber(cleanAdm).toUpperCase() : fullName.trim());
      }
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Registration failed.'));
    } finally {
      setLoading(false);
    }
  };

  const resetRecoveryState = (channel: RecoveryChannel) => {
    setRecoveryChannel(channel);
    setOtpSent(false);
    setOtpCode('');
    setNewPassword('');
    setWaNotConfigured(false);
    setErrorMsg(null);
    setInfoMsg(null);
  };

  const handleSendEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const emailErr = validateEmailInput(recoveryEmailInput, true);
    if (emailErr) {
      setErrorMsg(emailErr);
      return;
    }

    setLoading(true);
    try {
      const cleanEmail = recoveryEmailInput.trim().toLowerCase();
      const { error } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          shouldCreateUser: false,
        },
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setOtpSent(true);
      setInfoMsg(`A 6-digit OTP code has been sent to ${cleanEmail}. Check your inbox or spam folder.`);
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Could not send Gmail/Email OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyEmailOtpAndReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const code = otpCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setErrorMsg('Enter the exact 6-digit OTP code from your email.');
      return;
    }
    const passErr = validatePasswordInput(newPassword);
    if (passErr) {
      setErrorMsg(passErr);
      return;
    }

    setLoading(true);
    try {
      const cleanEmail = recoveryEmailInput.trim().toLowerCase();
      const { data, error } = await supabase.auth.verifyOtp({
        email: cleanEmail,
        token: code,
        type: 'email',
      });
      if (error || !data.session) {
        setErrorMsg(error?.message || 'Invalid or expired OTP code.');
        return;
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateErr) {
        setErrorMsg(updateErr.message);
        return;
      }

      setInfoMsg('Password reset complete! Signing you in...');
      onSignedIn();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'OTP verification failed.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSendWhatsAppOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    setWaNotConfigured(false);

    const phoneErr = validatePhoneInput(recoveryPhoneInput);
    if (phoneErr) {
      setErrorMsg(phoneErr);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/whatsapp-otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: recoveryPhoneInput.trim() }),
      });
      const json = await res.json().catch(() => ({ ok: false, error: 'Server unreachable.' }));
      if (!res.ok || !json.ok) {
        if (json.configured === false) {
          setWaNotConfigured(true);
        }
        setErrorMsg(json.error || 'Could not send WhatsApp OTP.');
        return;
      }
      setOtpSent(true);
      setInfoMsg(json.message || '6-digit OTP sent to your WhatsApp number.');
    } catch {
      setWaNotConfigured(true);
      setErrorMsg('WhatsApp OTP service is unavailable right now. Use Gmail / Email OTP or contact Admin.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyWhatsAppOtpAndReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const code = otpCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setErrorMsg('Enter the exact 6-digit OTP sent to your WhatsApp.');
      return;
    }
    const passErr = validatePasswordInput(newPassword);
    if (passErr) {
      setErrorMsg(passErr);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/whatsapp-otp/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: recoveryPhoneInput.trim(),
          code,
          newPassword,
        }),
      });
      const json = await res.json().catch(() => ({ ok: false, error: 'Verification failed.' }));
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error || 'Invalid or expired OTP code.');
        return;
      }
      setInfoMsg(json.message || 'Password updated! Sign in with your new password.');
      setMode('login');
      setOtpSent(false);
      setOtpCode('');
      setNewPassword('');
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Failed to verify WhatsApp OTP.'));
    } finally {
      setLoading(false);
    }
  };

  const handleLecturerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    const trimmedName = lecName.trim();
    const trimmedCode = lecCode.trim().toUpperCase();
    if (trimmedName.length < 2) {
      setErrorMsg('Enter your full name exactly as provided by the Super Admin.');
      return;
    }
    if (trimmedCode.length < 3) {
      setErrorMsg('Enter your Lecturer Staff Access Code.');
      return;
    }
    if (lecPassword.length < 1) {
      setErrorMsg('Enter your password (or choose a new password if this is your first login).');
      return;
    }

    setLoading(true);
    try {
      const verified = await verifyLecturerPortalLogin(trimmedName, trimmedCode);
      if (!verified.ok) {
        setErrorMsg(verified.error || 'Invalid Lecturer Name or Staff Code.');
        return;
      }

      const resolvedName = verified.lecturer_name || trimmedName;
      const resolvedCode = verified.staff_code || trimmedCode;

      if (verified.claimed && verified.auth_email) {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: verified.auth_email,
          password: lecPassword,
        });
        if (error) {
          setErrorMsg(
            error.message.includes('Invalid login credentials')
              ? 'Incorrect password. Tap "Forgot Lecturer Password?" below to reset using your Staff Code.'
              : error.message
          );
          return;
        }
        if (data.session) {
          await claimLecturerPortalInvite(resolvedName, resolvedCode);
          onSignedIn();
        }
        return;
      }

      // First-time Lecturer activation
      const passErr = validatePasswordInput(lecPassword);
      if (passErr) {
        setErrorMsg(`First-time setup: ${passErr}`);
        return;
      }

      const safeCodeSlug = resolvedCode.toLowerCase().replace(/[^a-z0-9]/g, '') || 'staff';
      const lecAuthEmail = `${safeCodeSlug}.${Date.now().toString(36)}@lecturers.zacast.edu.ng`;

      const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
        email: lecAuthEmail,
        password: lecPassword,
        options: {
          data: {
            full_name: resolvedName,
            is_lecturer: true,
            contact_email: verified.email || '',
          },
        },
      });

      if (signUpErr) {
        setErrorMsg(signUpErr.message);
        return;
      }

      if (!signUpData.session) {
        const { error: loginRetryErr } = await supabase.auth.signInWithPassword({
          email: lecAuthEmail,
          password: lecPassword,
        });
        if (loginRetryErr) {
          setErrorMsg('Lecturer account created, but email confirmation is active in Supabase Auth. Confirm email or disable confirmation.');
          return;
        }
      }

      const claimRes = await claimLecturerPortalInvite(resolvedName, resolvedCode);
      if (!claimRes.ok) {
        setErrorMsg(claimRes.error || 'Could not activate Lecturer Admin permissions.');
        return;
      }

      onSignedIn();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Lecturer login failed.'));
    } finally {
      setLoading(false);
    }
  };

  const handleLecturerPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (lecName.trim().length < 2 || lecCode.trim().length < 3) {
      setErrorMsg('Enter both your Full Name and Lecturer Staff Code.');
      return;
    }
    const passErr = validatePasswordInput(lecNewPassword);
    if (passErr) {
      setErrorMsg(passErr);
      return;
    }

    setLoading(true);
    try {
      const res = await resetLecturerPasswordByCode(lecName, lecCode, lecNewPassword);
      if (!res.ok || !res.auth_email) {
        setErrorMsg(res.error || 'Could not reset lecturer password.');
        return;
      }
      const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
        email: res.auth_email,
        password: lecNewPassword,
      });
      if (!signInErr && signInData.session) {
        onSignedIn();
        return;
      }
      setInfoMsg('Lecturer password updated! Sign in with your new password.');
      setMode('lecturer');
      setLecPassword('');
      setLecNewPassword('');
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Password reset failed.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F4F6F8] dark:bg-[#0B141A]">
      {/* Left Desktop Brand Column */}
      <div className="hidden lg:flex lg:w-5/12 xl:w-1/2 bg-[#0B2348] dark:bg-[#111B21] text-white flex-col justify-between p-12 relative overflow-hidden">
        <div className="flex items-center gap-4 z-10">
          <div className="w-14 h-14 rounded-2xl bg-white p-1.5 flex items-center justify-center shrink-0">
            <img src={`${import.meta.env.BASE_URL}zacast-logo.png`} alt="ZACAST Logo" className="w-full h-full object-contain" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">ZACAST CS CONNECT</h1>
            <p className="text-xs text-slate-300">Computer Science Department · ND 2</p>
          </div>
        </div>

        <div className="z-10 max-w-md my-auto py-8">
          <h2 className="text-3xl xl:text-4xl font-extrabold leading-tight text-balance">
            Stay connected across your department.
          </h2>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed">
            Private messaging, ND 2 course groups, official department documents, 24h status updates, student directory, and real-time voice/video calls.
          </p>

          <div className="mt-8 grid grid-cols-2 gap-4 text-xs text-slate-200 border-t border-white/15 pt-6">
            <div>
              <p className="font-semibold text-white">215 ND 2 Roster</p>
              <p className="mt-1 text-slate-300">Auto-detects name &amp; S/N from admission no.</p>
            </div>
            <div>
              <p className="font-semibold text-white">Department Docs</p>
              <p className="mt-1 text-slate-300">Verified lecture notes &amp; official APK</p>
            </div>
          </div>
        </div>

        <div className="z-10 flex items-center justify-between text-xs text-slate-400">
          <span>Zamfara College of Arts, Science and Technology</span>
          <PWAInstallButton compact />
        </div>

        <img
          src={`${import.meta.env.BASE_URL}zacast-logo.png`}
          alt=""
          aria-hidden="true"
          className="absolute -right-24 -bottom-24 w-96 h-96 object-contain opacity-[0.05] pointer-events-none select-none"
        />
      </div>

      {/* Right Auth Form Column */}
      <div className="flex-1 flex flex-col justify-between p-4 sm:p-8 lg:p-12 overflow-y-auto">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-3 lg:hidden">
            <img src={`${import.meta.env.BASE_URL}zacast-logo.png`} alt="ZACAST Logo" className="w-10 h-10 object-contain" />
            <div>
              <span className="font-bold text-sm text-[#0B2348] dark:text-white block">ZACAST CS CONNECT</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">ND 2 Computer Science</span>
            </div>
          </div>
          <div className="lg:hidden">
            <PWAInstallButton compact />
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="w-full max-w-md mx-auto my-6 bg-white dark:bg-[#111B21] rounded-2xl border border-slate-200 dark:border-[#222D34] p-6 sm:p-8 shadow-sm"
        >
          {/* Header */}
          <div className="text-center mb-5">
            <div className="w-14 h-14 mx-auto mb-3 hidden lg:flex items-center justify-center">
              <img src={`${import.meta.env.BASE_URL}zacast-logo.png`} alt="ZACAST Logo" className="w-full h-full object-contain" />
            </div>
            <h2 className="text-xl font-bold text-[#0B2348] dark:text-[#E9EDEF]">
              {mode === 'login' && 'Sign in to your account'}
              {mode === 'register' && 'Create student account'}
              {mode === 'recovery' && 'Reset password with OTP'}
              {mode === 'lecturer' && 'Lecturer Portal'}
              {mode === 'lecturer_recovery' && 'Lecturer Password Reset'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-[#8696A0]">
              {mode === 'login' && 'Use your Admission Number or Full Name with your password'}
              {mode === 'register' && 'Enter your Admission Number to auto-fill, or sign up with your name'}
              {mode === 'recovery' && 'Receive a 6-digit OTP via Gmail or WhatsApp number'}
              {mode === 'lecturer' && 'Sign in with your Name and Super Admin Staff Access Code'}
              {mode === 'lecturer_recovery' && 'Reset your Lecturer Admin password with your Staff Code'}
            </p>
          </div>

          {/* Mode Tabs */}
          {(mode === 'login' || mode === 'register') && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-[#202C33] rounded-xl mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                }}
                className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white dark:bg-slate-900 text-[#0B2348] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMsg(null);
                }}
                className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white dark:bg-slate-900 text-[#0B2348] dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {infoMsg && (
            <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 p-3 text-xs text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* LOGIN FORM */}
          {mode === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Admission Number or Full Name
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="e.g. 36201 or USMAN ABUBAKAR"
                    required
                    minLength={2}
                    autoComplete="username"
                    className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    required
                    autoComplete="current-password"
                    className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMode('recovery');
                    resetRecoveryState('email');
                  }}
                  className="text-xs font-semibold text-[#087A45] hover:underline cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[46px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>

              <div className="pt-3 border-t border-slate-100 dark:border-[#222D34]">
                <button
                  type="button"
                  onClick={() => {
                    setMode('lecturer');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className="w-full min-h-[44px] rounded-xl border border-[#0B2348]/20 dark:border-[#00A884]/40 bg-slate-50 dark:bg-[#202C33] hover:bg-slate-100 dark:hover:bg-[#2A3942] text-[#0B2348] dark:text-[#00A884] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" />
                  Lecturer Portal / Staff Sign In
                </button>
              </div>
            </form>
          )}

          {/* REGISTER FORM */}
          {mode === 'register' && (
            <form onSubmit={handleRegister} noValidate className="space-y-3.5">
              {/* Admission Number First so Auto-Detect Fills Full Name & Photo Immediately */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Admission Number <span className="font-normal text-slate-400">(Optional)</span>
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={admissionNumber}
                    onChange={(e) => {
                      setAdmissionNumber(e.target.value);
                      if (fieldErrors.admissionNumber) {
                        setFieldErrors((p) => ({ ...p, admissionNumber: '' }));
                      }
                    }}
                    placeholder="e.g. 36201 (leave blank if you don't have one)"
                    className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
                {fieldErrors.admissionNumber && (
                  <p className="mt-1 text-[11px] text-red-600">{fieldErrors.admissionNumber}</p>
                )}
              </div>

              {/* Detected ND 2 Student Banner */}
              {detectedRoster && (
                <div className="rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 border border-[#087A45]/30 p-3 flex items-center gap-3">
                  <Avatar
                    src={detectedRoster.avatarUrl}
                    name={detectedRoster.fullName}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#087A45]">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Detected ND 2 Student · S/N #{detectedRoster.serialNumber}</span>
                    </div>
                    <p className="text-xs font-extrabold text-[#0B2348] dark:text-white truncate mt-0.5">
                      {detectedRoster.fullName}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 font-mono">
                      Admission No: {detectedRoster.admissionNumber}
                    </p>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (fieldErrors.fullName) {
                        setFieldErrors((p) => ({ ...p, fullName: '' }));
                      }
                    }}
                    placeholder="Auto-filled from admission no. or enter your name"
                    required
                    minLength={3}
                    maxLength={80}
                    className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
                {fieldErrors.fullName && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.fullName}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    WhatsApp / Phone *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => {
                        setPhoneNumber(e.target.value);
                        if (fieldErrors.phoneNumber) {
                          setFieldErrors((p) => ({ ...p, phoneNumber: '' }));
                        }
                      }}
                      placeholder="08012345678"
                      required
                      className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                    />
                  </div>
                  {fieldErrors.phoneNumber && (
                    <p className="mt-1 text-[11px] text-red-600">{fieldErrors.phoneNumber}</p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Level
                  </label>
                  <select
                    value={programmeLevel}
                    onChange={(e) => setProgrammeLevel(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  >
                    <option value="ND 2">ND 2</option>
                    <option value="ND 1">ND 1</option>
                    <option value="Staff / Lecturer">Staff / Lecturer</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Gmail / Recovery Email <span className="font-normal text-slate-400">(for OTP reset)</span>
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={recoveryEmail}
                    onChange={(e) => {
                      setRecoveryEmail(e.target.value);
                      if (fieldErrors.email) {
                        setFieldErrors((p) => ({ ...p, email: '' }));
                      }
                    }}
                    placeholder="yourname@gmail.com"
                    className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
                {fieldErrors.email && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.email}</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Password * <span className="font-normal text-slate-400">(min 8 chars)</span>
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={registerPassword}
                    onChange={(e) => {
                      setRegisterPassword(e.target.value);
                      if (fieldErrors.password) {
                        setFieldErrors((p) => ({ ...p, password: '' }));
                      }
                    }}
                    placeholder="Create a strong password"
                    required
                    minLength={8}
                    className="w-full min-h-[44px] pl-10 pr-11 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {fieldErrors.password && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.password}</p>}
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[46px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {loading ? 'Creating account...' : 'Create Account'}
              </button>
            </form>
          )}

          {/* RECOVERY FORM: Gmail OTP & WhatsApp OTP */}
          {mode === 'recovery' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() => resetRecoveryState('email')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    recoveryChannel === 'email'
                      ? 'bg-white dark:bg-slate-900 text-[#0B2348] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Mail className="w-3.5 h-3.5" /> Gmail / Email OTP
                </button>
                <button
                  type="button"
                  onClick={() => resetRecoveryState('whatsapp')}
                  className={`min-h-[38px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    recoveryChannel === 'whatsapp'
                      ? 'bg-white dark:bg-slate-900 text-[#0B2348] dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5" /> WhatsApp OTP
                </button>
              </div>

              {recoveryChannel === 'email' && !otpSent && (
                <form onSubmit={handleSendEmailOtp} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Registered Gmail / Email Address *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        value={recoveryEmailInput}
                        onChange={(e) => setRecoveryEmailInput(e.target.value)}
                        placeholder="yourname@gmail.com"
                        required
                        className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[46px] rounded-xl bg-[#0B2348] hover:bg-[#14376d] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
                  >
                    {loading ? 'Sending 6-digit OTP...' : 'Send 6-Digit Gmail OTP'}
                  </button>
                </form>
              )}

              {recoveryChannel === 'email' && otpSent && (
                <form onSubmit={handleVerifyEmailOtpAndReset} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      6-Digit Email OTP Code *
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="123456"
                        required
                        className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base font-mono tracking-[0.25em] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      New Password * (min 8 characters)
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      required
                      minLength={8}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[46px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                  >
                    {loading ? 'Verifying OTP...' : 'Verify OTP & Update Password'}
                  </button>
                </form>
              )}

              {recoveryChannel === 'whatsapp' && !otpSent && (
                <form onSubmit={handleSendWhatsAppOtp} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Registered WhatsApp Number *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        value={recoveryPhoneInput}
                        onChange={(e) => setRecoveryPhoneInput(e.target.value)}
                        placeholder="08012345678 or 2348012345678"
                        required
                        className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[46px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                  >
                    {loading ? 'Sending WhatsApp OTP...' : 'Send 6-Digit WhatsApp OTP'}
                  </button>

                  {waNotConfigured && (
                    <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 space-y-2 text-xs text-amber-900 dark:text-amber-200">
                      <p>
                        Automated WhatsApp OTP requires server WhatsApp API credentials. You can reset immediately with <strong>Gmail / Email OTP</strong> or message the Department Admin on WhatsApp:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <a
                          href={`https://wa.me/2349133584293?text=${encodeURIComponent(
                            `Assalamu Alaikum Admin, please assist me with password recovery for my ZACAST CS CONNECT number ${recoveryPhoneInput || ''}.`
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 rounded-lg bg-[#087A45] text-white font-semibold inline-flex items-center gap-1"
                        >
                          <MessageCircle className="w-3.5 h-3.5" /> Message Admin on WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => resetRecoveryState('email')}
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 font-semibold cursor-pointer"
                        >
                          Use Gmail OTP
                        </button>
                      </div>
                    </div>
                  )}
                </form>
              )}

              {recoveryChannel === 'whatsapp' && otpSent && (
                <form onSubmit={handleVerifyWhatsAppOtpAndReset} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      6-Digit WhatsApp OTP Code *
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="123456"
                      required
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-base font-mono tracking-[0.25em] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      New Password * (min 8 characters)
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      required
                      minLength={8}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[46px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                  >
                    {loading ? 'Updating password...' : 'Verify OTP & Reset Password'}
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-600 dark:text-[#8696A0] hover:text-[#0B2348] dark:hover:text-[#E9EDEF] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Sign In
              </button>
            </div>
          )}

          {/* LECTURER PORTAL LOGIN / ACTIVATION */}
          {mode === 'lecturer' && (
            <form onSubmit={handleLecturerLogin} className="space-y-4">
              <div className="rounded-xl bg-[#E6F4EC] dark:bg-[#005C4B]/30 border border-[#087A45]/25 dark:border-[#00A884]/30 p-3 flex items-start gap-2.5 text-xs text-[#0B2348] dark:text-[#E9EDEF]">
                <ShieldCheck className="w-4 h-4 text-[#087A45] dark:text-[#00A884] shrink-0 mt-0.5" />
                <p>
                  Lecturers automatically receive <strong>Admin</strong> permissions, full access to all groups, department documents, courses, and student editing.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D1D7DB] mb-1.5">
                  Lecturer Full Name *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={lecName}
                    onChange={(e) => setLecName(e.target.value)}
                    placeholder="e.g. Mal. Muhammad Bello"
                    required
                    minLength={2}
                    className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D1D7DB] mb-1.5">
                  Lecturer Staff Code *
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={lecCode}
                    onChange={(e) => setLecCode(e.target.value.toUpperCase())}
                    placeholder="e.g. ZAC-LEC-4829"
                    required
                    minLength={3}
                    className="w-full min-h-[44px] pl-10 pr-3 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm font-mono uppercase text-slate-900 dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D1D7DB] mb-1.5">
                  Password *{' '}
                  <span className="font-normal text-slate-400">(first time: set 8+ chars)</span>
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={lecPassword}
                    onChange={(e) => setLecPassword(e.target.value)}
                    placeholder="Enter or create your password"
                    required
                    className="w-full min-h-[44px] pl-10 pr-11 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF] focus:outline-none focus:ring-2 focus:ring-[#00A884]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setMode('lecturer_recovery');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className="text-xs font-semibold text-[#087A45] dark:text-[#00A884] hover:underline cursor-pointer"
                >
                  Forgot Lecturer Password?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[46px] rounded-xl bg-[#087A45] dark:bg-[#00A884] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {loading ? 'Verifying & Signing in...' : 'Sign In as Lecturer Admin'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-600 dark:text-[#8696A0] hover:text-[#0B2348] dark:hover:text-[#E9EDEF] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Student Sign In
              </button>
            </form>
          )}

          {/* LECTURER FORGOT PASSWORD */}
          {mode === 'lecturer_recovery' && (
            <form onSubmit={handleLecturerPasswordReset} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D1D7DB] mb-1.5">
                  Lecturer Full Name *
                </label>
                <input
                  type="text"
                  value={lecName}
                  onChange={(e) => setLecName(e.target.value)}
                  placeholder="Exact lecturer name"
                  required
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D1D7DB] mb-1.5">
                  Staff Access Code *
                </label>
                <input
                  type="text"
                  value={lecCode}
                  onChange={(e) => setLecCode(e.target.value.toUpperCase())}
                  placeholder="e.g. ZAC-LEC-4829"
                  required
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm font-mono uppercase text-slate-900 dark:text-[#E9EDEF]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-[#D1D7DB] mb-1.5">
                  New Password * (min 8 characters)
                </label>
                <input
                  type="password"
                  value={lecNewPassword}
                  onChange={(e) => setLecNewPassword(e.target.value)}
                  placeholder="Create a strong new password"
                  required
                  minLength={8}
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-sm text-slate-900 dark:text-[#E9EDEF]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[46px] rounded-xl bg-[#087A45] dark:bg-[#00A884] hover:bg-[#066337] disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
              >
                {loading ? 'Resetting password...' : 'Reset Password & Sign In'}
              </button>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setMode('lecturer');
                    setErrorMsg(null);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-[#0B2348] dark:hover:text-[#E9EDEF] inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Lecturer Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('recovery');
                    resetRecoveryState('email');
                  }}
                  className="text-xs font-semibold text-[#087A45] dark:text-[#00A884] hover:underline cursor-pointer"
                >
                  Use Gmail / WhatsApp OTP
                </button>
              </div>
            </form>
          )}
        </motion.div>

        <p className="text-center text-[11px] text-slate-500 dark:text-slate-400">
          © 2026 ZACAST CS CONNECT · Computer Science Department ND 2
        </p>
      </div>
    </div>
  );
};
