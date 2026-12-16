/**
 * Shared input validation and error extraction helpers across ZACAST CS CONNECT
 */

export function isNetworkConnectivityError(err: unknown): boolean {
  const raw =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? `${err.name} ${err.message}`
        : typeof err === 'object' && err !== null
          ? `${String((err as { name?: unknown }).name || '')} ${String((err as { message?: unknown }).message || '')}`
          : '';
  const lower = raw.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('load failed') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('aborterror') ||
    lower.includes('signal is aborted') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('err_internet_disconnected') ||
    lower.includes('err_connection') ||
    lower.includes('fetch error')
  );
}

export function extractSupabaseErrorMessage(err: unknown, fallback = 'Operation failed.'): string {
  let msg = '';
  if (typeof err === 'string' && err.trim().length > 0) {
    msg = err.trim();
  } else if (err instanceof Error && err.message) {
    msg = err.message.trim();
  } else if (err && typeof err === 'object') {
    const obj = err as { message?: unknown; error_description?: unknown; details?: unknown; hint?: unknown };
    if (typeof obj.message === 'string' && obj.message.trim().length > 0) {
      msg =
        obj.details && typeof obj.details === 'string' && obj.details.trim().length > 0
          ? `${obj.message} (${obj.details})`
          : obj.message.trim();
    } else if (typeof obj.error_description === 'string' && obj.error_description.trim().length > 0) {
      msg = obj.error_description.trim();
    }
  }

  const lower = msg.toLowerCase();
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  if (
    isOffline &&
    (!msg || isNetworkConnectivityError(err))
  ) {
    return 'You appear to be offline. Turn on mobile data or Wi-Fi and try again.';
  }

  if (
    lower.includes('aborterror') ||
    lower.includes('signal is aborted') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return 'Connection timed out because your network is very slow. Check your signal and try again.';
  }

  if (
    lower.includes('failed to fetch') ||
    lower.includes('load failed') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('err_internet_disconnected') ||
    lower.includes('err_connection')
  ) {
    return 'Unable to reach ZACAST servers (weak or interrupted internet connection). Please check your network and try again.';
  }

  if (lower.includes('database error saving new user')) {
    return 'Database signup trigger error: Run supabase/migrations/007_fix_signup_trigger_and_profiles.sql in Supabase SQL Editor, then try creating your account again.';
  }

  return msg || fallback;
}

export function validatePhoneInput(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return 'Enter a valid WhatsApp / phone number (10 to 15 digits).';
  }
  return null;
}

export function validateEmailInput(email: string, required = false): string | null {
  const trimmed = email.trim();
  if (!trimmed) {
    return required ? 'Enter a valid email address.' : null;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return 'Enter a valid Gmail or email address (e.g. name@gmail.com).';
  }
  return null;
}

export function validateFullNameInput(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 3) {
    return 'Enter your full name (at least 3 characters).';
  }
  if (trimmed.length > 80) {
    return 'Full name cannot exceed 80 characters.';
  }
  return null;
}

export function validatePasswordInput(password: string): string | null {
  if (password.length < 8) {
    return 'Password must be at least 8 characters long.';
  }
  return null;
}

export function validateGroupForm(input: { name: string; description?: string }): string | null {
  const name = input.name.trim();
  if (name.length < 3) return 'Group name must be at least 3 characters.';
  if (name.length > 60) return 'Group name must be 60 characters or less.';
  if ((input.description || '').length > 240) return 'Description must be 240 characters or less.';
  return null;
}

export function validateDocumentTitle(title: string): string | null {
  const trimmed = title.trim();
  if (trimmed.length < 2) return 'Enter a document title (at least 2 characters).';
  if (trimmed.length > 120) return 'Document title must be 120 characters or less.';
  return null;
}

export function isAllowedApkFile(file: File): boolean {
  const ext = '.' + (file.name.split('.').pop()?.toLowerCase() || '');
  return (
    (ext === '.apk' ||
      file.type === 'application/vnd.android.package-archive' ||
      file.type === 'application/octet-stream') &&
    file.size > 0 &&
    file.size <= 157_286_400 // 150 MB max
  );
}

export function validateApkReleaseForm(input: {
  versionName: string;
  file: File | null;
  isEdit?: boolean;
}): string | null {
  if (input.versionName.trim().length < 1) return 'Enter the APK version (e.g. 1.0.2).';
  if (!input.isEdit && !input.file) return 'Choose an Android .apk file to upload.';
  if (input.file && !isAllowedApkFile(input.file)) {
    return 'Select a valid .apk file (max 150 MB).';
  }
  return null;
}
