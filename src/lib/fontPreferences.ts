export type ZACASTFontName =
  | 'Inter'
  | 'Plus Jakarta Sans'
  | 'DM Sans'
  | 'Manrope'
  | 'Nunito'
  | 'Poppins'
  | 'Montserrat'
  | 'Outfit'
  | 'Quicksand'
  | 'Urbanist';

export interface FontOption {
  name: ZACASTFontName;
  stack: string;
  tagline: string;
}

export const ZACAST_FONT_OPTIONS: FontOption[] = [
  { name: 'Inter', stack: "'Inter', ui-sans-serif, system-ui, sans-serif", tagline: 'Crisp & clean classic' },
  { name: 'Plus Jakarta Sans', stack: "'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif", tagline: 'Modern rounded geometric' },
  { name: 'DM Sans', stack: "'DM Sans', ui-sans-serif, system-ui, sans-serif", tagline: 'Balanced & editorial' },
  { name: 'Manrope', stack: "'Manrope', ui-sans-serif, system-ui, sans-serif", tagline: 'Sharp modern legibility' },
  { name: 'Nunito', stack: "'Nunito', ui-sans-serif, system-ui, sans-serif", tagline: 'Warm friendly curves' },
  { name: 'Poppins', stack: "'Poppins', ui-sans-serif, system-ui, sans-serif", tagline: 'Bold & vibrant' },
  { name: 'Montserrat', stack: "'Montserrat', ui-sans-serif, system-ui, sans-serif", tagline: 'Structured academic feel' },
  { name: 'Outfit', stack: "'Outfit', ui-sans-serif, system-ui, sans-serif", tagline: 'Contemporary sleek' },
  { name: 'Quicksand', stack: "'Quicksand', ui-sans-serif, system-ui, sans-serif", tagline: 'Light & soft touch' },
  { name: 'Urbanist', stack: "'Urbanist', ui-sans-serif, system-ui, sans-serif", tagline: 'Clean low-contrast sans' },
];

export const DEFAULT_APP_FONT: ZACASTFontName = 'Plus Jakarta Sans';
export const DEFAULT_CHAT_FONT: ZACASTFontName = 'Inter';

const APP_FONT_STORAGE_KEY = 'zacast_pref_app_font';
const CHAT_FONT_STORAGE_KEY = 'zacast_pref_chat_font';

export function isValidZacastFont(name: string | null | undefined): name is ZACASTFontName {
  return ZACAST_FONT_OPTIONS.some((opt) => opt.name === name);
}

export function getFontStack(name: ZACASTFontName): string {
  return ZACAST_FONT_OPTIONS.find((opt) => opt.name === name)?.stack || ZACAST_FONT_OPTIONS[0].stack;
}

export function loadFontPreferences(userId?: string): {
  appFont: ZACASTFontName;
  chatFont: ZACASTFontName;
} {
  if (typeof window === 'undefined') {
    return { appFont: DEFAULT_APP_FONT, chatFont: DEFAULT_CHAT_FONT };
  }
  const suffix = userId ? `:${userId}` : '';
  const storedApp =
    window.localStorage.getItem(`${APP_FONT_STORAGE_KEY}${suffix}`) ||
    window.localStorage.getItem(APP_FONT_STORAGE_KEY);
  const storedChat =
    window.localStorage.getItem(`${CHAT_FONT_STORAGE_KEY}${suffix}`) ||
    window.localStorage.getItem(CHAT_FONT_STORAGE_KEY);

  return {
    appFont: isValidZacastFont(storedApp) ? storedApp : DEFAULT_APP_FONT,
    chatFont: isValidZacastFont(storedChat) ? storedChat : DEFAULT_CHAT_FONT,
  };
}

export function saveAndApplyFontPreferences(
  prefs: { appFont: ZACASTFontName; chatFont: ZACASTFontName },
  userId?: string
): void {
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(APP_FONT_STORAGE_KEY, prefs.appFont);
    window.localStorage.setItem(CHAT_FONT_STORAGE_KEY, prefs.chatFont);
    if (userId) {
      window.localStorage.setItem(`${APP_FONT_STORAGE_KEY}:${userId}`, prefs.appFont);
      window.localStorage.setItem(`${CHAT_FONT_STORAGE_KEY}:${userId}`, prefs.chatFont);
    }
  }
  if (typeof document !== 'undefined') {
    const appStack = getFontStack(prefs.appFont);
    const chatStack = getFontStack(prefs.chatFont);
    const root = document.documentElement;
    root.style.setProperty('--zacast-font-app', appStack);
    root.style.setProperty('--zacast-font-display', appStack);
    root.style.setProperty('--font-sans', appStack);
    root.style.setProperty('--zacast-font-chat', chatStack);
    root.style.fontFamily = appStack;
    if (document.body) {
      document.body.style.fontFamily = appStack;
    }
  }
}

export function initFontPreferences(userId?: string): {
  appFont: ZACASTFontName;
  chatFont: ZACASTFontName;
} {
  const prefs = loadFontPreferences(userId);
  saveAndApplyFontPreferences(prefs, userId);
  return prefs;
}
