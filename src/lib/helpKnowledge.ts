import type { AppRole, Profile } from '../types/database';

export type HelpRoleTier = 'student' | 'lecturer' | 'admin' | 'super_admin';

export interface HelpFaqItem {
  id: string;
  title: string;
  answer: string;
  category: string;
}

export interface HelpRoleMeta {
  tier: HelpRoleTier;
  badgeLabel: string;
  guideTitle: string;
  description: string;
  allowedScopeSummary: string;
}

export function resolveHelpRoleTier(
  globalRole: AppRole,
  isLecturer?: boolean
): HelpRoleTier {
  if (globalRole === 'super_admin') return 'super_admin';
  if (globalRole === 'admin') return 'admin';
  if (isLecturer) return 'lecturer';
  return 'student';
}

export function getHelpRoleMeta(tier: HelpRoleTier): HelpRoleMeta {
  switch (tier) {
    case 'super_admin':
      return {
        tier,
        badgeLabel: 'Super Admin Guide',
        guideTitle: 'Super Admin Help Center',
        description:
          'Full guide covering all college departments, ND 1 & ND 2 controls, Super Admin management, system backups, APK releases, and diagnostics.',
        allowedScopeSummary:
          'Student tools, Lecturer Hub, Department Admin controls, Multi-Department logos, Adding/Managing Super Admins, and Full System Export.',
      };
    case 'admin':
      return {
        tier,
        badgeLabel: 'Admin Guide',
        guideTitle: 'Department Admin Help Center',
        description:
          'Help guide scoped strictly to your Department & ND Admin tools, student approvals, groups, announcements, moderation reports, and personal backups.',
        allowedScopeSummary:
          'Student features plus Department/ND Member approvals, group moderation, announcements, documents, reports/feedback triage, and personal data export.',
      };
    case 'lecturer':
      return {
        tier,
        badgeLabel: 'Lecturer Guide',
        guideTitle: 'Lecturer Help Center',
        description:
          'Help guide tailored for lecturers using the Lecturer Hub, lecture announcements, document uploads, student directory, chats, calls, and backups.',
        allowedScopeSummary:
          'Chats, calls, groups, status, Lecturer Hub, posting lecture announcements, sharing course handouts, and exporting your own chats/data.',
      };
    default:
      return {
        tier: 'student',
        badgeLabel: 'Student Guide',
        guideTitle: 'Student Help Center',
        description:
          'Ask anything about using ZACAST STUDENT CONNECT — chats, groups, status, calls, documents, Student Hub (CGPA, Timetable, Deadlines), AI, privacy, and data backup.',
        allowedScopeSummary:
          'Student features only: chats, groups, status, voice/video calls, docs, Student Hub, profile/settings, privacy, ZACAST AI, feedback, and personal export.',
      };
  }
}

const STUDENT_FAQS: HelpFaqItem[] = [
  {
    id: 'st-chats',
    category: 'Chats & Media',
    title: 'How do I send photos, documents, links, polls, or silent messages?',
    answer:
      'Open any chat and tap the Paperclip (Attach) button inside the message box. From there you can attach photos/videos, documents, formatted Link cards, create polls, insert Quick Replies, or turn on Send Silently.',
  },
  {
    id: 'st-edit-delete',
    category: 'Chats & Media',
    title: 'Can I edit or delete a message after sending it?',
    answer:
      'Yes. Long-press (or tap the menu icon on) your message to Edit it, Reply, Star it, Forward it, or Delete it. Clearing a chat removes its messages from your view permanently, including offline cache.',
  },
  {
    id: 'st-ai',
    category: 'ZACAST AI',
    title: 'How do I use ZACAST AI and switch voices or languages?',
    answer:
      'Tap the ZACAST AI chat at the top of Chats. Use the Ask dropdown to switch between Ask Anything, Tutor, Quiz Prep, Summarize, or translation (Hausa, English, Arabic, French, Pidgin). Use the speaker menu to pick among 5 neural voices. You can also ask ZACAST AI to message a classmate, add a timetable class, or toggle Dark Mode.',
  },
  {
    id: 'st-hub',
    category: 'Student Hub',
    title: 'Where are the CGPA Calculator, Timetable, and Deadlines?',
    answer:
      'Tap the Calendar/Hub icon in the top bar (or open ZACAST Student Hub in Settings). You can track your weekly lectures, assignment/exam deadlines, saved starred messages, and calculate NBTE 4.0 or 5.0 CGPA.',
  },
  {
    id: 'st-groups',
    category: 'Groups & Calls',
    title: 'How do I join a department group or make a voice/video call?',
    answer:
      'Open the Groups tab to view active groups for your Department and ND level and tap Join Group. For calls, open a classmate’s chat or profile and tap the Phone or Video button.',
  },
  {
    id: 'st-privacy',
    category: 'Privacy & Fonts',
    title: 'How do I change fonts, Dark Mode, username (~handle), or App Lock?',
    answer:
      'Go to Profile / Settings. You can set your ~username, update your admission number, choose custom App & Chat fonts (with live preview), switch Light/WhatsApp Dark mode, or enable a 4-digit PIN and Fingerprint App Lock.',
  },
  {
    id: 'st-export',
    category: 'Backup & Safety',
    title: 'How do I export my chats and account data?',
    answer:
      'In Profile / Settings, scroll to "Export My Chats & Data" and tap the Export button. It downloads a JSON backup containing your profile, preferences, conversations, messages, groups, statuses, calls, notifications, and Student Hub data.',
  },
];

