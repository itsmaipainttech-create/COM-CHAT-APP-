const USERNAME_STORAGE_PREFIX = 'zacast_username_v1:';

export function sanitizeUsername(raw: string): string {
  return raw
    .trim()
    .replace(/^[~@]+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]/g, '')
    .slice(0, 24);
}

export function loadLocalUsername(userId?: string): string | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const val = window.localStorage.getItem(`${USERNAME_STORAGE_PREFIX}${userId}`);
    return val ? sanitizeUsername(val) : null;
  } catch {
    return null;
  }
}

export function saveLocalUsername(userId: string | undefined, username: string): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const clean = sanitizeUsername(username);
    if (clean) {
      window.localStorage.setItem(`${USERNAME_STORAGE_PREFIX}${userId}`, clean);
    } else {
      window.localStorage.removeItem(`${USERNAME_STORAGE_PREFIX}${userId}`);
    }
  } catch {
    // Ignore storage error
  }
}

export function resolveDisplayUsername(profile: { id: string; username?: string | null } | null | undefined): string | null {
  if (!profile) return null;
  const fromProfile = profile.username ? sanitizeUsername(profile.username) : '';
  if (fromProfile) return fromProfile;
  return loadLocalUsername(profile.id);
}
