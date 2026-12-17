export interface CatalogSticker {
  id: string;
  label: string;
  emoji: string;
  subtitle?: string;
  bgFrom: string;
  bgTo: string;
  accent: string;
  category: 'campus' | 'vibe' | 'greetings' | 'study';
}

export interface CustomStickerItem {
  id: string;
  label: string;
  dataUrl: string;
  createdAt: string;
}

export interface CatalogGif {
  id: string;
  label: string;
  emoji: string;
  caption: string;
  bgFrom: string;
  bgTo: string;
  accent: string;
  anim: 'bounce' | 'pulse' | 'wiggle' | 'float' | 'spin-slow' | 'pop';
}

export const BUILTIN_STICKERS: CatalogSticker[] = [
  { id: 'stk_salam', label: 'Salam!', emoji: '🤲🏾', subtitle: 'ASSALAMU ALAIKUM', bgFrom: '#065F46', bgTo: '#047857', accent: '#FACC15', category: 'greetings' },
  { id: 'stk_waalaikum', label: 'Wa Alaikum', emoji: '✨', subtitle: 'WA ALAIKUM SALAM', bgFrom: '#047857', bgTo: '#059669', accent: '#FDE68A', category: 'greetings' },
  { id: 'stk_morning', label: 'Good Morning', emoji: '🌅', subtitle: 'BARKA DA SAFIYA', bgFrom: '#D97706', bgTo: '#F59E0B', accent: '#FFFBEB', category: 'greetings' },
  { id: 'stk_night', label: 'Good Night', emoji: '🌙', subtitle: 'MU KWANA LAFIYA', bgFrom: '#1E1B4B', bgTo: '#312E81', accent: '#FDE047', category: 'greetings' },
  { id: 'stk_nagode', label: 'Na Gode!', emoji: '🙏🏾', subtitle: 'THANK YOU SO MUCH', bgFrom: '#0F766E', bgTo: '#14B8A6', accent: '#FEF08A', category: 'greetings' },
  { id: 'stk_ameen', label: 'Ameen!', emoji: '🕌', subtitle: 'AMEEN YA ALLAH', bgFrom: '#064E3B', bgTo: '#065F46', accent: '#FACC15', category: 'greetings' },
  { id: 'stk_jummah', label: 'Jummah Mubarak', emoji: '☪️', subtitle: 'BARKA DA JUMMA’A', bgFrom: '#14532D', bgTo: '#15803D', accent: '#FEF08A', category: 'greetings' },
  { id: 'stk_inshaallah', label: 'In Shaa Allah', emoji: '🌟', subtitle: 'ALLAH YASA MU DACE', bgFrom: '#1D4ED8', bgTo: '#2563EB', accent: '#FDE047', category: 'greetings' },

  { id: 'stk_zacast_proud', label: 'ZACAST Pride', emoji: '🎓', subtitle: 'ZACAST CONNECT', bgFrom: '#006B31', bgTo: '#00843D', accent: '#EAB308', category: 'campus' },
  { id: 'stk_lecture_now', label: 'Lecture Now!', emoji: '📚', subtitle: 'CLASS DON FARA', bgFrom: '#1E40AF', bgTo: '#3B82F6', accent: '#FFFFFF', category: 'study' },
  { id: 'stk_exam_a', label: 'A+ Incoming', emoji: '💯', subtitle: '4.00 CGPA GOAL', bgFrom: '#7C2D12', bgTo: '#EA580C', accent: '#FEF08A', category: 'study' },
  { id: 'stk_coding', label: 'Debugging...', emoji: '💻', subtitle: 'CODE NO BUGS', bgFrom: '#0F172A', bgTo: '#334155', accent: '#34D399', category: 'study' },
  { id: 'stk_submit', label: 'Submitted!', emoji: '✅', subtitle: 'ASSIGNMENT DONE', bgFrom: '#166534', bgTo: '#22C55E', accent: '#FFFFFF', category: 'study' },
  { id: 'stk_library', label: 'Library Mode', emoji: '📖', subtitle: 'DO NOT DISTURB', bgFrom: '#3B0764', bgTo: '#6D28D9', accent: '#FDE68A', category: 'study' },
  { id: 'stk_notes_pls', label: 'Send Notes Pls', emoji: '📝', subtitle: 'WHO HAS HANDOUT?', bgFrom: '#9D174D', bgTo: '#DB2777', accent: '#FFFFFF', category: 'study' },
  { id: 'stk_no_network', label: 'Network wahala', emoji: '📶', subtitle: 'SIGNAL LOW', bgFrom: '#475569', bgTo: '#64748B', accent: '#FCA5A5', category: 'campus' },

  { id: 'stk_haha', label: 'Hahahaha!', emoji: '😂', subtitle: 'TOO FUNNY', bgFrom: '#B45309', bgTo: '#F59E0B', accent: '#FFFFFF', category: 'vibe' },
  { id: 'stk_wow', label: 'Mind Blown', emoji: '🤯', subtitle: 'CHAI! SERIOUS?!', bgFrom: '#5B21B6', bgTo: '#7C3AED', accent: '#FDE047', category: 'vibe' },
  { id: 'stk_love', label: 'Big Love', emoji: '💚', subtitle: '100% RESPECT', bgFrom: '#047857', bgTo: '#10B981', accent: '#FFFFFF', category: 'vibe' },
  { id: 'stk_fire', label: 'On Fire!', emoji: '🔥', subtitle: 'PURE QUALITY', bgFrom: '#991B1B', bgTo: '#EF4444', accent: '#FDE047', category: 'vibe' },
  { id: 'stk_boss', label: 'Boss Move', emoji: '😎', subtitle: 'TOP SCHOLAR', bgFrom: '#111827', bgTo: '#1F2937', accent: '#38BDF8', category: 'vibe' },
  { id: 'stk_clap', label: 'Well Done!', emoji: '👏🏾', subtitle: 'BRAVO MY FRIEND', bgFrom: '#0E7490', bgTo: '#06B6D4', accent: '#FEF08A', category: 'vibe' },
  { id: 'stk_ok_sir', label: 'Yes Boss!', emoji: '🫡', subtitle: 'COPY THAT', bgFrom: '#365314', bgTo: '#65A30D', accent: '#FFFFFF', category: 'vibe' },
  { id: 'stk_coffee', label: 'Night Jacking', emoji: '☕', subtitle: 'ALL-NIGHTER READY', bgFrom: '#451A03', bgTo: '#78350F', accent: '#FDE68A', category: 'study' },

  { id: 'stk_on_my_way', label: 'On My Way', emoji: '🏃🏾‍♂️', subtitle: 'COMING TO HALL', bgFrom: '#0369A1', bgTo: '#0EA5E9', accent: '#FFFFFF', category: 'campus' },
  { id: 'stk_wait_me', label: 'Wait For Me!', emoji: '⏳', subtitle: '5 MINS AWAY', bgFrom: '#854D0E', bgTo: '#CA8A04', accent: '#FFFFFF', category: 'campus' },
  { id: 'stk_lecturer_here', label: 'Lecturer Here!', emoji: '👨🏾‍🏫', subtitle: 'COME QUICKLY', bgFrom: '#991B1B', bgTo: '#DC2626', accent: '#FEF08A', category: 'campus' },
  { id: 'stk_congrats', label: 'Congratulations', emoji: '🎉', subtitle: 'BIG WINS ONLY', bgFrom: '#6D28D9', bgTo: '#EC4899', accent: '#FEF08A', category: 'vibe' },
  { id: 'stk_shocked', label: 'Ewooo!', emoji: '😱', subtitle: 'WAIT WHAT?!', bgFrom: '#7E22CE', bgTo: '#A855F7', accent: '#FEF08A', category: 'vibe' },
  { id: 'stk_tired', label: 'Tired Today', emoji: '😴', subtitle: 'NEED SLEEP', bgFrom: '#334155', bgTo: '#475569', accent: '#E2E8F0', category: 'campus' },
  { id: 'stk_genius', label: 'Big Brain', emoji: '🧠', subtitle: 'SMART SOLUTION', bgFrom: '#0F766E', bgTo: '#0D9488', accent: '#FDE047', category: 'study' },
  { id: 'stk_fistbump', label: 'Solidarity!', emoji: '🤝🏾', subtitle: 'CLASSMATES UNITED', bgFrom: '#065F46', bgTo: '#16A34A', accent: '#FEF08A', category: 'campus' },
];

