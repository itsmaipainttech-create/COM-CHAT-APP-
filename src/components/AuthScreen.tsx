import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Layers,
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
  DEFAULT_CS_DEPARTMENT,
  fetchDepartments,
  getDefaultZacastLogoUrl,
  getDepartmentSelection,
  nameToFallbackAuthEmail,
  normalizeAdmissionNumber,
  normalizeStrictProgrammeLevel,
  resetLecturerPasswordByCode,
  resolveBrandLogoUrl,
  resolveLoginIdentity,
  saveDepartmentSelection,
  supabase,
  validateRegistrationFields,
  verifyLecturerPortalLogin,
} from '../lib/supabase';
import {
  extractSupabaseErrorMessage,
  isNetworkConnectivityError,
  validateEmailInput,
  validatePasswordInput,
  validatePhoneInput,
} from '../lib/validation';
import { findRosterStudentByAdmission } from '../data/nd2StudentsRoster';
import type { DepartmentRecord } from '../types/database';
import { Avatar } from './Avatar';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthScreenProps {
  onSignedIn: () => void;
}

type AuthMode = 'login' | 'register' | 'recovery' | 'lecturer' | 'lecturer_recovery';
type RecoveryChannel = 'email' | 'whatsapp';
type SetupStep = 'department' | 'level' | 'auth';