const LECTURER_FAQS: HelpFaqItem[] = [
  {
    id: 'lec-hub',
    category: 'Lecturer Hub',
    title: 'How do I use the Lecturer Hub?',
    answer:
      'Tap the Lecturer tab in the bottom navigation bar (or top bar on desktop). From there you can view students in your Department/ND level, message any student directly, open ZACAST AI for lesson/quiz prep, and access your courses.',
  },
  {
    id: 'lec-announce',
    category: 'Announcements',
    title: 'How do I send or edit a structured Lecture Announcement?',
    answer:
      'Open your class or announcement group, tap the Paperclip (Attach) button, and choose "Lecture Announcement". Enter course code, title, lecturer name, time, and venue. You can edit the announcement later if schedules change.',
  },
  {
    id: 'lec-docs',
    category: 'Documents',
    title: 'How do I share handouts and past questions with students?',
    answer:
      'Open the Docs tab, tap Upload Document, choose the file and category, and publish it. Students in the matching Department and ND level can read and download it immediately.',
  },
];

const ADMIN_FAQS: HelpFaqItem[] = [
  {
    id: 'adm-approvals',
    category: 'Members & Approvals',
    title: 'How do I approve pending students or suspend accounts in my scope?',
    answer:
      'Open the Admin Dashboard tab. You will see only members within your assigned Department and ND level. Tap Approve for pending signups, Edit to correct details, or Suspend if needed.',
  },
  {
    id: 'adm-reports',
    category: 'Reports & Feedback',
    title: 'Where do I view moderation reports and student feedback?',
    answer:
      'Inside Admin Dashboard → Members tab, scroll below the member list to see Moderation Reports and User Feedback cards. Review ratings/details and tap Resolve or Dismiss once handled.',
  },
  {
    id: 'adm-groups',
    category: 'Groups & Docs',
    title: 'How do I moderate groups and announcements for my ND level?',
    answer:
      'Create announcement or general groups from the Groups tab and assign leaders. Only admins/leaders can post in announcement-only groups. You can also edit posted lecture announcements at any time.',
  },
];

