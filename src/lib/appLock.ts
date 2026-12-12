import { Capacitor, registerPlugin } from '@capacitor/core';

export interface AppLockConfig {
  enabled: boolean;
  pinHash: string;
  pinSalt: string;
  biometricEnabled: boolean;
  webauthnCredentialId?: string;
  autoLockSeconds: number; // 0 = immediate on background, 60 = 1 min, 300 = 5 min, -1 = launch/manual only
  failedAttempts: number;
  lockoutUntil: number | null;
  updatedAt: string;
}

interface NativeAppBiometricPlugin {
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
  authenticate(options: {
    title: string;
    subtitle: string;
    negativeButtonText?: string;
  }): Promise<{ success: boolean; error?: string }>;
}

const AppBiometric = registerPlugin<NativeAppBiometricPlugin>('AppBiometric');

const STORAGE_PREFIX = 'zacast_app_lock_v1:';
const PBKDF2_ITERATIONS = 100_000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 30_000;

function storageKey(userId: string): string {
  return `${STORAGE_PREFIX}${userId}`;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bufferToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8Array(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getCryptoApi(): Crypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('Secure Web Crypto API is unavailable in this environment.');
  }
  return c;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4}$/.test(pin);
}

export async function derivePinHash(pin: string, saltHex: string): Promise<string> {
  const cryptoApi = getCryptoApi();
  const encoder = new TextEncoder();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    encoder.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await cryptoApi.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function getAppLockConfig(userId: string): AppLockConfig | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppLockConfig;
    if (!parsed || typeof parsed.enabled !== 'boolean') return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveAppLockConfig(userId: string, config: AppLockConfig): void {
  localStorage.setItem(storageKey(userId), JSON.stringify(config));
}

export function clearAppLockConfig(userId: string): void {
  localStorage.removeItem(storageKey(userId));
}

export function isAppLockEnabled(userId: string | null | undefined): boolean {
  if (!userId) return false;
  const cfg = getAppLockConfig(userId);
  return Boolean(cfg?.enabled && cfg?.pinHash && cfg?.pinSalt);
}

export async function configureAppLockPin(
  userId: string,
  pin: string,
  options?: { biometricEnabled?: boolean; autoLockSeconds?: number }
): Promise<AppLockConfig> {
  if (!isValidPinFormat(pin)) {
    throw new Error('Passcode must be exactly 4 digits.');
  }
  const cryptoApi = getCryptoApi();
  const saltBytes = new Uint8Array(16);
  cryptoApi.getRandomValues(saltBytes);
  const pinSalt = bytesToHex(saltBytes);
  const pinHash = await derivePinHash(pin, pinSalt);
  const existing = getAppLockConfig(userId);

  const next: AppLockConfig = {
    enabled: true,
    pinHash,
    pinSalt,
    biometricEnabled: options?.biometricEnabled ?? existing?.biometricEnabled ?? false,
    webauthnCredentialId: existing?.webauthnCredentialId,
    autoLockSeconds: options?.autoLockSeconds ?? existing?.autoLockSeconds ?? 0,
    failedAttempts: 0,
    lockoutUntil: null,
    updatedAt: new Date().toISOString(),
  };
  saveAppLockConfig(userId, next);
  return next;
}

export function updateAppLockSettings(
  userId: string,
  patch: Partial<Pick<AppLockConfig, 'biometricEnabled' | 'autoLockSeconds' | 'webauthnCredentialId' | 'enabled'>>
): AppLockConfig | null {
  const existing = getAppLockConfig(userId);
  if (!existing) return null;
  const next: AppLockConfig = {
    ...existing,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  saveAppLockConfig(userId, next);
  return next;
}

export async function verifyAppLockPin(
  userId: string,
  pin: string
): Promise<{
  ok: boolean;
  error?: string;
  lockoutRemainingMs?: number;
  attemptsRemaining?: number;
}> {
  const cfg = getAppLockConfig(userId);
  if (!cfg || !cfg.enabled) {
    return { ok: true };
  }

  const now = Date.now();
  if (cfg.lockoutUntil && now < cfg.lockoutUntil) {
    return {
      ok: false,
      lockoutRemainingMs: cfg.lockoutUntil - now,
      error: `Too many failed attempts. Wait ${Math.ceil((cfg.lockoutUntil - now) / 1000)}s.`,
    };
  }

  if (!isValidPinFormat(pin)) {
    return { ok: false, error: 'Enter your 4-digit passcode.' };
  }

  const candidateHash = await derivePinHash(pin, cfg.pinSalt);
  if (constantTimeEqualHex(candidateHash, cfg.pinHash)) {
    saveAppLockConfig(userId, {
      ...cfg,
      failedAttempts: 0,
      lockoutUntil: null,
    });
    return { ok: true };
  }

  const nextFailures = (cfg.failedAttempts || 0) + 1;
  if (nextFailures >= MAX_FAILED_ATTEMPTS) {
    const lockoutUntil = now + LOCKOUT_DURATION_MS;
    saveAppLockConfig(userId, {
      ...cfg,
      failedAttempts: 0,
      lockoutUntil,
    });
    return {
      ok: false,
      lockoutRemainingMs: LOCKOUT_DURATION_MS,
      attemptsRemaining: 0,
      error: 'Too many wrong attempts. Try again in 30 seconds.',
    };
  }

  saveAppLockConfig(userId, {
    ...cfg,
    failedAttempts: nextFailures,
    lockoutUntil: null,
  });
  const remaining = MAX_FAILED_ATTEMPTS - nextFailures;
  return {
    ok: false,
    attemptsRemaining: remaining,
    error: `Incorrect PIN (${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} left).`,
  };
}

export async function isBiometricSupported(): Promise<{ available: boolean; label: string }> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await AppBiometric.isAvailable();
      return {
        available: Boolean(res?.available),
        label: 'Fingerprint / Biometrics',
      };
    } catch {
      return { available: false, label: 'Fingerprint' };
    }
  }

  if (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  ) {
    try {
      const ok = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      return {
        available: ok,
        label: 'Fingerprint / Device Biometrics',
      };
    } catch {
      return { available: false, label: 'Fingerprint' };
    }
  }

  return { available: false, label: 'Fingerprint' };
}