interface DetectedRosterInfo {
  serialNumber: number;
  fullName: string;
  admissionNumber: string;
  avatarUrl: string | null;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onSignedIn }) => {
  const [departments, setDepartments] = useState<DepartmentRecord[]>([DEFAULT_CS_DEPARTMENT]);
  const [loadingDepts, setLoadingDepts] = useState(true);
  const [setupStep, setSetupStep] = useState<SetupStep>(() => (getDepartmentSelection() ? 'auth' : 'department'));
  const [selectedDept, setSelectedDept] = useState<DepartmentRecord>(() => {
    const saved = getDepartmentSelection();
    if (saved) {
      return {
        id: saved.departmentId,
        name: saved.departmentName,
        code: saved.departmentCode,
        logo_url: saved.departmentLogoUrl,
        is_active: true,
      };
    }
    return DEFAULT_CS_DEPARTMENT;
  });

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
  const [programmeLevel, setProgrammeLevel] = useState<string>(() => getDepartmentSelection()?.programmeLevel || 'ND 2');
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

  // Auto-open Lecturer Portal when opened via Super Admin share link (?portal=lecturer&name=...&code=...&dept=...&level=...)
  useEffect(() => {
    let active = true;
    let urlDeptParam: string | null = null;
    let urlLevelParam: 'ND 1' | 'ND 2' | null = null;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('portal') === 'lecturer') {
        setSetupStep('auth');
        setMode('lecturer');
        const qName = params.get('name');
        const qCode = params.get('code');
        urlDeptParam = params.get('dept');
        const qLevel = params.get('level');
        if (qName) setLecName(qName);
        if (qCode) setLecCode(qCode.toUpperCase());
        if (qLevel === 'ND 1' || qLevel === 'ND 2') {
          urlLevelParam = qLevel;
          setProgrammeLevel(qLevel);
        }
      }
    } catch {
      // Ignore URL parse errors
    }

    void fetchDepartments().then((list) => {
      if (!active) return;
      setDepartments(list);
      setLoadingDepts(false);
      let resolvedDept: DepartmentRecord | undefined;
      if (urlDeptParam) {
        resolvedDept = list.find(
          (d) =>
            d.id === urlDeptParam ||
            d.code.toLowerCase() === urlDeptParam!.toLowerCase() ||
            d.name.toLowerCase() === urlDeptParam!.toLowerCase()
        );
      }
      const saved = getDepartmentSelection();
      if (!resolvedDept && saved) {
        resolvedDept = list.find((d) => d.id === saved.departmentId || d.name === saved.departmentName);
      }
      if (!resolvedDept && list.length > 0) {
        resolvedDept = list[0];
      }
      if (resolvedDept) {
        setSelectedDept(resolvedDept);
        if (urlDeptParam || urlLevelParam) {
          const finalLvl = urlLevelParam || (saved?.programmeLevel === 'ND 1' ? 'ND 1' : 'ND 2');
          setProgrammeLevel(finalLvl);
          saveDepartmentSelection({
            departmentId: resolvedDept.id,
            departmentName: resolvedDept.name,
            departmentCode: resolvedDept.code,
            departmentLogoUrl: resolvedDept.logo_url,
            programmeLevel: finalLvl,
          });
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Live admission number auto-detection (ONLY for Computer Science ND 2)
  useEffect(() => {
    const trimmed = admissionNumber.trim();
    const isCsNd2 = programmeLevel === 'ND 2' && selectedDept.name === 'Computer Science';
    if (!trimmed || !isCsNd2) {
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
  }, [admissionNumber, programmeLevel, selectedDept.name]);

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

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setErrorMsg('You appear to be offline. Turn on mobile data or Wi-Fi and try again.');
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
            : extractSupabaseErrorMessage(error, 'Sign-in failed. Please try again.')
        );
        return;
      }

      if (data.session) {
        const uid = data.session.user.id;
        const [{ data: userProf }, { data: userRoles }] = await Promise.all([
          supabase.from('profiles').select('department, department_id, programme_level, is_lecturer').eq('id', uid).maybeSingle(),
          supabase.from('user_roles').select('role').eq('user_id', uid),
        ]);
        const isSuper = (userRoles || []).some((r) => r.role === 'super_admin');
        const profLevel = normalizeStrictProgrammeLevel(userProf?.programme_level);
        const profDept = userProf?.department || 'Computer Science';

        if (!isSuper && userProf) {
          const deptMatches =
            selectedDept.id !== 'default-cs' && userProf.department_id
              ? userProf.department_id === selectedDept.id
              : profDept.toLowerCase() === selectedDept.name.toLowerCase();
          const levelMatches = profLevel.toLowerCase() === programmeLevel.toLowerCase();

          if (!deptMatches || !levelMatches) {
            await supabase.auth.signOut();
            setErrorMsg(
              `Access restricted: This account belongs to ${profDept} (${profLevel}). Tap "Change Dept / ND" above and choose ${profDept} → ${profLevel}.`
            );
            return;
          }
        }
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

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setErrorMsg('You appear to be offline. Turn on mobile data or Wi-Fi and try again.');
      return;
    }

    setLoading(true);
    try {
      const cleanAdm = admissionNumber.trim();
      if (cleanAdm.length > 0) {
        const { data: available, error: availErr } = await supabase.rpc('is_admission_number_available', {
          p_admission_number: cleanAdm,
        });
        if (availErr) {
          setErrorMsg(
            isNetworkConnectivityError(availErr)
              ? extractSupabaseErrorMessage(availErr)
              : 'Database setup is required before registering. Run migrations in Supabase SQL Editor.'
          );
          return;
        }
        if (available === false) {
          setFieldErrors({ admissionNumber: 'This admission number is already registered.' });
          setErrorMsg('An account with this admission number already exists. Sign in instead.');
          return;
        }
      }

      const cleanRecoveryEmail = recoveryEmail.trim().toLowerCase();
      const authEmail =
        cleanRecoveryEmail.length > 0
          ? cleanRecoveryEmail
          : cleanAdm.length > 0
            ? admissionToAuthEmail(cleanAdm)
            : nameToFallbackAuthEmail(fullName);

      const userMeta: Record<string, string | number> = {
        full_name: fullName.trim(),
        phone_number: phoneNumber.trim(),
        programme_level: programmeLevel,
        department: selectedDept.name,
      };
      if (cleanRecoveryEmail.length > 0) {
        userMeta.contact_email = cleanRecoveryEmail;
      }
      if (selectedDept.id && selectedDept.id !== 'default-cs') {
        userMeta.department_id = selectedDept.id;
      }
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
          // Recover seamlessly if a previous slow request created the user right before dropping
          const { data: signInRecoveryData, error: signInRecoveryErr } = await supabase.auth.signInWithPassword({
            email: authEmail,
            password: registerPassword,
          });
          if (!signInRecoveryErr && signInRecoveryData.session) {
            onSignedIn();
            return;
          }
          setErrorMsg('That email or admission number is already registered. Try signing in.');
        } else {
          setErrorMsg(extractSupabaseErrorMessage(error, 'Registration failed. Please try again.'));
        }
        return;
      }

      if (data.session) {
        onSignedIn();
        return;
      }

      // If auto-confirm is enabled on Supabase, signInWithPassword completes immediately
      const { data: postSignInData, error: postSignInErr } = await supabase.auth.signInWithPassword({
        email: authEmail,
        password: registerPassword,
      });
      if (!postSignInErr && postSignInData.session) {
        onSignedIn();
        return;
      }

      setInfoMsg(
        cleanRecoveryEmail
          ? 'Account created! Check your Gmail/email to confirm your address, or sign in once verified.'
          : 'Account created! You can now sign in with your full name or admission number.'
      );
      setMode('login');
      setIdentifier(cleanAdm.length > 0 ? normalizeAdmissionNumber(cleanAdm).toUpperCase() : fullName.trim());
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
        setErrorMsg(extractSupabaseErrorMessage(error, 'Could not send Gmail/Email OTP.'));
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
        setErrorMsg(extractSupabaseErrorMessage(error, 'Invalid or expired OTP code.'));
        return;
      }

      const { error: updateErr } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (updateErr) {
        setErrorMsg(extractSupabaseErrorMessage(updateErr, 'Could not update password.'));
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
      const deptIdForRpc = selectedDept.id !== 'default-cs' ? selectedDept.id : null;
      const levelForRpc = programmeLevel === 'ND 1' || programmeLevel === 'ND 2' ? programmeLevel : null;
      const verified = await verifyLecturerPortalLogin(trimmedName, trimmedCode, deptIdForRpc, levelForRpc);
      if (!verified.ok) {
        setErrorMsg(verified.error || 'Invalid Lecturer Name or Staff Code.');
        return;
      }

      const resolvedName = verified.lecturer_name || trimmedName;
      const resolvedCode = verified.staff_code || trimmedCode;
      const resolvedDeptId = verified.department_id || deptIdForRpc;
      const resolvedDeptName = verified.department_name || selectedDept.name;
      const resolvedLevel = normalizeStrictProgrammeLevel(verified.programme_level || levelForRpc);
      const matchedDept = departments.find(
        (d) =>
          (resolvedDeptId && d.id === resolvedDeptId) ||
          d.name.toLowerCase() === resolvedDeptName.toLowerCase()
      );

      if (verified.claimed && verified.auth_email) {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: verified.auth_email,
          password: lecPassword,
        });
        if (error) {
          setErrorMsg(
            error.message.includes('Invalid login credentials')
              ? 'Incorrect password. Tap "Forgot Lecturer Password?" below to reset using your Staff Code.'
              : extractSupabaseErrorMessage(error, 'Lecturer sign-in failed.')
          );
          return;
        }
        if (data.session) {
          await claimLecturerPortalInvite(resolvedName, resolvedCode, resolvedDeptId, resolvedLevel);
          saveDepartmentSelection({
            departmentId: matchedDept?.id || resolvedDeptId || selectedDept.id,
            departmentName: matchedDept?.name || resolvedDeptName,
            departmentCode: matchedDept?.code || selectedDept.code,
            departmentLogoUrl: matchedDept?.logo_url ?? selectedDept.logo_url,
            programmeLevel: resolvedLevel,
          });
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

      const lecMeta: Record<string, string | boolean> = {
        full_name: resolvedName,
        is_lecturer: true,
        contact_email: verified.email || '',
        department: resolvedDeptName,
        programme_level: resolvedLevel,
      };
      if (resolvedDeptId) {
        lecMeta.department_id = resolvedDeptId;
      }

      const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
        email: lecAuthEmail,
        password: lecPassword,
        options: {
          data: lecMeta,
        },
      });

      if (signUpErr) {
        setErrorMsg(extractSupabaseErrorMessage(signUpErr, 'Lecturer activation failed.'));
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

      const claimRes = await claimLecturerPortalInvite(resolvedName, resolvedCode, resolvedDeptId, resolvedLevel);
      if (!claimRes.ok) {
        setErrorMsg(claimRes.error || 'Could not activate Lecturer Admin permissions.');
        return;
      }

      saveDepartmentSelection({
        departmentId: matchedDept?.id || resolvedDeptId || selectedDept.id,
        departmentName: matchedDept?.name || resolvedDeptName,
        departmentCode: matchedDept?.code || selectedDept.code,
        departmentLogoUrl: matchedDept?.logo_url ?? selectedDept.logo_url,
        programmeLevel: resolvedLevel,
      });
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

  const hasSelectedDeptScope = setupStep !== 'department';
  const activeLogoSrc = hasSelectedDeptScope
    ? resolveBrandLogoUrl(selectedDept.logo_url)
    : getDefaultZacastLogoUrl();
  const activeAppTitle =
    !hasSelectedDeptScope || selectedDept.name === 'Computer Science'
      ? 'ZACAST STUDENT CONNECT'
      : `${selectedDept.name.toUpperCase()} CONNECT`;

  const handleSelectDepartment = (dept: DepartmentRecord) => {
    setSelectedDept(dept);
    setSetupStep('level');
  };

  const handleSelectLevel = (lvl: 'ND 1' | 'ND 2') => {
    setProgrammeLevel(lvl);
    saveDepartmentSelection({
      departmentId: selectedDept.id,
      departmentName: selectedDept.name,
      departmentCode: selectedDept.code,
      departmentLogoUrl: selectedDept.logo_url,
      programmeLevel: lvl,
    });
    setSetupStep('auth');
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F4F8F5] dark:bg-[#0B141A]">
      {/* Left Desktop Brand Column */}
      <div className="hidden lg:flex lg:w-5/12 xl:w-1/2 bg-gradient-to-br from-[#006B31] via-[#00843D] to-[#087A45] dark:bg-[#111B21] text-white flex-col justify-between p-12 relative overflow-hidden">
        <div className="flex items-center gap-4 z-10">
          <div className="w-14 h-14 rounded-2xl bg-white p-1.5 flex items-center justify-center shrink-0 shadow-md">
            <img src={activeLogoSrc} alt={activeAppTitle} className="w-full h-full object-contain" />
          </div>
          <div>
            <h1 className="font-display text-xl font-extrabold tracking-tight">{activeAppTitle}</h1>
            <p className="text-xs text-emerald-100">
              {selectedDept.name} Department · {programmeLevel}
            </p>
          </div>
        </div>

        <div className="z-10 max-w-md my-auto py-8">
          <h2 className="font-display text-3xl xl:text-4xl font-extrabold leading-tight text-balance">
            Stay connected across your department.
          </h2>
          <p className="mt-4 text-sm text-emerald-100 leading-relaxed">
            Private messaging, {programmeLevel} course groups, official department documents, 24h full-screen status updates, student directory, and real-time voice/video calls.
          </p>

          <div className="mt-8 grid grid-cols-2 gap-4 text-xs text-emerald-50 border-t border-white/15 pt-6">
            <div>
              <p className="font-semibold text-[#FACC15]">ND 1 &amp; ND 2 Scoped</p>
              <p className="mt-1 text-emerald-100">Separate isolated hubs per department &amp; level.</p>
            </div>
            <div>
              <p className="font-semibold text-[#FACC15]">Offline-Ready Chats</p>
              <p className="mt-1 text-emerald-100">Messages stay saved offline &amp; synced in cloud.</p>
            </div>
          </div>
        </div>

        <div className="z-10 flex items-center justify-between gap-3 text-xs text-emerald-100/90">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={`${import.meta.env.BASE_URL}nacoss-logo.jpg`}
              alt="NACOSS ZACAST CHAPTER"
              className="w-8 h-8 rounded-full object-cover border border-[#FACC15]/80 shrink-0"
            />
            <div className="min-w-0">
              <p className="font-semibold text-white truncate">Published by NACOSS ZACAST CHAPTER 2026</p>
              <p className="text-[11px] text-emerald-100/80 truncate">Software Director · ZACAST Gusau</p>
            </div>
          </div>
          <PWAInstallButton compact />
        </div>

        <img
          src={activeLogoSrc}
          alt=""
          aria-hidden="true"
          className="absolute -right-24 -bottom-24 w-96 h-96 object-contain opacity-[0.07] pointer-events-none select-none"
        />
      </div>

      {/* Right Auth / Onboarding Column */}
      <div className="flex-1 flex flex-col justify-between p-4 pt-safe sm:p-8 lg:p-12 overflow-y-auto">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-3 lg:hidden min-w-0">
            <img src={activeLogoSrc} alt="ZACAST Logo" className="w-10 h-10 object-contain shrink-0" />
            <div className="min-w-0">
              <span className="font-display font-extrabold text-sm text-[#007A33] dark:text-white block truncate">
                {activeAppTitle}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {hasSelectedDeptScope ? `${selectedDept.name} · ${programmeLevel}` : 'Zamfara College of Arts, Science & Tech'}
              </span>
            </div>
          </div>
          <div className="lg:hidden shrink-0">
            <PWAInstallButton compact />
          </div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 14, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="w-full max-w-md mx-auto my-6 bg-white dark:bg-[#111B21] rounded-2xl border border-emerald-200/80 dark:border-[#222D34] p-6 sm:p-8 shadow-sm"
        >
          {/* STEP 1: CHOOSE DEPARTMENT */}
          {setupStep === 'department' && (
            <div className="space-y-4">
              <div className="text-center">
                <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-emerald-50 dark:bg-slate-800 p-2 flex items-center justify-center">
                  <img
                    src={`${import.meta.env.BASE_URL}zacast-logo.png`}
                    alt="ZACAST"
                    className="w-full h-full object-contain"
                  />
                </div>
                <h2 className="font-display text-xl font-extrabold text-[#007A33] dark:text-white">
                  Select Your Department
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Choose your department to access your departmental portal and updates.
                </p>
              </div>

              {loadingDepts ? (
                <div className="py-8 flex justify-center">
                  <div className="w-7 h-7 rounded-full border-2 border-[#00843D] border-t-transparent animate-spin" />
                </div>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {departments.map((dept) => (
                    <button
                      key={dept.id}
                      type="button"
                      onClick={() => handleSelectDepartment(dept)}
                      className="w-full flex items-center gap-3.5 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 hover:border-[#00843D] hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 transition-all text-left cursor-pointer group"
                    >
                      <div className="w-12 h-12 rounded-xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 p-1.5 flex items-center justify-center shrink-0">
                        <img
                          src={resolveBrandLogoUrl(dept.logo_url)}
                          alt={dept.name}
                          onError={(e) => {
                            if (e.currentTarget.dataset.fallbackApplied === '1') return;
                            e.currentTarget.dataset.fallbackApplied = '1';
                            e.currentTarget.src = getDefaultZacastLogoUrl();
                          }}
                          className="w-full h-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-sm text-slate-900 dark:text-white truncate">
                          {dept.name}
                        </p>
                        <p className="text-[11px] text-[#087A45] font-semibold">
                          Department Code: {dept.code}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-[#00843D] shrink-0" />
                    </button>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-center gap-2 text-[11px] text-slate-500">
                <Building2 className="w-3.5 h-3.5 text-[#00843D]" />
                <span>Saved automatically on this device until you sign out</span>
              </div>
            </div>
          )}

          {/* STEP 2: CHOOSE ND 1 OR ND 2 */}
          {setupStep === 'level' && (
            <div className="space-y-4">
              <div className="text-center">
                <div className="w-16 h-16 mx-auto mb-3 rounded-2xl bg-emerald-50 dark:bg-slate-800 p-2 flex items-center justify-center">
                  <img src={activeLogoSrc} alt={selectedDept.name} className="w-full h-full object-contain" />
                </div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#00843D]">
                  {selectedDept.name} Department
                </p>
                <h2 className="font-display text-xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                  Choose Your Level (ND)
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Each level has its own groups, announcements, documents, and notifications.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3">
                <button
                  type="button"
                  onClick={() => handleSelectLevel('ND 1')}
                  className="flex items-center justify-between p-4 rounded-2xl border-2 border-emerald-200 dark:border-emerald-900/50 hover:border-[#00843D] hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 transition-all text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-11 h-11 rounded-xl bg-[#00843D] text-white font-display font-black text-sm flex items-center justify-center shrink-0">
                      ND 1
                    </span>
                    <div>
                      <p className="font-bold text-sm text-slate-900 dark:text-white">ND 1 Students &amp; Lecturers</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Sign up with Full Name (Admission No. optional)
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#00843D]" />
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectLevel('ND 2')}
                  className="flex items-center justify-between p-4 rounded-2xl border-2 border-emerald-200 dark:border-emerald-900/50 hover:border-[#00843D] hover:bg-emerald-50/70 dark:hover:bg-emerald-950/30 transition-all text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-11 h-11 rounded-xl bg-[#EAB308] text-[#052E16] font-display font-black text-sm flex items-center justify-center shrink-0">
                      ND 2
                    </span>
                    <div>
                      <p className="font-bold text-sm text-slate-900 dark:text-white">ND 2 Students &amp; Lecturers</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {selectedDept.name === 'Computer Science'
                          ? 'Includes 215 official ND 2 roster lookup'
                          : 'ND 2 departmental hub & announcements'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#00843D]" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setSetupStep('department')}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#00843D] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Change Department
              </button>
            </div>
          )}

          {/* STEP 3: AUTH FORMS */}
          {setupStep === 'auth' && (
            <>
              {/* Active Department & ND Selection Pill */}
              <div className="mb-4 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/50">
                <div className="flex items-center gap-2 min-w-0">
                  <Layers className="w-4 h-4 text-[#00843D] shrink-0" />
                  <span className="text-xs font-bold text-[#007A33] dark:text-emerald-300 truncate">
                    {selectedDept.name} · {programmeLevel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSetupStep('department')}
                  className="text-[11px] font-bold text-[#00843D] dark:text-emerald-400 hover:underline shrink-0 cursor-pointer"
                >
                  Change
                </button>
              </div>

              {/* Header */}
              <div className="text-center mb-5">
                <div className="w-14 h-14 mx-auto mb-3 hidden lg:flex items-center justify-center">
                  <img src={activeLogoSrc} alt="Department Logo" className="w-full h-full object-contain" />
                </div>
                <h2 className="font-display text-xl font-extrabold text-[#007A33] dark:text-[#E9EDEF]">
                  {mode === 'login' && 'Sign in to your account'}
                  {mode === 'register' && `Create ${programmeLevel} account`}
                  {mode === 'recovery' && 'Reset password with OTP'}
                  {mode === 'lecturer' && 'Lecturer Portal'}
                  {mode === 'lecturer_recovery' && 'Lecturer Password Reset'}
                </h2>
                <p className="mt-1 text-xs text-slate-500 dark:text-[#8696A0]">
                  {mode === 'login' && 'Use your Admission Number or Full Name with your password'}
                  {mode === 'register' &&
                    (programmeLevel === 'ND 1'
                      ? 'Register with your Full Name (Admission No. is optional and can be added later)'
                      : 'Enter your Admission Number to auto-fill, or sign up with your name')}
                  {mode === 'recovery' && 'Receive a 6-digit OTP via Gmail or WhatsApp number'}
                  {mode === 'lecturer' && `Sign in for ${selectedDept.name} (${programmeLevel}) using your Staff Code`}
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
                        ? 'bg-white dark:bg-slate-900 text-[#00843D] dark:text-white shadow-sm'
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
                        ? 'bg-white dark:bg-slate-900 text-[#00843D] dark:text-white shadow-sm'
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
                  Full Name, Admission Number, or Gmail
                </label>
                <div className="relative">
                  <GraduationCap className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="e.g. AHMAD SHAMSU or 36201"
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
              {/* Admission Number First (ND 2 roster auto-fills when typed; leave blank if none) */}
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
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  No Admission Number? Leave this blank — your Full Name is enough.
                </p>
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
                    placeholder="Enter your full name (no admission no. needed)"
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
                    onChange={(e) => {
                      const nextLvl = e.target.value;
                      setProgrammeLevel(nextLvl);
                      if (nextLvl === 'ND 1' || nextLvl === 'ND 2') {
                        saveDepartmentSelection({
                          departmentId: selectedDept.id,
                          departmentName: selectedDept.name,
                          departmentCode: selectedDept.code,
                          departmentLogoUrl: selectedDept.logo_url,
                          programmeLevel: nextLvl,
                        });
                      }
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                  >
                    <option value="ND 2">ND 2</option>
                    <option value="ND 1">ND 1</option>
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
                  Lecturers receive scoped <strong>Admin</strong> permissions exclusively for their assigned Department and ND level ({selectedDept.name} · {programmeLevel}).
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
            </>
          )}
        </motion.div>

        <div className="pt-2 pb-1 flex flex-col items-center justify-center gap-1.5 text-center">
          <div className="inline-flex items-center gap-2">
            <img
              src={`${import.meta.env.BASE_URL}nacoss-logo.jpg`}
              alt="NACOSS Logo"
              className="w-6 h-6 rounded-full object-cover border border-[#EAB308]"
            />
            <span className="text-[11px] font-bold text-[#007A33] dark:text-emerald-400">
              Published by NACOSS ZACAST CHAPTER 2026 · Software Director
            </span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Copyright © 2026 NACOSS ZACAST CHAPTER · {selectedDept.name} ({programmeLevel})
          </p>
        </div>
      </div>
    </div>
  );
};
