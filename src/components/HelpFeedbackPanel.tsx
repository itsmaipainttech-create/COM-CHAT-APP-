import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Download,
  HelpCircle,
  MessageSquarePlus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { askZacastAI, type AIChatMessage } from '../lib/aiAssistant';
import { stripAndParseAIAction } from '../lib/aiActions';
import {
  loadLocalFeedbackHistory,
  submitUserFeedback,
  type LocalFeedbackRecord,
} from '../lib/dataExport';
import {
  buildRoleScopedHelpAIContext,
  getHelpRoleMeta,
  getOutOfScopeRefusalMessage,
  getRoleScopedHelpFaqs,
  getRoleScopedHelpQuickQuestions,
  getSmartOfflineHelpFallback,
  isHelpQuestionOutOfScope,
  resolveHelpRoleTier,
} from '../lib/helpKnowledge';
import { FormattedMessageText } from '../lib/textFormatter';
import { formatTimeShort } from '../lib/supabase';
import type { AppRole, Profile } from '../types/database';

export type HelpPanelTab = 'ai' | 'guide' | 'feedback';

interface HelpFeedbackPanelProps {
  open: boolean;
  initialTab?: HelpPanelTab;
  currentUser: Profile;
  globalRole: AppRole;
  onClose: () => void;
  onExportPersonalData?: () => void;
}

const FEEDBACK_CATEGORIES = [
  'General Feedback',
  'Bug / Problem',
  'Chat / Call Issue',
  'Feature Suggestion',
  'Account / Login Help',
];