const SUPER_ADMIN_FAQS: HelpFaqItem[] = [
  {
    id: 'sa-superadmins',
    category: 'Super Admin Control',
    title: 'How do I add or revoke another Super Admin?',
    answer:
      'Go to Admin Dashboard → Members. Find the trusted user and tap "Make Super Admin" (confirming in the popup). You can revoke another Super Admin later, but the system protects against removing yourself or the last remaining Super Admin.',
  },
  {
    id: 'sa-depts',
    category: 'Departments & Logos',
    title: 'How do dynamic department logos and ND isolation work?',
    answer:
      'Open Admin Dashboard → Departments to add/edit departments and upload badges. Uploaded logos are automatically converted to transparent PNGs and appear dynamically across headers, Splash Screen, chats, and AI watermarks for each department’s members.',
  },
  {
    id: 'sa-export',
    category: 'System Backup',
    title: 'How do I export ALL app data across every department?',
    answer:
      'Open Admin Dashboard → Members and click "Export All System Data" inside the Super Admin Full Backup panel. It downloads a complete JSON archive across departments, profiles, roles, groups, conversations, messages, docs, calls, statuses, reports, feedback, roster, and audit logs.',
  },
  {
    id: 'sa-apk-tester',
    category: 'APK & Diagnostics',
    title: 'How do I publish APK updates and run diagnostics?',
    answer:
      'Use Admin Dashboard → Android APK to upload new releases for students to download from Settings. Use Admin Dashboard → Feature Tester to run live checks on database access, AI, voices, and notifications.',
  },
];

export function getRoleScopedHelpFaqs(tier: HelpRoleTier): HelpFaqItem[] {
  if (tier === 'super_admin') {
    return [...SUPER_ADMIN_FAQS, ...ADMIN_FAQS, ...LECTURER_FAQS, ...STUDENT_FAQS];
  }
  if (tier === 'admin') {
    return [...ADMIN_FAQS, ...STUDENT_FAQS];
  }
  if (tier === 'lecturer') {
    return [...LECTURER_FAQS, ...STUDENT_FAQS];
  }
  return [...STUDENT_FAQS];
}

export function getRoleScopedHelpQuickQuestions(tier: HelpRoleTier): string[] {
  switch (tier) {
    case 'super_admin':
      return [
        'How do I add another Super Admin?',
        'How do I export all system data?',
        'How do department logos stay transparent?',
        'How do I upload a new Android APK?',
      ];
    case 'admin':
      return [
        'How do I approve pending students?',
        'Where do I read student feedback?',
        'How do I export my own chats and data?',
        'How do I moderate reports in my ND?',
      ];
    case 'lecturer':
      return [
        'How do I post a lecture announcement?',
        'How do I upload handouts for students?',
        'How do I use the Lecturer Hub?',
        'How do I export my chats and data?',
      ];
    default:
      return [
        'How do I export my chats & data?',
        'How do I calculate my CGPA?',
        'How do I attach links, polls or quick replies?',
        'Yaya zan canza font da Dark Mode?',
      ];
  }
}

const RESTRICTED_ADMIN_TERMS = /\b(make\s+super\s+admin|add\s+super\s+admin|promote.*super|super\s+admin\s+dashboard|export\s+all\s+system|full\s+system\s+backup|all\s+departments\s+database|manage\s+other\s+departments|upload\s+apk|feature\s+tester|delete\s+user\s+account|audit\s+trail|revoke\s+admin|make\s+admin)\b/i;
const RESTRICTED_DEPT_ADMIN_TERMS = /\b(approve\s+pending\s+students|suspend\s+user|moderation\s+reports|admin\s+dashboard|manage\s+members|view\s+feedback\s+inbox|resolve\s+report)\b/i;
const RESTRICTED_LECTURER_TERMS = /\b(lecturer\s+hub|staff\s+code|lecturer\s+invite|lecture\s+announcement\s+admin)\b/i;

export function isHelpQuestionOutOfScope(question: string, tier: HelpRoleTier): boolean {
  if (tier === 'super_admin') return false;
  if (tier === 'admin') {
    return RESTRICTED_ADMIN_TERMS.test(question);
  }
  if (tier === 'lecturer') {
    return RESTRICTED_ADMIN_TERMS.test(question) || RESTRICTED_DEPT_ADMIN_TERMS.test(question);
  }
  return (
    RESTRICTED_ADMIN_TERMS.test(question) ||
    RESTRICTED_DEPT_ADMIN_TERMS.test(question) ||
    RESTRICTED_LECTURER_TERMS.test(question)
  );
}