export const BUILTIN_GIFS: CatalogGif[] = [
  { id: 'gif_laugh', label: 'Rolling Laugh', emoji: '🤣', caption: 'LMAO!!', bgFrom: '#F59E0B', bgTo: '#EF4444', accent: '#FFFFFF', anim: 'wiggle' },
  { id: 'gif_clap', label: 'Standing Ovation', emoji: '👏🏾', caption: 'BRAVO!', bgFrom: '#059669', bgTo: '#10B981', accent: '#FEF08A', anim: 'bounce' },
  { id: 'gif_party', label: 'Celebration Time', emoji: '🥳', caption: 'WE DID IT!', bgFrom: '#7C3AED', bgTo: '#EC4899', accent: '#FEF08A', anim: 'pop' },
  { id: 'gif_fire', label: 'Lit Vibes', emoji: '🔥', caption: 'SO GOOD!', bgFrom: '#DC2626', bgTo: '#F97316', accent: '#FEF08A', anim: 'pulse' },
  { id: 'gif_mindblown', label: 'Mind Blown', emoji: '🤯', caption: 'NO WAY!', bgFrom: '#4F46E5', bgTo: '#7C3AED', accent: '#FDE047', anim: 'pop' },
  { id: 'gif_thumbsup', label: 'Approved!', emoji: '👍🏾', caption: 'NICE ONE', bgFrom: '#0284C7', bgTo: '#2563EB', accent: '#FFFFFF', anim: 'bounce' },
  { id: 'gif_heart', label: 'Sending Love', emoji: '💚', caption: 'MUCH LOVE', bgFrom: '#047857', bgTo: '#22C55E', accent: '#FFFFFF', anim: 'pulse' },
  { id: 'gif_cool', label: 'Too Cool', emoji: '😎', caption: 'LIKE A BOSS', bgFrom: '#0F172A', bgTo: '#1E293B', accent: '#38BDF8', anim: 'float' },
  { id: 'gif_dance', label: 'Happy Dance', emoji: '💃🏾', caption: 'WEEKEND MOOD', bgFrom: '#DB2777', bgTo: '#F43F5E', accent: '#FEF08A', anim: 'wiggle' },
  { id: 'gif_study', label: 'Study Rush', emoji: '📚', caption: 'READING HARD', bgFrom: '#1D4ED8', bgTo: '#0EA5E9', accent: '#FFFFFF', anim: 'bounce' },
  { id: 'gif_typing', label: 'Coding Fast', emoji: '👨🏾‍💻', caption: 'BUILDING...', bgFrom: '#064E3B', bgTo: '#0F766E', accent: '#34D399', anim: 'pulse' },
  { id: 'gif_rocket', label: 'To The Top', emoji: '🚀', caption: 'LEVEL UP!', bgFrom: '#1E1B4B', bgTo: '#4338CA', accent: '#FACC15', anim: 'float' },
  { id: 'gif_shock', label: 'Shocked', emoji: '😲', caption: 'SERIOUSLY?!', bgFrom: '#9333EA', bgTo: '#C026D3', accent: '#FFFFFF', anim: 'pop' },
  { id: 'gif_cry_laugh', label: 'Cant Stop', emoji: '😭', caption: 'HELP ME!', bgFrom: '#0369A1', bgTo: '#0284C7', accent: '#FEF08A', anim: 'wiggle' },
  { id: 'gif_thinking', label: 'Thinking...', emoji: '🤔', caption: 'HMMM...', bgFrom: '#475569', bgTo: '#334155', accent: '#FDE047', anim: 'float' },
  { id: 'gif_coffee', label: 'Coffee Boost', emoji: '☕', caption: 'RECHARGING', bgFrom: '#78350F', bgTo: '#B45309', accent: '#FEF3C7', anim: 'float' },
  { id: 'gif_run', label: 'Running Late', emoji: '🏃🏾', caption: 'ON MY WAY!', bgFrom: '#EA580C', bgTo: '#D97706', accent: '#FFFFFF', anim: 'wiggle' },
  { id: 'gif_sleepy', label: 'Sleepy Mode', emoji: '😴', caption: 'ZZZ...', bgFrom: '#1E293B', bgTo: '#312E81', accent: '#93C5FD', anim: 'float' },
  { id: 'gif_winner', label: 'First Class', emoji: '🏆', caption: 'CHAMPION!', bgFrom: '#CA8A04', bgTo: '#EAB308', accent: '#FFFFFF', anim: 'bounce' },
  { id: 'gif_sparkles', label: 'Shining Bright', emoji: '✨', caption: 'AMAZING!', bgFrom: '#0D9488', bgTo: '#14B8A6', accent: '#FEF08A', anim: 'spin-slow' },
  { id: 'gif_hundred', label: '100 Percent', emoji: '💯', caption: 'FACTS!', bgFrom: '#B91C1C', bgTo: '#DC2626', accent: '#FFFFFF', anim: 'pop' },
  { id: 'gif_pray', label: 'Praying Hard', emoji: '🤲🏾', caption: 'BARKA ALLAH', bgFrom: '#065F46', bgTo: '#047857', accent: '#FDE047', anim: 'pulse' },
  { id: 'gif_salute', label: 'Salute You', emoji: '🫡', caption: 'RESPECT!', bgFrom: '#15803D', bgTo: '#16A34A', accent: '#FFFFFF', anim: 'bounce' },
  { id: 'gif_alert', label: 'Breaking News', emoji: '🚨', caption: 'UPDATE!', bgFrom: '#991B1B', bgTo: '#E11D48', accent: '#FEF08A', anim: 'pulse' },
  { id: 'gif_music', label: 'Good Jam', emoji: '🎧', caption: 'CHILLING', bgFrom: '#4338CA', bgTo: '#6D28D9', accent: '#A5F3FC', anim: 'wiggle' },
  { id: 'gif_hug', label: 'Warm Hug', emoji: '🫂', caption: 'GOT YOU!', bgFrom: '#BE185D', bgTo: '#EC4899', accent: '#FFFFFF', anim: 'pulse' },
  { id: 'gif_wave', label: 'Hello Everyone', emoji: '👋🏾', caption: 'SANNUNKU!', bgFrom: '#00843D', bgTo: '#059669', accent: '#FDE047', anim: 'wiggle' },
  { id: 'gif_check', label: 'Verified Done', emoji: '✅', caption: 'ALL SET!', bgFrom: '#166534', bgTo: '#22C55E', accent: '#FFFFFF', anim: 'pop' },
  { id: 'gif_idea', label: 'Bright Idea', emoji: '💡', caption: 'EUREKA!', bgFrom: '#D97706', bgTo: '#EAB308', accent: '#FFFFFF', anim: 'pulse' },
  { id: 'gif_eyes', label: 'Watching Closely', emoji: '👀', caption: 'SEE THIS!', bgFrom: '#0F172A', bgTo: '#334155', accent: '#FACC15', anim: 'wiggle' },
  { id: 'gif_grad', label: 'Graduation Day', emoji: '🎓', caption: 'SOON!', bgFrom: '#064E3B', bgTo: '#00843D', accent: '#FDE047', anim: 'bounce' },
  { id: 'gif_peace', label: 'Peace Out', emoji: '✌🏾', caption: 'STAY SAFE', bgFrom: '#0284C7', bgTo: '#06B6D4', accent: '#FFFFFF', anim: 'float' },
];

const CUSTOM_STICKERS_PREFIX = 'zacast_custom_stickers_v1:';

export function loadCustomStickers(userId?: string): CustomStickerItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${CUSTOM_STICKERS_PREFIX}${userId || 'guest'}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomStickerItem[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomSticker(
  userId: string | undefined,
  item: Omit<CustomStickerItem, 'id' | 'createdAt'>
): CustomStickerItem[] {
  const existing = loadCustomStickers(userId);
  const next: CustomStickerItem[] = [
    {
      id: `cust_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: item.label.trim() || 'My Sticker',
      dataUrl: item.dataUrl,
      createdAt: new Date().toISOString(),
    },
    ...existing,
  ].slice(0, 40);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${CUSTOM_STICKERS_PREFIX}${userId || 'guest'}`, JSON.stringify(next));
    } catch {
      // Ignore storage quota error
    }
  }
  return next;
}

export function deleteCustomSticker(userId: string | undefined, stickerId: string): CustomStickerItem[] {
  const existing = loadCustomStickers(userId);
  const next = existing.filter((s) => s.id !== stickerId);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${CUSTOM_STICKERS_PREFIX}${userId || 'guest'}`, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }
  return next;
}