export const HelpFeedbackPanel: React.FC<HelpFeedbackPanelProps> = ({
  open,
  initialTab = 'ai',
  currentUser,
  globalRole,
  onClose,
  onExportPersonalData,
}) => {
  const tier = useMemo(
    () => resolveHelpRoleTier(globalRole, currentUser.is_lecturer),
    [globalRole, currentUser.is_lecturer]
  );
  const roleMeta = useMemo(() => getHelpRoleMeta(tier), [tier]);
  const faqs = useMemo(() => getRoleScopedHelpFaqs(tier), [tier]);
  const quickQuestions = useMemo(() => getRoleScopedHelpQuickQuestions(tier), [tier]);

  const [tab, setTab] = useState<HelpPanelTab>(initialTab);
  const [faqSearch, setFaqSearch] = useState('');
  const [openFaqId, setOpenFaqId] = useState<string | null>(faqs[0]?.id || null);

  // Help AI state (isolated per user session & strictly scoped to role)
  const [aiMessages, setAiMessages] = useState<AIChatMessage[]>([]);
  const [aiDraft, setAiDraft] = useState('');
  const [aiThinking, setAiThinking] = useState(false);
  const aiBottomRef = useRef<HTMLDivElement | null>(null);

  // Feedback form state
  const [fbCategory, setFbCategory] = useState(FEEDBACK_CATEGORIES[0]);
  const [fbRating, setFbRating] = useState(5);
  const [fbMessage, setFbMessage] = useState('');
  const [fbSending, setFbSending] = useState(false);
  const [fbStatus, setFbStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [fbHistory, setFbHistory] = useState<LocalFeedbackRecord[]>([]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setFbHistory(loadLocalFeedbackHistory(currentUser.id));
      setFbStatus(null);
    }
  }, [open, initialTab, currentUser.id]);

  useEffect(() => {
    aiBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [aiMessages.length, aiThinking]);

  const filteredFaqs = useMemo(() => {
    const q = faqSearch.trim().toLowerCase();
    if (!q) return faqs;
    return faqs.filter(
      (f) =>
        f.title.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        f.category.toLowerCase().includes(q)
    );
  }, [faqs, faqSearch]);

  const handleAskHelpAI = async (overrideText?: string) => {
    const question = (overrideText ?? aiDraft).trim();
    if (!question || aiThinking) return;

    const userMsg: AIChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      text: question,
      createdAt: new Date().toISOString(),
    };
    setAiMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setAiDraft('');

    // Enforce client-side role access guard before even calling the AI endpoint
    if (isHelpQuestionOutOfScope(question, tier)) {
      setAiMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: getOutOfScopeRefusalMessage(tier, question),
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }

    setAiThinking(true);
    try {
      const appContext = buildRoleScopedHelpAIContext(
        tier,
        currentUser,
        currentUser.department || 'Computer Science'
      );
      const rawReply = await askZacastAI({
        message: question,
        history: aiMessages.slice(-8),
        mode: 'chat',
        targetLanguage: 'Auto',
        departmentName: currentUser.department || 'Computer Science',
        programmeLevel: currentUser.programme_level || 'ND 2',
        userName: currentUser.full_name.split(' ')[0],
        appContext,
      });

      // Help AI is explanation-only: strip any action tags so nothing executes from Help Page
      const { cleanText } = stripAndParseAIAction(rawReply);
      setAiMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: cleanText || getSmartOfflineHelpFallback(question, tier),
          createdAt: new Date().toISOString(),
        },
      ]);
    } catch {
      // Graceful role-scoped offline guide fallback so users still get accurate help
      setAiMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: getSmartOfflineHelpFallback(question, tier),
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setAiThinking(false);
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    setFbStatus(null);
    setFbSending(true);
    try {
      const res = await submitUserFeedback({
        user: currentUser,
        category: fbCategory,
        rating: fbRating,
        message: fbMessage,
      });
      if (!res.ok) {
        setFbStatus({ ok: false, text: res.error || 'Could not submit feedback.' });
        return;
      }
      setFbHistory((prev) => [res.record, ...prev]);
      setFbMessage('');
      setFbRating(5);
      setFbStatus({
        ok: true,
        text: res.synced
          ? 'Thank you! Your feedback has been sent to the ZACAST team.'
          : res.error || 'Feedback saved on your device.',
      });
    } finally {
      setFbSending(false);
    }
  };

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4"
      >
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.98 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="w-full h-full sm:h-[86vh] sm:max-w-2xl bg-[#F4F8F5] dark:bg-[#0B141A] sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-[#222D34] flex flex-col overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label={roleMeta.guideTitle}
        >
          {/* Header */}
          <div className="pt-safe px-3 sm:px-4 py-3 bg-[#007A33] dark:bg-[#202C33] text-white flex items-center justify-between gap-2 shrink-0 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back to settings"
                className="p-2 -ml-1 rounded-full hover:bg-white/10 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h2 className="font-display text-sm sm:text-base font-extrabold truncate leading-tight">
                  {roleMeta.guideTitle}
                </h2>
                <p className="text-[11px] text-emerald-100/90 flex items-center gap-1 truncate">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  <span>{roleMeta.badgeLabel} · Role-Scoped Access</span>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close help center"
              className="p-2 rounded-full hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Tabs */}
          <div className="grid grid-cols-3 bg-white dark:bg-[#111B21] border-b border-slate-200 dark:border-[#222D34] shrink-0">
            <button
              type="button"
              onClick={() => setTab('ai')}
              className={`min-h-[44px] text-xs font-bold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'ai'
                  ? 'border-[#087A45] dark:border-[#00A884] text-[#087A45] dark:text-[#00A884]'
                  : 'border-transparent text-slate-500 dark:text-[#8696A0]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" /> Help AI
            </button>
            <button
              type="button"
              onClick={() => setTab('guide')}
              className={`min-h-[44px] text-xs font-bold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'guide'
                  ? 'border-[#087A45] dark:border-[#00A884] text-[#087A45] dark:text-[#00A884]'
                  : 'border-transparent text-slate-500 dark:text-[#8696A0]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" /> Guide &amp; FAQs
            </button>
            <button
              type="button"
              onClick={() => setTab('feedback')}
              className={`min-h-[44px] text-xs font-bold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                tab === 'feedback'
                  ? 'border-[#087A45] dark:border-[#00A884] text-[#087A45] dark:text-[#00A884]'
                  : 'border-transparent text-slate-500 dark:text-[#8696A0]'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" /> Feedback
            </button>
          </div>

          {/* Body */}
          {tab === 'ai' && (
            <div className="flex-1 min-h-0 flex flex-col">
              <div className="px-3.5 py-2 bg-emerald-50/90 dark:bg-[#17242C] border-b border-emerald-200/70 dark:border-[#222D34] text-[11px] text-[#006B2E] dark:text-emerald-300 shrink-0">
                <span className="font-bold">Scope ({roleMeta.badgeLabel}):</span>{' '}
                {roleMeta.allowedScopeSummary}
              </div>

              <div className="flex-1 overflow-y-auto scroll-smooth-touch p-3.5 space-y-3">
                {aiMessages.length === 0 ? (
                  <div className="py-5 space-y-4 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-[#E6F4EC] dark:bg-[#005C4B]/40 text-[#087A45] dark:text-[#00A884] flex items-center justify-center mx-auto">
                      <HelpCircle className="w-6 h-6" />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="font-display text-sm font-extrabold text-[#0B2348] dark:text-white">
                        Ask anything about your app access
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-[#8696A0]">
                        This Help AI answers questions in English or Hausa strictly within your{' '}
                        <span className="font-semibold text-[#087A45] dark:text-[#00A884]">
                          {roleMeta.badgeLabel}
                        </span>{' '}
                        permissions.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left max-w-lg mx-auto">
                      {quickQuestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => void handleAskHelpAI(q)}
                          className="p-2.5 rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#2A3942] hover:border-[#087A45] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer text-left transition-colors"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  aiMessages.map((msg) => {
                    const isMine = msg.role === 'user';
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs shadow-2xs ${
                            isMine
                              ? 'bg-[#D9FDD3] dark:bg-[#005C4B] text-[#0B2348] dark:text-white rounded-br-sm'
                              : 'bg-white dark:bg-[#202C33] text-[#0B2348] dark:text-slate-100 rounded-bl-sm'
                          }`}
                        >
                          <div className="leading-relaxed whitespace-pre-wrap break-words">
                            <FormattedMessageText text={msg.text} />
                          </div>
                          <p className="mt-1 text-[10px] text-slate-500 dark:text-slate-400 text-right tabular-nums">
                            {formatTimeShort(msg.createdAt)}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}

                {aiThinking && (
                  <div className="flex justify-start">
                    <div className="rounded-2xl rounded-bl-sm bg-white dark:bg-[#202C33] px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-300 shadow-2xs">
                      <span className="w-3.5 h-3.5 rounded-full zacast-ai-ring animate-spin" />
                      <span>Checking {roleMeta.badgeLabel}...</span>
                    </div>
                  </div>
                )}
                <div ref={aiBottomRef} />
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleAskHelpAI();
                }}
                className="p-2.5 pb-safe bg-white dark:bg-[#111B21] border-t border-slate-200 dark:border-[#222D34] flex items-center gap-2 shrink-0"
              >
                <input
                  type="text"
                  value={aiDraft}
                  onChange={(e) => setAiDraft(e.target.value)}
                  placeholder="Ask how to use any feature (English or Hausa)..."
                  className="flex-1 min-w-0 min-h-[42px] px-3.5 rounded-full bg-[#F4F6F8] dark:bg-[#2A3942] border border-slate-200 dark:border-[#2A3942] text-xs sm:text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
                />
                <button
                  type="submit"
                  disabled={aiThinking || !aiDraft.trim()}
                  aria-label="Send help question"
                  className="w-10 h-10 rounded-full bg-[#087A45] hover:bg-[#066337] disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>
            </div>
          )}

          {tab === 'guide' && (
            <div className="flex-1 overflow-y-auto scroll-smooth-touch p-3.5 sm:p-4 space-y-3 pb-safe">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={faqSearch}
                  onChange={(e) => setFaqSearch(e.target.value)}
                  placeholder={`Search ${roleMeta.badgeLabel.toLowerCase()}...`}
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#2A3942] text-xs sm:text-sm"
                />
              </div>

              {onExportPersonalData && (
                <div className="rounded-xl bg-emerald-50/80 dark:bg-[#17242C] border border-emerald-200 dark:border-emerald-900/50 p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#006B2E] dark:text-emerald-300">
                      Need a backup of your chats?
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Export all your messages and profile data anytime.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onExportPersonalData();
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-[#087A45] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export
                  </button>
                </div>
              )}

              <div className="space-y-2">
                {filteredFaqs.map((faq) => {
                  const isOpen = openFaqId === faq.id;
                  return (
                    <div
                      key={faq.id}
                      className="rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                        className="w-full px-3.5 py-3 text-left flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-[#087A45] dark:text-[#00A884]">
                            {faq.category}
                          </p>
                          <p className="text-xs sm:text-sm font-bold text-[#0B2348] dark:text-white leading-snug">
                            {faq.title}
                          </p>
                        </div>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <div className="px-3.5 pb-3.5 pt-0.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-[#222D34]">
                          {faq.answer}
                        </div>
                      )}
                    </div>
                  );
                })}
                {filteredFaqs.length === 0 && (
                  <p className="text-center text-xs text-slate-500 py-8">
                    No matching guide topics found. Try asking the Help AI tab!
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === 'feedback' && (
            <div className="flex-1 overflow-y-auto scroll-smooth-touch p-3.5 sm:p-4 space-y-4 pb-safe">
              <form
                onSubmit={(e) => void handleSubmitFeedback(e)}
                className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3.5"
              >
                <div>
                  <h3 className="text-sm font-bold text-[#0B2348] dark:text-white">
                    Share Feedback or Report an Issue
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-[#8696A0] mt-0.5">
                    Tell us what works well or any bug you noticed so we can improve the app.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Category</label>
                  <select
                    value={fbCategory}
                    onChange={(e) => setFbCategory(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs sm:text-sm"
                  >
                    {FEEDBACK_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Rating</label>
                  <div className="flex items-center gap-1.5" role="group" aria-label="Rate the app">
                    {[1, 2, 3, 4, 5].map((starVal) => (
                      <button
                        key={starVal}
                        type="button"
                        onClick={() => setFbRating(starVal)}
                        aria-label={`Rate ${starVal} out of 5 stars`}
                        className="p-1.5 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                      >
                        <Star
                          className={`w-6 h-6 ${
                            starVal <= fbRating
                              ? 'text-amber-400 fill-amber-400'
                              : 'text-slate-300 dark:text-slate-600'
                          }`}
                        />
                      </button>
                    ))}
                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300 ml-1">
                      {fbRating}/5
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Your Feedback</label>
                  <textarea
                    rows={4}
                    maxLength={1500}
                    required
                    value={fbMessage}
                    onChange={(e) => setFbMessage(e.target.value)}
                    placeholder="Describe your suggestion, problem, or experience..."
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-[#2A3942] bg-slate-50 dark:bg-[#202C33] text-xs sm:text-sm resize-none"
                  />
                </div>

                {fbStatus && (
                  <div
                    className={`rounded-xl px-3 py-2 text-xs font-medium flex items-center gap-2 ${
                      fbStatus.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-[#087A45] dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                        : 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 border border-red-200 dark:border-red-900'
                    }`}
                  >
                    {fbStatus.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                    <span>{fbStatus.text}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={fbSending}
                  className="w-full min-h-[44px] rounded-xl bg-[#087A45] hover:bg-[#066337] disabled:opacity-60 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  {fbSending ? 'Sending Feedback...' : 'Submit Feedback'}
                </button>
              </form>

              {fbHistory.length > 0 && (
                <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-2.5">
                  <h4 className="text-xs font-bold text-[#0B2348] dark:text-white">
                    Your Recent Feedback ({fbHistory.length})
                  </h4>
                  <div className="space-y-2">
                    {fbHistory.slice(0, 6).map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl bg-[#F4F6F8] dark:bg-[#202C33] text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#087A45] dark:text-[#00A884]">
                            {item.category} · {item.rating}/5★
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {new Date(item.created_at).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                          {item.message}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