export function getOutOfScopeRefusalMessage(tier: HelpRoleTier, question: string): string {
  const isHausa = /\b(yaya|ina|menene|taya|zan|wani|gameda|don|allah|ko|fa)\b/i.test(question);
  const roleLabel =
    tier === 'admin'
      ? 'Department Admin'
      : tier === 'lecturer'
        ? 'Lecturer'
        : 'Student';

  if (isHausa) {
    return `Yi haƙuri — wannan bayanin ya wuce iyakar access ɗinka a matsayin *${roleLabel}*. Zan iya taimaka maka ne kawai da abubuwan da suka shafi matsayinka a cikin ZACAST STUDENT CONNECT.`;
  }
  return `Sorry — that topic is outside your *${roleLabel}* access level. I can only explain features and controls available to your role inside ZACAST STUDENT CONNECT.`;
}

export function buildRoleScopedHelpAIContext(
  tier: HelpRoleTier,
  user: Profile,
  departmentName: string
): string {
  const faqs = getRoleScopedHelpFaqs(tier);
  const roleLabel =
    tier === 'super_admin'
      ? 'Super Admin'
      : tier === 'admin'
        ? 'Department Admin'
        : tier === 'lecturer'
          ? 'Lecturer'
          : 'Student';

  const restrictionRule =
    tier === 'super_admin'
      ? 'This user is a verified Super Admin and may receive complete guidance across all app features, multi-department setup, Super Admin role management, APK releases, diagnostics, and full system backup.'
      : tier === 'admin'
        ? 'STRICT ACCESS LIMIT: This user is a Department/ND Admin ONLY. NEVER explain, reveal, or instruct on Super Admin-only features (adding/removing Super Admins, managing other departments/logos, full cross-department system backups, permanently deleting accounts, uploading APKs, lecturer invite codes, or Feature Tester). Politely refuse and say those are restricted to Super Admins.'
        : tier === 'lecturer'
          ? 'STRICT ACCESS LIMIT: This user is a Lecturer ONLY. Explain ONLY student features plus Lecturer Hub, lecture announcements, and uploading course docs. NEVER explain Admin or Super Admin controls (approvals, suspensions, moderation reports, role promotion, full system backup, APK publishing, departments CRUD). Politely refuse if asked.'
          : 'STRICT ACCESS LIMIT: This user is a Student ONLY. Explain ONLY student features (chats, groups, status, calls, docs, Student Hub CGPA/timetable/deadlines, ZACAST AI, profile/fonts/theme/username/app lock, exporting own personal chats & data, sending feedback). NEVER explain Lecturer, Admin, or Super Admin dashboards, moderation tools, member approvals, role management, or full system backups. Politely refuse if asked.';

  const guideLines = faqs.map((f) => `- [${f.category}] ${f.title}: ${f.answer}`).join('\n');

  return [
    '[ZACAST HELP CENTER AI MODE — EXPLANATION ONLY]',
    'CRITICAL: You are the in-app Help Guide assistant. Do NOT emit <ZACAST_ACTION> tags. Only explain how the app works clearly and kindly in English or Hausa (match the user’s language).',
    `User Role: ${roleLabel} | Department: ${departmentName} | Level: ${user.programme_level || 'ND 2'}`,
    restrictionRule,
    'Never reveal API keys, database schema details, SQL secrets, or hidden internal routes.',
    '',
    'ALLOWED HELP GUIDE KNOWLEDGE:',
    guideLines,
  ].join('\n');
}

export function getSmartOfflineHelpFallback(question: string, tier: HelpRoleTier): string {
  if (isHelpQuestionOutOfScope(question, tier)) {
    return getOutOfScopeRefusalMessage(tier, question);
  }
  const faqs = getRoleScopedHelpFaqs(tier);
  const qWords = question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  let best: HelpFaqItem | null = null;
  let bestScore = 0;
  for (const faq of faqs) {
    const hay = `${faq.title} ${faq.answer} ${faq.category}`.toLowerCase();
    const score = qWords.reduce((sum, w) => sum + (hay.includes(w) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      best = faq;
    }
  }

  if (best && bestScore > 0) {
    return `*${best.title}*\n\n${best.answer}`;
  }

  const meta = getHelpRoleMeta(tier);
  return `I'm currently answering from the offline *${meta.badgeLabel}*. Browse the *Guide & FAQs* tab above, or reconnect to ask ZACAST Help AI a custom question about: ${meta.allowedScopeSummary}`;
}
