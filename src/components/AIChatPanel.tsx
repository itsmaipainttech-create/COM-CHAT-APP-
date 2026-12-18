import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  FileText,
  Image as ImageIcon,
  Languages,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  UserCheck,
  Volume2,
  X,
  ArrowLeft,
  AudioLines,
  CalendarPlus,
  Moon,
  AlertTriangle,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  askZacastAI,
  clearAIChatHistory,
  loadAIChatHistory,
  saveAIChatHistory,
  type AIAttachmentPayload,
  type AIChatMessage,
  type AIMode,
  type AITargetLanguage,
} from '../lib/aiAssistant';
import {
  buildReadOnlyAppContext,
  extractPreferredNameFromMessage,
  resolveEffectiveUserName,
  saveRememberedUserName,
} from '../lib/aiAppContext';
import {
  executeZacastAIAction,
  sendDirectMessageViaAI,
  stripAndParseAIAction,
  type AIActionExecutionResult,
} from '../lib/aiActions';
import {
  AI_VOICE_PRESETS,
  getVoiceGender,
  loadSavedAIVoice,
  playZacastSpeech,
  saveAIVoice,
  stopZacastSpeech,
  subscribeSpeechLevel,
  type AIVoicePreset,
} from '../lib/aiVoiceClient';
import { AIVoiceOverlay } from './AIVoiceOverlay';
import { HumanAssistantAvatar } from './HumanAssistantAvatar';
import { TransparentLogo } from './TransparentLogo';
import { Avatar } from './Avatar';
import { FormattedMessageText } from '../lib/textFormatter';
import { formatTimeShort, resolveBrandLogoUrl } from '../lib/supabase';
import { resolveDisplayUsername } from '../lib/usernameHelper';
import type {
  AppRole,
  ConversationSummary,
  DepartmentRecord,
  NotificationRecord,
  Profile,
} from '../types/database';

interface AIChatPanelProps {
  currentUser: Profile;
  globalRole?: AppRole;
  conversations?: ConversationSummary[];
  allProfiles?: Profile[];
  departments?: DepartmentRecord[];
  notifications?: NotificationRecord[];
  prefillPrompt?: string | null;
  onConsumePrefill?: () => void;
  onBack?: () => void;
  brandTitle?: string;
  brandLogo?: string;
  departmentName?: string;
  onOpenConversationById?: (conversationId: string) => void;
  onNavigateTab?: (
    tab:
      | 'chats'
      | 'groups'
      | 'status'
      | 'calls'
      | 'documents'
      | 'directory'
      | 'lecturer'
      | 'notifications'
      | 'profile'
      | 'admin'
  ) => void;
  onOpenTools?: (toolsTab?: 'timetable' | 'deadlines' | 'cgpa' | 'saved') => void;
  onSetTheme?: (next: 'dark' | 'light') => void;
  onRefreshConversations?: () => void;
  onProfileUpdated?: () => void;
}

const QUICK_MODES: Array<{
  id: string;
  label: string;
  shortLabel: string;
  hint: string;
  mode: AIMode;
  lang: AITargetLanguage;
}> = [
  { id: 'ask', label: 'Ask Anything', shortLabel: 'Ask', hint: 'General Q&A, CGPA & app lookup', mode: 'chat', lang: 'Auto' },
  { id: 'study', label: 'Study Tutor', shortLabel: 'Tutor', hint: 'Deep step-by-step teaching & code help', mode: 'study', lang: 'Auto' },
  { id: 'quiz', label: 'Exam Quiz Prep', shortLabel: 'Quiz', hint: '5 practice questions + answer key', mode: 'quiz', lang: 'Auto' },
  { id: 'summarize', label: 'Summarize Notes', shortLabel: 'Summary', hint: 'Key points, formulas & takeaways', mode: 'summarize', lang: 'Auto' },
  { id: 'hausa', label: 'To Hausa', shortLabel: 'Hausa', hint: 'Translate to Hausa', mode: 'translate', lang: 'Hausa' },
  { id: 'english', label: 'To English', shortLabel: 'English', hint: 'Translate to English', mode: 'translate', lang: 'English' },
  { id: 'arabic', label: 'To Arabic', shortLabel: 'Arabic', hint: 'Translate to Arabic', mode: 'translate', lang: 'Arabic' },
  { id: 'french', label: 'To French', shortLabel: 'French', hint: 'Translate to French', mode: 'translate', lang: 'French' },
  { id: 'pidgin', label: 'To Pidgin', shortLabel: 'Pidgin', hint: 'Translate to Nigerian Pidgin', mode: 'translate', lang: 'Pidgin' },
];

