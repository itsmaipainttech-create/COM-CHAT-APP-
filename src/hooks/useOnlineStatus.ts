import { useCallback, useEffect, useState } from 'react';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '../lib/supabase';

export const OFFLINE_INDICATOR_DELAY_MS = 10 * 60 * 1000;
const OFFLINE_SINCE_STORAGE_KEY = 'zacast_offline_since_v1';

function readOfflineSinceMs(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_SINCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeOfflineSinceMs(ts: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(OFFLINE_SINCE_STORAGE_KEY, String(ts));
  } catch {
    // Ignore storage quota errors
  }
}

function clearOfflineSinceMs(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(OFFLINE_SINCE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export async function verifyInternetConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.ok && res.headers.get('content-type')?.includes('application/json')) {
      return true;
    }
  } catch {
    // Fallback to Supabase REST reachability check (e.g. when served purely static)
  }

  try {
    const sbRes = await fetch(`${SUPABASE_URL}/rest/v1/`, {
      method: 'HEAD',
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY },
      cache: 'no-store',
      signal: controller.signal,
    });
    return sbRes.ok || sbRes.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [showOfflineIndicator, setShowOfflineIndicator] = useState<boolean>(() => {
    if (typeof navigator === 'undefined' || navigator.onLine) return false;
    const since = readOfflineSinceMs();
    return since !== null && Date.now() - since >= OFFLINE_INDICATOR_DELAY_MS;
  });
  const [isChecking, setIsChecking] = useState(false);

  const recheckConnection = useCallback(async () => {
    setIsChecking(true);
    try {
      const ok = await verifyInternetConnection();
      setIsOnline(ok);
      if (ok) {
        clearOfflineSinceMs();
        setShowOfflineIndicator(false);
      }
      return ok;
    } finally {
      setIsChecking(false);
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      clearOfflineSinceMs();
      setShowOfflineIndicator(false);
      void recheckConnection();
    };
    const handleOffline = () => {
      if (readOfflineSinceMs() === null) {
        writeOfflineSinceMs(Date.now());
      }
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [recheckConnection]);

  useEffect(() => {
    if (isOnline) {
      clearOfflineSinceMs();
      setShowOfflineIndicator(false);
      return;
    }

    let since = readOfflineSinceMs();
    if (since === null) {
      since = Date.now();
      writeOfflineSinceMs(since);
    }

    const evaluateDelay = () => {
      const currentSince = readOfflineSinceMs() ?? since!;
      const elapsed = Date.now() - currentSince;
      if (elapsed >= OFFLINE_INDICATOR_DELAY_MS) {
        setShowOfflineIndicator(true);
        return 0;
      }
      setShowOfflineIndicator(false);
      return OFFLINE_INDICATOR_DELAY_MS - elapsed;
    };

    const remainingMs = evaluateDelay();
    if (remainingMs <= 0) return;

    const timer = window.setTimeout(() => {
      evaluateDelay();
    }, remainingMs);
    const interval = window.setInterval(() => {
      evaluateDelay();
    }, 15_000);

    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
    };
  }, [isOnline]);

  return { isOnline, showOfflineIndicator, isChecking, recheckConnection };
}