export async function enrollBiometricUnlock(
  userId: string,
  fullName: string,
  admissionNumber: string
): Promise<{ ok: boolean; error?: string }> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await AppBiometric.authenticate({
        title: 'Enable Fingerprint Lock',
        subtitle: 'Verify your fingerprint to unlock ZACAST CS CONNECT',
        negativeButtonText: 'Cancel',
      });
      if (!res?.success) {
        return { ok: false, error: res?.error || 'Fingerprint verification was cancelled.' };
      }
      updateAppLockSettings(userId, { biometricEnabled: true });
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify fingerprint on device.',
      };
    }
  }

  try {
    const challenge = new Uint8Array(32);
    getCryptoApi().getRandomValues(challenge);
    const userIdBytes = new TextEncoder().encode(userId);

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'ZACAST CS CONNECT',
          id: window.location.hostname,
        },
        user: {
          id: userIdBytes,
          name: admissionNumber || userId,
          displayName: fullName || 'ZACAST Student',
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!credential) {
      return { ok: false, error: 'Biometric setup was cancelled.' };
    }

    const credentialId = bufferToBase64Url(credential.rawId);
    updateAppLockSettings(userId, {
      biometricEnabled: true,
      webauthnCredentialId: credentialId,
    });
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Biometric passkey setup failed. Your 4-digit PIN remains active.',
    };
  }
}

export async function verifyBiometricUnlock(userId: string): Promise<{ ok: boolean; error?: string }> {
  const cfg = getAppLockConfig(userId);
  if (!cfg?.enabled || !cfg?.biometricEnabled) {
    return { ok: false, error: 'Biometric unlock is not enabled.' };
  }

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await AppBiometric.authenticate({
        title: 'ZACAST CS CONNECT',
        subtitle: 'Verify fingerprint to unlock app',
        negativeButtonText: 'Use PIN',
      });
      return res?.success ? { ok: true } : { ok: false, error: res?.error };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Fingerprint check failed.',
      };
    }
  }

  if (!cfg.webauthnCredentialId) {
    return { ok: false, error: 'No browser biometric credential enrolled. Use your PIN.' };
  }

  try {
    const challenge = new Uint8Array(32);
    getCryptoApi().getRandomValues(challenge);
    const credIdBytes = base64UrlToUint8Array(cfg.webauthnCredentialId);

    const assertion = await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname,
        allowCredentials: [
          {
            id: credIdBytes.buffer as ArrayBuffer,
            type: 'public-key',
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    });

    if (!assertion) {
      return { ok: false, error: 'Biometric verification cancelled.' };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Biometric unlock failed. Enter your PIN.',
    };
  }
}