export const AIChatPanel: React.FC<AIChatPanelProps> = ({
  currentUser,
  globalRole = 'user',
  conversations = [],
  allProfiles = [],
  departments = [],
  notifications = [],
  prefillPrompt,
  onConsumePrefill,
  onBack,
  brandTitle = 'ZACAST STUDENT CONNECT',
  brandLogo,
  departmentName = 'Computer Science',
  onOpenConversationById,
  onNavigateTab,
  onOpenTools,
  onSetTheme,
  onRefreshConversations,
  onProfileUpdated,
}) => {
  const resolvedBrandLogo = resolveBrandLogoUrl(brandLogo);
  const programmeLevel = currentUser.programme_level || 'ND 2';
  const starterPrompts: Array<{
    label: string;
    prompt: string;
    mode: AIMode;
    lang: AITargetLanguage;
  }> = [
    {
      label: 'Message a Classmate',
      prompt: 'Send a message to ',
      mode: 'chat',
      lang: 'Auto',
    },
    {
      label: 'Translate to Hausa',
      prompt: `Welcome to ${departmentName} ${programmeLevel}. Our class starts at 9:00 AM.`,
      mode: 'translate',
      lang: 'Hausa',
    },
    {
      label: `${programmeLevel} Study Tutor`,
      prompt: `Explain a core topic in ${departmentName} (${programmeLevel}) step-by-step with real-life examples.`,
      mode: 'study',
      lang: 'Auto',
    },
    {
      label: 'Add Class / Deadline',
      prompt: 'Add CSC 201 Monday 08:00 AM at Room 2 to my timetable',
      mode: 'chat',
      lang: 'Auto',
    },
  ];
  const [messages, setMessages] = useState<AIChatMessage[]>(() => loadAIChatHistory(currentUser.id));
  const [rememberedName, setRememberedName] = useState<string>(() =>
    resolveEffectiveUserName(currentUser.full_name, currentUser.id)
  );
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<AIMode>('chat');
  const [targetLang, setTargetLang] = useState<AITargetLanguage>('Auto');
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<AIAttachmentPayload | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [voicePreset, setVoicePreset] = useState<AIVoicePreset>(() => loadSavedAIVoice(currentUser.id));
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [speechLevel, setSpeechLevel] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMessages(loadAIChatHistory(currentUser.id));
    setRememberedName(resolveEffectiveUserName(currentUser.full_name, currentUser.id));
    setVoicePreset(loadSavedAIVoice(currentUser.id));
  }, [currentUser.full_name, currentUser.id]);

  useEffect(() => subscribeSpeechLevel(setSpeechLevel), []);

  useEffect(() => () => stopZacastSpeech(), []);

  useEffect(() => {
    saveAIChatHistory(currentUser.id, messages);
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [currentUser.id, messages]);

  useEffect(() => {
    if (!prefillPrompt) return;
    setDraft(prefillPrompt);
    onConsumePrefill?.();
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
    });
  }, [prefillPrompt, onConsumePrefill]);

  const buildScopedReadOnlyContext = useCallback(
    async (queryText = '', nextName?: string) => {
      return buildReadOnlyAppContext({
        currentUser,
        globalRole,
        rememberedName: nextName || rememberedName,
        conversations,
        allProfiles,
        departments,
        notifications,
        query: queryText,
      });
    },
    [allProfiles, conversations, currentUser, departments, globalRole, notifications, rememberedName]
  );

  const handleSelectAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAttachError(null);
    if (file.size > 6 * 1024 * 1024) {
      setAttachError('File is too large (max 6 MB for AI analysis).');
      return;
    }
    const mime = (file.type || '').toLowerCase();
    const isTextLike =
      mime.startsWith('text/') ||
      /\.(txt|md|csv|json|js|ts|py|java|c|cpp|html|css|sql)$/i.test(file.name);

    try {
      if (isTextLike) {
        const textContent = (await file.text()).slice(0, 16000);
        setPendingAttachment({
          name: file.name,
          mimeType: mime || 'text/plain',
          textContent,
        });
      } else if (mime.startsWith('image/') || mime === 'application/pdf') {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read file'));
          reader.readAsDataURL(file);
        });
        const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        setPendingAttachment({
          name: file.name,
          mimeType: mime,
          data: base64,
        });
      } else {
        setAttachError('Attach an image, PDF, code, or text/CSV note for AI analysis.');
      }
    } catch {
      setAttachError('Could not read selected file.');
    }
  };

  const sendMessage = async (overrideText?: string, overrideMode?: AIMode, overrideLang?: AITargetLanguage) => {
    const attachmentToSend = overrideText ? null : pendingAttachment;
    const text = (overrideText ?? draft).trim() || (attachmentToSend ? `Analyze and explain ${attachmentToSend.name}` : '');
    if ((!text && !attachmentToSend) || thinking) return;
    setLangMenuOpen(false);
    setVoiceMenuOpen(false);
    setAttachError(null);

    const detectedName = extractPreferredNameFromMessage(text);
    let effectiveUserName = rememberedName;
    if (detectedName) {
      const saved = saveRememberedUserName(currentUser.id, detectedName);
      if (saved) {
        effectiveUserName = saved;
        setRememberedName(saved);
      }
    }

    const activeMode = overrideMode ?? mode;
    const activeLang = overrideLang ?? targetLang;
    const userMsg: AIChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text:
        activeMode === 'translate' && activeLang !== 'Auto'
          ? `[Translate → ${activeLang}] ${text}`
          : text,
      attachmentName: attachmentToSend?.name,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overrideText) {
      setDraft('');
      setPendingAttachment(null);
      if (textareaRef.current) textareaRef.current.style.height = 'auto';
    }
    setThinking(true);

    try {
      const appContext = await buildScopedReadOnlyContext(text, effectiveUserName);
      const rawReply = await askZacastAI({
        message: text,
        history: messages,
        mode: activeMode,
        targetLanguage: activeLang,
        departmentName,
        programmeLevel,
        userName: effectiveUserName,
        appContext,
        attachment: attachmentToSend,
      });

      const { cleanText, actions } = stripAndParseAIAction(rawReply);
      const actionResults: AIActionExecutionResult[] = [];
      for (const act of actions) {
        const res = await executeZacastAIAction(act, {
          currentUser,
          globalRole,
          allProfiles,
          conversations,
          onOpenConversationById,
          onNavigateTab,
          onOpenTools,
          onSetTheme,
          onRefreshConversations,
          onProfileUpdated,
        });
        actionResults.push(res);
      }

      const displayText =
        cleanText || actionResults.map((r) => r.summary).join('\n') || 'Done!';

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: displayText,
          actionResults: actionResults.length > 0 ? actionResults : undefined,
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'Unable to reach ZACAST AI right now.';
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: errText,
          createdAt: new Date().toISOString(),
          error: true,
        },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const handleResolveActionCandidate = async (
    msgId: string,
    actionIdx: number,
    candidate: Profile,
    pendingText: string
  ) => {
    const res = await sendDirectMessageViaAI({
      currentUser,
      targetUser: candidate,
      messageText: pendingText,
    });
    if (res.status === 'done') {
      onRefreshConversations?.();
    }
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msgId || !m.actionResults) return m;
        const nextResults = m.actionResults.map((r, idx) => (idx === actionIdx ? res : r));
        return { ...m, actionResults: nextResults };
      })
    );
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleClear = () => {
    stopZacastSpeech();
    setSpeakingMsgId(null);
    clearAIChatHistory(currentUser.id);
    setMessages([]);
  };

  const handleToggleListen = async (msgId: string, text: string) => {
    if (speakingMsgId === msgId) {
      stopZacastSpeech();
      setSpeakingMsgId(null);
      return;
    }
    setSpeakingMsgId(msgId);
    try {
      await playZacastSpeech(text, voicePreset);
    } catch {
      // Ignore playback failure
    } finally {
      setSpeakingMsgId((prev) => (prev === msgId ? null : prev));
    }
  };

  const handleVoiceTurnComplete = (userText: string, aiText: string) => {
    const detectedName = extractPreferredNameFromMessage(userText);
    if (detectedName) {
      const saved = saveRememberedUserName(currentUser.id, detectedName);
      if (saved) setRememberedName(saved);
    }
    const now = new Date().toISOString();
    setMessages((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        role: 'user',
        text: userText,
        createdAt: now,
      },
      {
        id: crypto.randomUUID(),
        role: 'assistant',
        text: aiText,
        createdAt: now,
      },
    ]);
  };

  const activeModeItem =
    QUICK_MODES.find((q) => q.mode === mode && q.lang === targetLang) || QUICK_MODES[0];
  const displayFirstName = rememberedName.split(' ')[0] || currentUser.full_name.split(' ')[0];

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-hidden bg-[#EFEAE2] dark:bg-[#0B141A]">
      {/* Header */}
      <div className="relative z-30 pt-safe min-h-14 px-2 sm:px-4 py-1.5 w-full max-w-full bg-[#007B32] text-white flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 border-b border-white/10">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to chats"
              className="p-1.5 sm:p-2 -ml-1 rounded-full hover:bg-white/10 lg:hidden cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="hidden min-[380px]:flex relative w-8 h-8 sm:w-9 sm:h-9 rounded-full zacast-ai-ring p-[2px] shrink-0 shadow-xs">
            <div className="w-full h-full rounded-full bg-white/15 backdrop-blur-xs flex items-center justify-center overflow-hidden">
              <TransparentLogo
                src={resolvedBrandLogo}
                alt={brandTitle}
                className="w-full h-full object-contain"
              />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-[13px] sm:text-sm font-extrabold truncate leading-tight">
              ZACAST AI
            </p>
            <p className="text-[10px] sm:text-[11px] text-white/85 truncate">
              Hi {displayFirstName} · {activeModeItem.shortLabel}
              <span className="hidden sm:inline"> · {departmentName}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Single Language & Mode Dropdown Trigger */}
          <button
            type="button"
            onClick={() => {
              setVoiceMenuOpen(false);
              setLangMenuOpen((prev) => !prev);
            }}
            aria-label="Choose AI language and mode"
            aria-expanded={langMenuOpen}
            title="Select Language & AI Mode"
            className="min-h-[34px] px-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
          >
            <Languages className="w-3.5 h-3.5 shrink-0" />
            <span className="max-w-[54px] sm:max-w-[74px] truncate">{activeModeItem.shortLabel}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                langMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {/* Single AI Voices Dropdown Trigger */}
          <button
            type="button"
            onClick={() => {
              setLangMenuOpen(false);
              setVoiceMenuOpen((prev) => !prev);
            }}
            aria-label="Choose AI voice"
            aria-expanded={voiceMenuOpen}
            title={`AI Voice: ${voicePreset}`}
            className="min-h-[34px] px-2 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] sm:text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
          >
            <Volume2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline max-w-[56px] truncate">{voicePreset}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                voiceMenuOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setLangMenuOpen(false);
              setVoiceMenuOpen(false);
              stopZacastSpeech();
              setSpeakingMsgId(null);
              setVoiceOpen(true);
            }}
            title="Start ZACAST AI voice chat"
            aria-label="Start ZACAST AI voice chat"
            className="min-h-[34px] px-2 sm:px-2.5 rounded-xl bg-[#00A884] hover:bg-[#029474] text-[#07111A] text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer shadow-xs"
          >
            <AudioLines className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Voice</span>
          </button>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              title="Clear AI chat"
              aria-label="Clear AI chat"
              className="min-h-[34px] w-[34px] sm:w-auto sm:px-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Clear</span>
            </button>
          )}
        </div>

        {/* Viewport-safe dropdowns anchored cleanly to full-width header */}
        {langMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setLangMenuOpen(false)}
            />
            <div className="absolute left-2 right-2 sm:left-auto sm:right-3 sm:w-72 top-full mt-1.5 max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#233138] text-slate-900 dark:text-slate-100 shadow-2xl border border-emerald-100 dark:border-slate-700 py-1.5 z-50">
              <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-700 flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5 text-[#00843D] dark:text-emerald-400 shrink-0" />
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#006B2E] dark:text-emerald-300">
                  AI Mode & Languages ({QUICK_MODES.length})
                </span>
              </div>
              {QUICK_MODES.map((item) => {
                const active = activeModeItem.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setMode(item.mode);
                      setTargetLang(item.lang);
                      setLangMenuOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 text-xs hover:bg-emerald-50 dark:hover:bg-slate-700/60 cursor-pointer ${
                      active
                        ? 'bg-emerald-50/80 dark:bg-emerald-950/40 text-[#007A33] dark:text-emerald-300 font-bold'
                        : 'text-slate-700 dark:text-slate-200 font-medium'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="leading-tight truncate">{item.label}</p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">{item.hint}</p>
                    </div>
                    {active && (
                      <Check className="w-4 h-4 text-[#00843D] dark:text-emerald-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}

        {voiceMenuOpen && (
          <>
            <div
              className="fixed inset-0 z-40"
              onClick={() => setVoiceMenuOpen(false)}
            />
            <div className="absolute left-2 right-2 sm:left-auto sm:right-3 sm:w-64 top-full mt-1.5 max-h-[70vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#233138] text-slate-900 dark:text-slate-100 shadow-2xl border border-emerald-100 dark:border-slate-700 py-1.5 z-50">
              <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-700 flex items-center gap-1.5">
                <Volume2 className="w-3.5 h-3.5 text-[#00843D] dark:text-emerald-400 shrink-0" />
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#006B2E] dark:text-emerald-300">
                  ZACAST AI Voices (5)
                </span>
              </div>
              {AI_VOICE_PRESETS.map((preset) => {
                const active = voicePreset === preset.id;
                const sampleId = `preview-${preset.id}`;
                return (
                  <div
                    key={preset.id}
                    className={`px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-emerald-50 dark:hover:bg-slate-700/60 ${
                      active
                        ? 'bg-emerald-50/80 dark:bg-emerald-950/40 text-[#007A33] dark:text-emerald-300 font-bold'
                        : 'text-slate-700 dark:text-slate-200 font-medium'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setVoicePreset(preset.id);
                        saveAIVoice(currentUser.id, preset.id);
                        setVoiceMenuOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <p className="leading-tight flex items-center gap-1.5">
                        <span className="truncate">{preset.label}</span>
                        {active && <Check className="w-3.5 h-3.5 text-[#00843D] dark:text-emerald-400 shrink-0" />}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{preset.tone}</p>
                    </button>
                    <button
                      type="button"
                      aria-label={`Test ${preset.label} voice`}
                      onClick={() => {
                        setVoicePreset(preset.id);
                        saveAIVoice(currentUser.id, preset.id);
                        void handleToggleListen(
                          sampleId,
                          `Hello, I am ${preset.label}, your ZACAST AI assistant.`
                        );
                      }}
                      className="min-h-[28px] px-2 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 text-[#007A33] dark:text-emerald-300 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {speakingMsgId === sampleId ? (
                        <Square className="w-2.5 h-2.5 fill-current" />
                      ) : (
                        <Volume2 className="w-3 h-3" />
                      )}
                      <span>{speakingMsgId === sampleId ? 'Stop' : 'Test'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Messages with centered ZACAST logo watermark */}
      <div
        onClick={() => {
          if (langMenuOpen) setLangMenuOpen(false);
          if (voiceMenuOpen) setVoiceMenuOpen(false);
        }}
        className="relative flex-1 min-h-0 overflow-hidden"
      >
        <div className="pointer-events-none select-none absolute inset-0 flex flex-col items-center justify-center z-0 gap-1.5">
          <TransparentLogo
            src={resolvedBrandLogo}
            alt=""
            className="w-64 h-64 object-contain opacity-[0.07] dark:opacity-[0.055]"
          />
          <span className="font-display text-[10px] font-extrabold tracking-[0.22em] uppercase text-[#007A33]/20 dark:text-white/15">
            {brandTitle}
          </span>
        </div>

        <div className="relative z-10 h-full overflow-y-auto scroll-smooth-touch px-3 sm:px-5 py-4 space-y-3">
        {messages.length === 0 ? (
          <div className="max-w-lg mx-auto py-8 text-center space-y-5">
            <HumanAssistantAvatar
              gender={getVoiceGender(voicePreset)}
              speaking={Boolean(speakingMsgId)}
              speechLevel={speechLevel}
              size="compact"
            />
            <div className="space-y-1">
              <h3 className="font-display text-lg font-extrabold text-[#006B2E] dark:text-white">
                Sannu, {displayFirstName}!
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-sm mx-auto leading-relaxed">
                Ask ZACAST AI anything about your {programmeLevel} {departmentName} chats, groups, documents, or studies — or use the language menu above to translate anytime.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
              {starterPrompts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setMode(item.mode);
                    setTargetLang(item.lang);
                    if (item.prompt.endsWith(': ')) {
                      setDraft(item.prompt);
                      textareaRef.current?.focus();
                    } else {
                      void sendMessage(item.prompt, item.mode, item.lang);
                    }
                  }}
                  className="p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-[#087A45] transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-xs font-bold text-[#087A45]">{item.label}</p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                    {item.prompt}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.role === 'user';
            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16 }}
                className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[75%] rounded-2xl px-3.5 py-2.5 shadow-2xs ${
                    msg.error
                      ? 'bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                      : isMine
                        ? 'bg-[#D9FDD3] dark:bg-[#005C4B] text-[#0B2348] dark:text-white rounded-br-sm'
                        : 'bg-white dark:bg-[#202C33] text-[#0B2348] dark:text-slate-100 rounded-bl-sm'
                  }`}
                >
                  {!isMine && !msg.error && (
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="w-3.5 h-3.5 rounded-full zacast-ai-ring inline-flex items-center justify-center">
                        <Sparkles className="w-2 h-2 text-white" />
                      </span>
                      <span className="text-[10px] font-bold text-[#087A45] dark:text-emerald-400">
                        ZACAST AI
                      </span>
                    </div>
                  )}

                  {msg.attachmentName && (
                    <div className="mb-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-black/5 dark:bg-white/10 text-[11px] font-semibold">
                      <FileText className="w-3 h-3 shrink-0" />
                      <span className="truncate max-w-[200px]">{msg.attachmentName}</span>
                    </div>
                  )}

                  <div className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words">
                    <FormattedMessageText text={msg.text} />
                  </div>

                  {!isMine && msg.actionResults && msg.actionResults.length > 0 && (
                    <div className="mt-2.5 space-y-2">
                      {msg.actionResults.map((res, aIdx) => (
                        <div
                          key={`${msg.id}-act-${aIdx}`}
                          className={`rounded-xl border px-3 py-2 text-xs space-y-2 ${
                            res.status === 'done'
                              ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-[#006B2E] dark:text-emerald-200'
                              : res.status === 'choose_recipient'
                                ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-900 dark:text-amber-200'
                                : 'bg-red-50/90 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="inline-flex items-start gap-1.5 font-semibold leading-snug">
                              {res.status === 'done' ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#087A45] dark:text-emerald-400 shrink-0 mt-0.5" />
                              ) : res.status === 'choose_recipient' ? (
                                <UserCheck className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />
                              )}
                              <span>{res.summary}</span>
                            </span>

                            {res.status === 'done' && res.conversationId && onOpenConversationById && (
                              <button
                                type="button"
                                onClick={() => onOpenConversationById(res.conversationId!)}
                                className="px-2 py-0.5 rounded-lg bg-[#087A45] text-white text-[10px] font-bold shrink-0 cursor-pointer hover:bg-[#066337]"
                              >
                                Open Chat
                              </button>
                            )}
                            {res.status === 'done' && res.toolsTab && onOpenTools && (
                              <button
                                type="button"
                                onClick={() => onOpenTools(res.toolsTab)}
                                className="px-2 py-0.5 rounded-lg bg-[#087A45] text-white text-[10px] font-bold shrink-0 cursor-pointer hover:bg-[#066337]"
                              >
                                Open Hub
                              </button>
                            )}
                          </div>

                          {res.status === 'choose_recipient' && res.candidates && res.candidates.length > 0 && (
                            <div className="space-y-1.5 pt-1 border-t border-amber-200/70 dark:border-amber-800/60">
                              {res.candidates.map((cand) => (
                                <button
                                  key={cand.id}
                                  type="button"
                                  onClick={() =>
                                    void handleResolveActionCandidate(
                                      msg.id,
                                      aIdx,
                                      cand,
                                      res.pendingMessageText || ''
                                    )
                                  }
                                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111B21] hover:bg-emerald-50 dark:hover:bg-[#1B2A33] border border-slate-200 dark:border-[#2A3942] flex items-center justify-between gap-2 text-left cursor-pointer"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Avatar src={cand.avatar_url} name={cand.full_name} size="sm" />
                                    <div className="min-w-0">
                                      <p className="text-xs font-bold text-[#0A2E1A] dark:text-[#E9EDEF] truncate">
                                        {cand.full_name}
                                      </p>
                                      <p className="text-[10px] text-slate-500 dark:text-[#8696A0] truncate font-mono">
                                        {resolveDisplayUsername(cand) || cand.admission_number} · {cand.programme_level || 'ND 2'}
                                      </p>
                                    </div>
                                  </div>
                                  <span className="px-2 py-1 rounded-md bg-[#087A45] text-white text-[10px] font-bold shrink-0">
                                    Send Now
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 mt-1.5">
                    {!isMine && !msg.error ? (
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void handleCopy(msg.id, msg.text)}
                          className="text-[10px] font-semibold text-slate-500 hover:text-[#087A45] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3 h-3 text-[#087A45]" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" /> Copy
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleListen(msg.id, msg.text)}
                          aria-label={speakingMsgId === msg.id ? 'Stop reading aloud' : 'Listen to reply'}
                          className="text-[10px] font-semibold text-slate-500 hover:text-[#087A45] inline-flex items-center gap-1 cursor-pointer"
                        >
                          {speakingMsgId === msg.id ? (
                            <>
                              <Square className="w-2.5 h-2.5 text-emerald-500 fill-current" /> Stop
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3 h-3" /> Listen
                            </>
                          )}
                        </button>
                      </div>
                    ) : msg.error ? (
                      <button
                        type="button"
                        onClick={() => {
                          const lastUser = [...messages]
                            .reverse()
                            .find((m) => m.role === 'user');
                          if (lastUser) void sendMessage(lastUser.text);
                        }}
                        className="text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer underline"
                      >
                        <RefreshCw className="w-3 h-3" /> Retry
                      </button>
                    ) : (
                      <span />
                    )}
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {formatTimeShort(msg.createdAt)}
                    </span>
                  </div>
                </div>
              </motion.div>
            );
          })
        )}

        {thinking && (
          <div className="flex justify-start">
            <div className="rounded-2xl rounded-bl-sm bg-white dark:bg-[#202C33] px-4 py-3 flex items-center gap-2 shadow-2xs">
              <span className="w-4 h-4 rounded-full zacast-ai-ring animate-spin" />
              <span className="text-xs text-slate-500 dark:text-slate-300 font-medium">
                ZACAST AI is thinking...
              </span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
        </div>
      </div>

      {/* Pending attachment / upload error preview */}
      {(pendingAttachment || attachError) && (
        <div className="px-3 py-1.5 bg-[#E7FBEF] dark:bg-[#17242C] border-t border-emerald-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs shrink-0">
          {attachError ? (
            <span className="text-red-600 dark:text-red-400 font-medium">{attachError}</span>
          ) : (
            <div className="flex items-center gap-2 min-w-0 text-[#006B2E] dark:text-emerald-300 font-semibold">
              {pendingAttachment?.mimeType.startsWith('image/') ? (
                <ImageIcon className="w-4 h-4 shrink-0" />
              ) : (
                <FileText className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">{pendingAttachment?.name}</span>
              <span className="text-[10px] opacity-75 shrink-0">Ready for AI analysis</span>
            </div>
          )}
          <button
            type="button"
            aria-label="Remove attachment"
            onClick={() => {
              setPendingAttachment(null);
              setAttachError(null);
            }}
            className="p-1 rounded-full hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Easy 1-tap AI Quick Command Chips */}
      <div className="px-3 py-1.5 bg-[#F0F2F5] dark:bg-[#111B21] border-t border-slate-200/70 dark:border-[#222D34] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        <button
          type="button"
          onClick={() => {
            setDraft('Send a message to ');
            textareaRef.current?.focus();
          }}
          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold text-[#007A33] dark:text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:border-[#087A45]"
        >
          <MessageSquare className="w-3 h-3" /> Message Student
        </button>
        <button
          type="button"
          onClick={() => {
            setDraft('Add class ');
            textareaRef.current?.focus();
          }}
          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:border-[#087A45]"
        >
          <CalendarPlus className="w-3 h-3 text-[#087A45]" /> Add Timetable
        </button>
        <button
          type="button"
          onClick={() => onOpenTools?.('cgpa')}
          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:border-[#087A45]"
        >
          <Sparkles className="w-3 h-3 text-[#087A45]" /> CGPA Hub
        </button>
        <button
          type="button"
          onClick={() => void sendMessage('Switch app theme to dark mode', 'chat', 'Auto')}
          className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#202C33] border border-slate-200 dark:border-[#2A3942] text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:border-[#087A45]"
        >
          <Moon className="w-3 h-3 text-slate-500" /> Dark Mode
        </button>
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage();
        }}
        className="w-full max-w-full bg-[#F0F2F5] dark:bg-[#111B21] px-2 sm:px-3 pb-2 pb-safe pt-1 flex items-end gap-1.5 sm:gap-2 shrink-0"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf,.txt,.md,.csv,.json,.js,.ts,.py,.java,.c,.cpp,.html,.css,.sql"
          onChange={(e) => void handleSelectAttachment(e)}
          className="hidden"
        />

        <div className="flex-1 min-w-0 flex items-end gap-1.5 bg-white dark:bg-[#2A3942] rounded-[24px] px-3 py-2 shadow-2xs">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach homework photo, past question, PDF, or notes"
            aria-label="Attach photo or notes for AI"
            className="p-1 text-slate-500 dark:text-slate-300 hover:text-[#087A45] cursor-pointer shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            wrap="soft"
            onChange={(e) => {
              setDraft(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void sendMessage();
              }
            }}
            placeholder={
              mode === 'translate' && targetLang !== 'Auto'
                ? `Type text to translate to ${targetLang}...`
                : mode === 'quiz'
                  ? `Enter course/topic for a 5-question quiz...`
                  : mode === 'study'
                    ? `Ask a study question or upload homework photo...`
                    : `Ask ZACAST AI anything, ${displayFirstName}...`
            }
            className="w-full min-w-0 max-h-[120px] overflow-y-auto resize-none bg-transparent text-sm leading-5 text-slate-900 dark:text-white focus:outline-none whitespace-pre-wrap break-words py-0.5"
          />
        </div>

        <button
          type="button"
          onClick={() => {
            stopZacastSpeech();
            setSpeakingMsgId(null);
            setVoiceOpen(true);
          }}
          title="Open Gemini-style voice chat"
          aria-label="Open ZACAST AI voice chat"
          className="w-11 h-11 rounded-full zacast-ai-ring p-[2px] flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-transform active:scale-95"
        >
          <span className="w-full h-full rounded-full bg-[#007B32] flex items-center justify-center text-white">
            <AudioLines className="w-4 h-4" />
          </span>
        </button>

        <button
          type="submit"
          disabled={thinking || (!draft.trim() && !pendingAttachment)}
          aria-label="Send to ZACAST AI"
          className="w-11 h-11 rounded-full bg-[#087A45] hover:bg-[#066337] disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-transform active:scale-95"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>

      {voiceOpen && (
        <AIVoiceOverlay
          history={messages}
          selectedVoice={voicePreset}
          onChangeVoice={(nextVoice) => {
            setVoicePreset(nextVoice);
            saveAIVoice(currentUser.id, nextVoice);
          }}
          onTurnComplete={handleVoiceTurnComplete}
          onClose={() => setVoiceOpen(false)}
          brandTitle={brandTitle}
          brandLogo={resolvedBrandLogo}
          departmentName={departmentName}
          programmeLevel={programmeLevel}
          userName={rememberedName}
          getAppContext={() => buildScopedReadOnlyContext('', rememberedName)}
        />
      )}
    </div>
  );
};
