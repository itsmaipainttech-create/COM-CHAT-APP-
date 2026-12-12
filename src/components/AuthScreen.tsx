import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Eye, EyeOff, Lock, Phone, User, GraduationCap, Mail, ArrowLeft, AlertCircle, CheckCircle2 } from 'lucide-react';
import {
  admissionToAuthEmail,
  normalizeAdmissionNumber,
  resolveLoginIdentity,
  supabase,
  validateRegistrationFields,
} from '../lib/supabase';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthScreenProps {
  onSignedIn: () => void;
}

type AuthMode = 'login' | 'register' | 'recovery';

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

  // Recovery field
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (identifier.trim().length < 2 || loginPassword.length < 1) {
      setErrorMsg('Enter your admission number or full name and your password.');
      return;
    }

    setLoading(true);
    try {
      const resolved = await resolveLoginIdentity(identifier);
      if (!resolved.ok || !resolved.email) {
        setErrorMsg(resolved.error || 'Could not resolve account.');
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
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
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
      // Check duplicate admission number via secure RPC
      const { data: available, error: availErr } = await supabase.rpc('is_admission_number_available', {
        p_admission_number: admissionNumber,
      });
      if (availErr) {
        setErrorMsg(
          'Database setup is required before registering. Run migrations 001 and 002 in Supabase SQL Editor.'
        );
        return;
      }
      if (available === false) {
        setFieldErrors({ admissionNumber: 'This admission number is already registered.' });
        setErrorMsg('An account with this admission number already exists. Sign in instead.');
        return;
      }

      const authEmail =
        recoveryEmail.trim().length > 0
          ? recoveryEmail.trim().toLowerCase()
          : admissionToAuthEmail(admissionNumber);

      const { data, error } = await supabase.auth.signUp({
        email: authEmail,
        password: registerPassword,
        options: {
          data: {
            full_name: fullName.trim(),
            admission_number: admissionNumber.trim().toUpperCase(),
            phone_number: phoneNumber.trim(),
            programme_level: programmeLevel,
          },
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
            ? 'Account created! Check your email to confirm your address, or sign in once verified.'
            : 'Account created! You can now sign in with your admission number or full name.'
        );
        setMode('login');
        setIdentifier(normalizeAdmissionNumber(admissionNumber).toUpperCase());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (recoveryIdentifier.trim().length < 2) {
      setErrorMsg('Enter your admission number, full name, or recovery email.');
      return;
    }

    setLoading(true);
    try {
      let emailToReset = recoveryIdentifier.trim();
      if (!emailToReset.includes('@')) {
        const resolved = await resolveLoginIdentity(emailToReset);
        if (!resolved.ok || !resolved.email) {
          setErrorMsg(resolved.error || 'No account found.');
          return;
        }
        emailToReset = resolved.email;
      }

      if (emailToReset.endsWith('@students.zacast.edu.ng')) {
        setInfoMsg(
          'This account was registered without a personal recovery email. Please contact a Department Admin or Super Admin to reset your password.'
        );
        return;
      }

      const { error } = await supabase.auth.resetPasswordForEmail(emailToReset, {
        redirectTo: window.location.origin,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setInfoMsg('Password reset instructions have been sent to your recovery email address.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Password recovery request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F4F6F8] dark:bg-[#0B111A]">
      {/* Left Desktop Brand Column */}
      <div className="hidden lg:flex lg:w-5/12 xl:w-1/2 bg-[#0B2348] text-white flex-col justify-between p-12 relative overflow-hidden">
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
            Private messaging, ND 2 course groups, official department documents, status updates, and real-time voice/video communication in one platform.
          </p>

          <div className="mt-8 grid grid-cols-2 gap-4 text-xs text-slate-200 border-t border-white/15 pt-6">
            <div>
              <p className="font-semibold text-white">Real-time Sync</p>
              <p className="mt-1 text-slate-300">Shared Android &amp; PWA workspace</p>
            </div>
            <div>
              <p className="font-semibold text-white">Department Docs</p>
              <p className="mt-1 text-slate-300">Verified lecture notes &amp; notices</p>
            </div>
          </div>
        </div>

        <div className="z-10 flex items-center justify-between text-xs text-slate-400">
          <span>Zamfara College of Arts, Science and Technology</span>
          <PWAInstallButton compact />
        </div>

        {/* Subtle watermark emblem */}
        <img
          src={`${import.meta.env.BASE_URL}zacast-logo.png`}
          alt=""
          aria-hidden="true"
          className="absolute -right-24 -bottom-24 w-96 h-96 object-contain opacity-[0.05] pointer-events-none select-none"
        />
      </div>

      {/* Right Auth Form Column */}
      <div className="flex-1 flex flex-col justify-between p-4 sm:p-8 lg:p-12">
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
          className="w-full max-w-md mx-auto my-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 sm:p-8 shadow-sm"
        >
          {/* Header */}
          <div className="text-center mb-6">
            <div className="w-16 h-16 mx-auto mb-3 hidden lg:flex items-center justify-center">
              <img src={`${import.meta.env.BASE_URL}zacast-logo.png`} alt="ZACAST Logo" className="w-full h-full object-contain" />
            </div>
            <h2 className="text-xl font-bold text-[#0B2348] dark:text-white">
              {mode === 'login' && 'Sign in to your account'}
              {mode === 'register' && 'Create student account'}
              {mode === 'recovery' && 'Account recovery'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {mode === 'login' && 'Use your Admission Number or Full Name with your password'}
              {mode === 'register' && 'Register with your official ZACAST ND 2 details'}
              {mode === 'recovery' && 'Recover access using your registered recovery email'}
            </p>
          </div>

          {/* Mode Tabs */}
          {mode !== 'recovery' && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl mb-6">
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
                    placeholder="e.g. ND2/CS/24/001 or Usman Abubakar"
                    required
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
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }}
                  className="text-xs font-medium text-[#087A45] hover:underline cursor-pointer"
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
            </form>
          )}

          {/* REGISTER FORM */}
          {mode === 'register' && (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Full Name *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. Aisha Bala"
                    required
                    className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
                {fieldErrors.fullName && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.fullName}</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Unique Admission Number *
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={admissionNumber}
                    onChange={(e) => setAdmissionNumber(e.target.value)}
                    placeholder="e.g. ND2/CS/24/015"
                    required
                    className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
                {fieldErrors.admissionNumber && (
                  <p className="mt-1 text-[11px] text-red-600">{fieldErrors.admissionNumber}</p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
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
                  Recovery Email (optional, recommended for reset)
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    placeholder="student@example.com"
                    className="w-full min-h-[44px] pl-10 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  />
                </div>
                {fieldErrors.email && <p className="mt-1 text-[11px] text-red-600">{fieldErrors.email}</p>}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Password * (min 8 characters)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={registerPassword}
                    onChange={(e) => setRegisterPassword(e.target.value)}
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

          {/* RECOVERY FORM */}
          {mode === 'recovery' && (
            <form onSubmit={handleRecovery} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Admission Number, Full Name, or Email
                </label>
                <input
                  type="text"
                  value={recoveryIdentifier}
                  onChange={(e) => setRecoveryIdentifier(e.target.value)}
                  placeholder="Enter your admission number or email"
                  required
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full min-h-[46px] rounded-xl bg-[#0B2348] hover:bg-[#14376d] disabled:opacity-60 text-white font-semibold text-sm transition-colors cursor-pointer"
              >
                {loading ? 'Sending reset...' : 'Send Recovery Instructions'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#0B2348] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Back to Sign In
              </button>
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
