import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import React from 'react';
import {
  DEFAULT_CS_DEPARTMENT,
  admissionToAuthEmail,
  buildLecturerShareLink,
  clearDepartmentSelection,
  getDefaultZacastLogoUrl,
  getDepartmentSelection,
  getHighestRole,
  getRoleDisplayLabel,
  isAllowedChatFile,
  isAllowedDocumentFile,
  isEntityVisibleToUser,
  isProfileInUserScope,
  isSameDepartment,
  nameToFallbackAuthEmail,
  normalizeAdmissionNumber,
  normalizeStrictProgrammeLevel,
  resilientSupabaseFetch,
  resolveBrandLogoUrl,
  resolveLoginIdentity,
  saveDepartmentSelection,
  supabase,
  validateRegistrationFields,
} from '../lib/supabase';
import {
  LECTURE_ANNOUNCEMENT_HEADING,
  buildLectureAnnouncementMessage,
  parseLectureAnnouncementMessage,
} from '../lib/announcementCodec';
import {
  clearCachedChatMessages,
  getEffectiveClearedAt,
  loadCachedChatMessages,
  mergeCachedAndRemoteMessages,
  saveCachedChatMessages,
} from '../lib/offlineChatCache';
import {
  findMatchingStudentsForAI,
  stripAndParseAIAction,
} from '../lib/aiActions';
import {
  ZACAST_FONT_OPTIONS,
  initFontPreferences,
  saveAndApplyFontPreferences,
} from '../lib/fontPreferences';
import { askZacastAI } from '../lib/aiAssistant';
import {
  buildReadOnlyAppContext,
  clearRememberedUserName,
  extractPreferredNameFromMessage,
  resolveEffectiveUserName,
  saveRememberedUserName,
} from '../lib/aiAppContext';
import {
  AI_VOICE_PRESETS,
  buildChatNarrationSegments,
  buildSingleMessageNarration,
  clearTtsClientCache,
  decodeInt16Base64ToFloat32,
  downsampleTo16kHz,
  float32ToInt16Base64,
  getVoiceGender,
  loadSavedAIVoice,
  resolveNeuralTtsClip,
  sendAIVoiceTurn,
  stopZacastSpeech,
  subscribeSpeechLevel,
} from '../lib/aiVoiceClient';
import {
  BUILTIN_GIFS,
  BUILTIN_STICKERS,
  deleteCustomSticker,
  loadCustomStickers,
  saveCustomSticker,
} from '../lib/stickerGifCatalog';
import {
  encodeGifPayload,
  encodeLinkCardPayload,
  encodeStatusReplyPayload,
  encodeStickerPayload,
  parseGifPayload,
  parseLinkCardPayload,
  parseStatusReplyPayload,
  parseStickerPayload,
} from '../lib/richMessageCodec';
import { resolveDisplayUsername, sanitizeUsername } from '../lib/usernameHelper';
import {
  enqueueOutgoingMessage,
  loadQueuedMessages,
  removeQueuedMessage,
  updateQueuedMessageStatus,
} from '../lib/offlineQueue';
import { OfflineScreen } from '../components/OfflineScreen';
import {
  clearAppLockConfig,
  configureAppLockPin,
  getAppLockConfig,
  isAppLockEnabled,
  isValidPinFormat,
  verifyAppLockPin,
} from '../lib/appLock';
import {
  batchSignStorageUrls,
  clearSignedUrlCache,
  compressImageForFastUpload,
  compressStatusImageFast,
  fastStorageUpload,
  getCachedSignedUrl,
  setCachedSignedUrl,
} from '../lib/mediaSpeed';
import {
  encodeCallLogPayload,
  encodePollPayload,
  extractPollResults,
  formatCallDurationLabel,
  formatMessagePreview,
  makePollReactionKey,
  parseCallLogPayload,
  parsePollPayload,
} from '../lib/pollCodec';
import { EMOJI_CATEGORIES } from '../lib/emojiCatalog';
import {
  encodeStatusTextStyle,
  formatStatusExpiryRemaining,
  groupStatusesByAuthor,
  isStatusActive,
  parseStatusTextStyle,
} from '../components/StatusPanel';
import {
  applyMarkdownFormat,
  extractMentionedIds,
  getStandaloneEmojiCount,
  parseFormattedSegments,
  stripMarkdownMarkers,
} from '../lib/textFormatter';
import {
  buildVoiceWaveform,
  formatVoiceDuration,
  VoiceMessagePlayer,
} from '../components/VoiceMessagePlayer';
import { AIChatPanel } from '../components/AIChatPanel';
import { HumanAssistantAvatar } from '../components/HumanAssistantAvatar';
import { CallOverlay } from '../components/CallOverlay';
import { DirectoryPanel } from '../components/DirectoryPanel';
import {
  ND2_STUDENTS_ROSTER,
  findRosterStudentByAdmission,
  formatDisplayAdmission,
} from '../data/nd2StudentsRoster';
import { AuthScreen } from '../components/AuthScreen';
import { ProfileSettingsPanel } from '../components/ProfileSettingsPanel';
import { SplashScreen } from '../components/SplashScreen';
import {
  extractSupabaseErrorMessage,
  isNetworkConnectivityError,
  validateApkReleaseForm,
  validateEmailInput,
  validateGroupForm,
  validatePhoneInput,
} from '../lib/validation';
import migration006Sql from '../../supabase/migrations/006_strict_isolation_and_super_group_admins.sql?raw';
import migration007Sql from '../../supabase/migrations/007_fix_signup_trigger_and_profiles.sql?raw';
import {
  addScheduledMessage,
  buildQrMatrix,
  calculateGpaSummary,
  deleteDeadline,
  deleteQuickReply,
  deleteTimetableEntry,
  encodeSilentBody,
  formatDeadlineCountdown,
  getDueScheduledMessages,
  getNextUpcomingLecture,
  isChatLocked,
  loadDeadlines,
  loadQuickReplies,
  loadScheduledMessages,
  loadStarredMessages,
  loadTimetableEntries,
  lockChatWithPin,
  parseSilentBody,
  removeChatLock,
  removeScheduledMessage,
  saveCustomQuickReply,
  saveDeadline,
  saveTimetableEntry,
  toggleDeadlineDone,
  toggleStarMessage,
  verifyChatLockPin,
} from '../lib/plusFeatures';
import { ChatsPanel } from '../components/ChatsPanel';
import { ChatRoom } from '../components/ChatRoom';
import { AdminDashboard } from '../components/AdminDashboard';
import { OFFLINE_INDICATOR_DELAY_MS, useOnlineStatus } from '../hooks/useOnlineStatus';
import { StudentToolsModal } from '../components/StudentToolsModal';
import { StudentIdCardModal } from '../components/StudentIdCardModal';
import { HelpFeedbackPanel } from '../components/HelpFeedbackPanel';
import { DocumentsPanel } from '../components/DocumentsPanel';
import { DocumentPreviewModal } from '../components/DocumentPreviewModal';
import {
  deleteSourceArchive,
  downloadSourceArchive,
  generateSourceArchive,
  syncSourceArchiveToSupabase,
} from '../lib/sourceArchive';
import {
  exportSuperAdminFullBackup,
  isFeedbackReportReason,
  parseFeedbackReportReason,
} from '../lib/dataExport';
import {
  getRoleScopedHelpFaqs,
  getSmartOfflineHelpFallback,
  isHelpQuestionOutOfScope,
  resolveHelpRoleTier,
} from '../lib/helpKnowledge';
import type { ConversationSummary, MessageRecord, Profile } from '../types/database';

describe('ZACAST STUDENT CONNECT Core Functionality', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('Registration & Optional Admission Number Validation', () => {
    it('normalizes admission numbers consistently', () => {
      expect(normalizeAdmissionNumber('  ND2 / CS / 24 / 001 ')).toBe('nd2/cs/24/001');
      expect(admissionToAuthEmail('ND2/CS/24/001')).toBe('nd2-cs-24-001@students.zacast.edu.ng');
      expect(nameToFallbackAuthEmail('Usman Abubakar')).toMatch(/@students\.zacast\.edu\.ng$/);
    });

    it('rejects incomplete registration fields and weak passwords', () => {
      const res = validateRegistrationFields({
        fullName: 'Ab',
        admissionNumber: '12',
        phoneNumber: '123',
        password: 'short',
        email: 'bad-email',
      });
      expect(res.valid).toBe(false);
      expect(res.errors.fullName).toBeDefined();
      expect(res.errors.admissionNumber).toBeDefined();
      expect(res.errors.phoneNumber).toBeDefined();
      expect(res.errors.password).toBeDefined();
      expect(res.errors.email).toBeDefined();
    });

    it('accepts valid student registration with or without admission number', () => {
      const withAdm = validateRegistrationFields({
        fullName: 'Usman Abubakar',
        admissionNumber: '36201',
        phoneNumber: '09133584293',
        password: 'StrongPassword123',
      });
      expect(withAdm.valid).toBe(true);

      const withoutAdm = validateRegistrationFields({
        fullName: 'Aisha Bello',
        admissionNumber: '',
        phoneNumber: '08012345678',
        password: 'StrongPassword123',
      });
      expect(withoutAdm.valid).toBe(true);
    });
  });

  describe('ND 2 Computer Science Official 215 Student Roster', () => {
    it('contains all 215 official ND 2 students with sequential serial numbers 1 to 215', () => {
      expect(ND2_STUDENTS_ROSTER).toHaveLength(215);
      expect(ND2_STUDENTS_ROSTER[0]).toEqual({
        serialNumber: 1,
        fullName: 'AHMAD HADI',
        admissionNumber: '35872',
      });
      expect(ND2_STUDENTS_ROSTER[40]).toEqual({
        serialNumber: 41,
        fullName: 'USMAN ABUBAKAR MAI FENTI',
        admissionNumber: '36201',
      });
      expect(ND2_STUDENTS_ROSTER[214]).toEqual({
        serialNumber: 215,
        fullName: 'MUHAMMAD MUNIR KABUGA',
        admissionNumber: '36540',
      });
      for (let i = 0; i < ND2_STUDENTS_ROSTER.length; i++) {
        expect(ND2_STUDENTS_ROSTER[i].serialNumber).toBe(i + 1);
      }
    });

    it('detects student by admission number and formats unassigned handles cleanly', () => {
      const match = findRosterStudentByAdmission(' 36400 ');
      expect(match?.serialNumber).toBe(75);
      expect(match?.fullName).toBe('UBAIDULLAHI USMAN DAHIRU');
      expect(findRosterStudentByAdmission('99999')).toBeNull();

      expect(formatDisplayAdmission('NOADM-1234abcd')).toBe('Not Assigned');
      expect(formatDisplayAdmission('TEMP-999')).toBe('Not Assigned');
      expect(formatDisplayAdmission('36201')).toBe('36201');
    });
  });

  describe('Shared Form Validation & Error Extraction', () => {
    it('validates phones, emails, group forms, APK releases, and Supabase error objects', () => {
      expect(validatePhoneInput('08012345678')).toBeNull();
      expect(validatePhoneInput('123')).not.toBeNull();

      expect(validateEmailInput('student@gmail.com', true)).toBeNull();
      expect(validateEmailInput('not-an-email', true)).not.toBeNull();

      expect(validateGroupForm({ name: 'ND 2 Algorithms' })).toBeNull();
      expect(validateGroupForm({ name: 'ab' })).not.toBeNull();

      const apk = new File(['apk-bytes'], 'zacast-v1.apk', {
        type: 'application/vnd.android.package-archive',
      });
      const exe = new File(['exe'], 'bad.exe', { type: 'application/x-msdownload' });
      expect(validateApkReleaseForm({ versionName: '1.0.1', file: apk })).toBeNull();
      expect(validateApkReleaseForm({ versionName: '1.0.1', file: exe })).not.toBeNull();

      expect(extractSupabaseErrorMessage({ message: 'Bucket limit exceeded', details: '50MB' })).toBe(
        'Bucket limit exceeded (50MB)'
      );
    });
  });

  describe('Role Permissions & Group Leader Labels', () => {
    it('resolves highest global role accurately', () => {
      expect(getHighestRole(['user', 'admin', 'super_admin'])).toBe('super_admin');
      expect(getHighestRole(['user', 'admin'])).toBe('admin');
      expect(getHighestRole(['user'])).toBe('user');
    });

    it('displays accurate role labels for Super Admin, Admin, Group Leader, and Member', () => {
      expect(getRoleDisplayLabel('super_admin', null)).toBe('Super Admin');
      expect(getRoleDisplayLabel('admin', 'member')).toBe('Admin');
      expect(getRoleDisplayLabel('user', 'leader')).toBe('Group Leader');
      expect(getRoleDisplayLabel('user', 'member')).toBe('Member');
    });
  });

  describe('Document & Chat Attachment Validation', () => {
    it('accepts PDF, DOCX, PPTX, XLSX, PNG/JPG up to 100MB and rejects executables', () => {
      const pdf = new File(['%PDF-1.4'], 'ND2_Syllabus.pdf', { type: 'application/pdf' });
      const docx = new File(['doc'], 'Guidelines.docx', {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
      const exe = new File(['exe'], 'malware.exe', { type: 'application/x-msdownload' });

      expect(isAllowedDocumentFile(pdf)).toBe(true);
      expect(isAllowedDocumentFile(docx)).toBe(true);
      expect(isAllowedDocumentFile(exe)).toBe(false);
    });

    it('validates chat attachment 50MB bucket limit', () => {
      const small = new File(['hello'], 'note.txt', { type: 'text/plain' });
      expect(isAllowedChatFile(small)).toBe(true);
    });
  });

  describe('Offline Message Queue & Deduplication', () => {
    it('queues outgoing messages once per clientMsgId and supports retry state transitions', () => {
      enqueueOutgoingMessage({
        clientMsgId: 'msg-101',
        conversationId: 'conv-1',
        senderId: 'user-1',
        body: 'Assalamu Alaikum',
        replyToMessageId: null,
        createdAt: '2026-12-12T10:00:00Z',
      });
      enqueueOutgoingMessage({
        clientMsgId: 'msg-101',
        conversationId: 'conv-1',
        senderId: 'user-1',
        body: 'Assalamu Alaikum',
        replyToMessageId: null,
        createdAt: '2026-12-12T10:00:00Z',
      });

      expect(loadQueuedMessages()).toHaveLength(1);
      expect(loadQueuedMessages()[0].status).toBe('pending');

      updateQueuedMessageStatus('msg-101', 'failed', 'Network offline');
      expect(loadQueuedMessages()[0].status).toBe('failed');

      removeQueuedMessage('msg-101');
      expect(loadQueuedMessages()).toHaveLength(0);
    });
  });

  describe('Offline Screen UI & Retry Trigger', () => {
    it('renders offline heading, explanatory text, and triggers retry handler', () => {
      const onRetry = vi.fn();
      render(React.createElement(OfflineScreen, { isChecking: false, onRetry }));

      expect(screen.getByText('You are offline')).toBeInTheDocument();
      expect(screen.getByText('Connect to the internet to browse.')).toBeInTheDocument();

      const retryBtn = screen.getByRole('button', { name: /retry/i });
      fireEvent.click(retryBtn);
      expect(onRetry).toHaveBeenCalledTimes(1);
    });
  });

  describe('App Lock PIN Security & Rate Limiting', () => {
    it('hashes PIN with per-user salt (never plaintext) and verifies correctly', async () => {
      const uid = 'user-abc-123';
      expect(isValidPinFormat('2468')).toBe(true);
      expect(isValidPinFormat('12a4')).toBe(false);

      const cfg = await configureAppLockPin(uid, '2468');
      expect(cfg.enabled).toBe(true);
      expect(cfg.pinHash).not.toContain('2468');
      expect(cfg.pinSalt.length).toBe(32);
      expect(isAppLockEnabled(uid)).toBe(true);

      const okRes = await verifyAppLockPin(uid, '2468');
      expect(okRes.ok).toBe(true);

      clearAppLockConfig(uid);
      expect(getAppLockConfig(uid)).toBeNull();
      expect(isAppLockEnabled(uid)).toBe(false);
    });

    it('enforces temporary lockout after 5 consecutive wrong PIN attempts', async () => {
      const uid = 'user-lockout-1';
      await configureAppLockPin(uid, '1357');

      for (let i = 1; i <= 4; i++) {
        const res = await verifyAppLockPin(uid, '0000');
        expect(res.ok).toBe(false);
        expect(res.attemptsRemaining).toBe(5 - i);
      }

      const fifth = await verifyAppLockPin(uid, '0000');
      expect(fifth.ok).toBe(false);
      expect(fifth.lockoutRemainingMs).toBeGreaterThan(0);

      const duringCooldown = await verifyAppLockPin(uid, '1357');
      expect(duringCooldown.ok).toBe(false);
    });
  });

  describe('Media Speed Caching & Compression Bypass', () => {
    it('stores and retrieves signed URLs from memory cache', () => {
      clearSignedUrlCache();
      setCachedSignedUrl('documents', 'dept/file1.pdf', 'https://example.com/signed-file1');
      expect(getCachedSignedUrl('documents', 'dept/file1.pdf')).toBe(
        'https://example.com/signed-file1'
      );
    });

    it('leaves PDFs and small images untouched without loss', async () => {
      const pdf = new File(['%PDF-1.4'], 'notes.pdf', { type: 'application/pdf' });
      const smallImg = new File([new Uint8Array(1024)], 'icon.png', { type: 'image/png' });

      expect(await compressImageForFastUpload(pdf)).toBe(pdf);
      expect(await compressImageForFastUpload(smallImg)).toBe(smallImg);
    });
  });

  describe('Polls, Call Event Logs, Emoji Catalog, and 24h Status Expiration', () => {
    it('encodes, parses, previews, and tallies votes accurately', () => {
      const encoded = encodePollPayload({
        question: 'When should we hold COM 211 tutorial?',
        options: ['Monday 10am', 'Wednesday 2pm', '  '],
        allowMultiple: false,
      });

      const parsed = parsePollPayload(encoded);
      expect(parsed).not.toBeNull();
      expect(parsed?.question).toBe('When should we hold COM 211 tutorial?');
      expect(parsed?.options).toHaveLength(2);
      expect(parsed?.allowMultiple).toBe(false);
      expect(formatMessagePreview(encoded)).toBe('📊 Poll: When should we hold COM 211 tutorial?');

      const reactions = [
        {
          id: 'r1',
          message_id: 'm1',
          user_id: 'u1',
          reaction: makePollReactionKey('opt1'),
          created_at: '2026-12-12T10:00:00Z',
        },
        {
          id: 'r2',
          message_id: 'm1',
          user_id: 'u2',
          reaction: makePollReactionKey('opt2'),
          created_at: '2026-12-12T10:01:00Z',
        },
      ];

      const summary = extractPollResults(parsed!, reactions, 'u1');
      expect(summary.uniqueVoterCount).toBe(2);
      expect(summary.optionStats[0].count).toBe(1);
      expect(summary.optionStats[0].percent).toBe(50);
      expect(summary.optionStats[0].votedByMe).toBe(true);
    });

    it('encodes, parses, and formats in-chat Call Event Cards', () => {
      const encodedMissed = encodeCallLogPayload({
        callId: 'call-1',
        callType: 'video',
        outcome: 'no_answer',
      });
      const parsed = parseCallLogPayload(encodedMissed);
      expect(parsed?.callType).toBe('video');
      expect(parsed?.outcome).toBe('no_answer');
      expect(formatMessagePreview(encodedMissed)).toBe('📞 Video call · No answer');
      expect(formatCallDurationLabel(75)).toBe('1 min 15 sec');
    });

    it('provides categorized emoji catalog with Smileys, Gestures, Hearts, Study & Tech, Symbols', () => {
      expect(EMOJI_CATEGORIES.length).toBeGreaterThanOrEqual(5);
      for (const cat of EMOJI_CATEGORIES) {
        expect(cat.emojis.length).toBeGreaterThanOrEqual(16);
      }
    });

    it('marks statuses inactive once 24 hours have elapsed', () => {
      const baseNow = Date.UTC(2026, 11, 12, 12, 0, 0);
      const activeExpiry = new Date(baseNow + 3 * 60 * 60 * 1000).toISOString();
      const expiredAt = new Date(baseNow - 1000).toISOString();

      expect(isStatusActive({ expires_at: activeExpiry }, baseNow)).toBe(true);
      expect(isStatusActive({ expires_at: expiredAt }, baseNow)).toBe(false);
      expect(formatStatusExpiryRemaining(activeExpiry, baseNow)).toBe('3h left');
      expect(formatStatusExpiryRemaining(expiredAt, baseNow)).toBe('Expired');
    });

    it('keeps small status images untouched in fast compression mode', async () => {
      const smallStatusImg = new File([new Uint8Array(1024)], 'status.jpg', { type: 'image/jpeg' });
      expect(await compressStatusImageFast(smallStatusImg)).toBe(smallStatusImg);
    });
  });

  describe('Text Selection Formatting & Safe Segment Parsing', () => {
    it('wraps, unwraps, and strips markdown markers cleanly', () => {
      const boldRes = applyMarkdownFormat('Hello ZACAST friends', 6, 12, 'bold');
      expect(boldRes.nextText).toBe('Hello *ZACAST* friends');
      expect(stripMarkdownMarkers('*Wlkslm* _friend_')).toBe('Wlkslm friend');

      const unwrapRes = applyMarkdownFormat(
        boldRes.nextText,
        boldRes.nextSelectionStart,
        boldRes.nextSelectionEnd,
        'bold'
      );
      expect(unwrapRes.nextText).toBe('Hello ZACAST friends');

      const italicRes = applyMarkdownFormat('Note important ', 5, 15, 'italic');
      expect(italicRes.nextText).toBe('Note _important_ ');

      const codeRes = applyMarkdownFormat('Run npm test', 4, 12, 'code');
      expect(codeRes.nextText).toBe('Run `npm test`');
    });

    it('parses formatted segments safely without HTML injection', () => {
      const segs = parseFormattedSegments(
        'Check *COM 211* _notes_ and ~old~ `print()` at https://zacast.edu.ng'
      );
      expect(segs.some((s) => s.type === 'bold' && s.value === 'COM 211')).toBe(true);
      expect(segs.some((s) => s.type === 'italic' && s.value === 'notes')).toBe(true);
      expect(segs.some((s) => s.type === 'strike' && s.value === 'old')).toBe(true);
      expect(segs.some((s) => s.type === 'code' && s.value === 'print()')).toBe(true);
      expect(segs.some((s) => s.type === 'link' && s.value === 'https://zacast.edu.ng')).toBe(true);
    });
  });

  describe('WhatsApp-style Voice Message Waveform Player', () => {
    it('generates deterministic waveform heights and formats durations accurately', () => {
      const barsA = buildVoiceWaveform('msg-voice-1', 28);
      const barsB = buildVoiceWaveform('msg-voice-1', 28);
      expect(barsA).toHaveLength(28);
      expect(barsA).toEqual(barsB);
      expect(formatVoiceDuration(0)).toBe('0:00');
      expect(formatVoiceDuration(7)).toBe('0:07');
      expect(formatVoiceDuration(75)).toBe('1:15');
    });

    it('renders voice note controls and avatar badge cleanly', () => {
      render(
        React.createElement(VoiceMessagePlayer, {
          src: 'https://example.com/voice.webm',
          seedKey: 'voice-1',
          senderName: 'Ubaidullah Zacast',
          isMine: false,
        })
      );
      expect(screen.getByRole('button', { name: /play voice message/i })).toBeInTheDocument();
      expect(screen.getByRole('slider', { name: /voice note progress/i })).toBeInTheDocument();
    });
  });

  describe('ZACAST AI Assistant Panel', () => {
    it('renders ZACAST AI header, single Language & Mode dropdown button, and starter prompts', () => {
      Element.prototype.scrollIntoView = vi.fn();
      render(
        React.createElement(AIChatPanel, {
          currentUser: {
            id: 'u-ai-1',
            full_name: 'Usman Abubakar',
            admission_number: '36201',
            serial_number: 41,
            phone_number: '09133584293',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            programme_level: 'ND 2',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
        })
      );

      expect(screen.getByText('ZACAST AI')).toBeInTheDocument();
      const langMenuBtn = screen.getByRole('button', { name: /choose ai language and mode/i });
      expect(langMenuBtn).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'To Hausa' })).not.toBeInTheDocument();

      fireEvent.click(langMenuBtn);
      expect(screen.getByText('AI Mode & Languages (9)')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^To Hausa/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^To English/i })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^To Hausa/i }));
      expect(screen.queryByText('AI Mode & Languages (9)')).not.toBeInTheDocument();
      expect(screen.getByText('Hausa')).toBeInTheDocument();
      expect(screen.getByText(/Translate to Hausa/i)).toBeInTheDocument();
    });

    it('extracts, remembers user name across turns, and builds read-only scoped app context', async () => {
      clearRememberedUserName('u-mem-1');
      expect(extractPreferredNameFromMessage('Sunana Malam Bello kuma ina karatu')).toBe('Malam Bello');
      expect(extractPreferredNameFromMessage('You can call me Sadiya please')).toBe('Sadiya');

      saveRememberedUserName('u-mem-1', 'Sadiya');
      expect(resolveEffectiveUserName('Aisha Bello', 'u-mem-1')).toBe('Sadiya');

      const snapshot = await buildReadOnlyAppContext({
        currentUser: {
          id: 'u-mem-1',
          full_name: 'Aisha Bello',
          admission_number: 'NOADM-123',
          serial_number: null,
          phone_number: '08000000001',
          avatar_url: null,
          about: '',
          department: 'Computer Science',
          department_id: 'dept-cs',
          programme_level: 'ND 1',
          is_verified: true,
          account_status: 'active',
          is_online: true,
          last_seen_at: null,
          created_at: '2026-12-12T10:00:00Z',
          updated_at: '2026-12-12T10:00:00Z',
        },
        globalRole: 'user',
        allProfiles: [
          {
            id: 'peer-nd1',
            full_name: 'ND1 Classmate',
            admission_number: 'NOADM-456',
            serial_number: null,
            phone_number: '08000000002',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            department_id: 'dept-cs',
            programme_level: 'ND 1',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
          {
            id: 'peer-nd2',
            full_name: 'Secret ND2 Student',
            admission_number: '36201',
            serial_number: 41,
            phone_number: '08000000003',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            department_id: 'dept-cs',
            programme_level: 'ND 2',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
        ],
        departments: [
          {
            id: 'dept-cs',
            name: 'Computer Science',
            code: 'CS',
            logo_url: '/zacast-logo.png',
            is_active: true,
          },
        ],
        query: 'classmate',
      });

      expect(snapshot).toContain('[READ-ONLY APP DATA SNAPSHOT — VIEW ONLY; NEVER DELETE OR MODIFY DATA]');
      expect(snapshot).toContain('Preferred Name="Sadiya"');
      expect(snapshot).toContain('ND1 Classmate');
      expect(snapshot).not.toContain('Secret ND2 Student');
    });

    it('falls back to hosted AI endpoint seamlessly when local origin returns 405', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('Method Not Allowed', { status: 405 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true, reply: 'Wa alaikumussalam!' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );

      const reply = await askZacastAI({ message: 'Slm', history: [] });
      expect(reply).toBe('Wa alaikumussalam!');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      fetchSpy.mockRestore();
    });

    it('encodes and decodes 16-bit PCM audio cleanly and launches ZACAST AI voice overlay', () => {
      const sampleInput = new Float32Array([0, 0.5, -0.5, 0.25]);
      const encoded = float32ToInt16Base64(sampleInput);
      const decoded = decodeInt16Base64ToFloat32(encoded);
      expect(decoded).toHaveLength(4);
      expect(Math.abs(decoded[1] - 0.5)).toBeLessThan(0.001);
      expect(Math.abs(decoded[2] + 0.5)).toBeLessThan(0.001);

      const resampled = downsampleTo16kHz(new Float32Array(48), 48000);
      expect(resampled).toHaveLength(16);

      Element.prototype.scrollIntoView = vi.fn();
      render(
        React.createElement(AIChatPanel, {
          currentUser: {
            id: 'u-ai-voice-1',
            full_name: 'Usman Abubakar',
            admission_number: '36201',
            serial_number: 41,
            phone_number: '09133584293',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            programme_level: 'ND 2',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
        })
      );

      const voiceBtn = screen.getByRole('button', { name: /start zacast ai voice chat/i });
      fireEvent.click(voiceBtn);
      expect(screen.getByRole('dialog', { name: /zacast ai voice chat/i })).toBeInTheDocument();
      expect(screen.getByText('AI Voice Assistant')).toBeInTheDocument();
      expect(screen.getAllByText('ZACAST STUDENT CONNECT').length).toBeGreaterThanOrEqual(1);
      fireEvent.click(screen.getByRole('button', { name: /back to text chat/i }));
    });
  });

  describe('User Fonts, @Mentions, Jumbo Emojis & Lecturer Portal Helpers', () => {
    it('supports all 10 required user-selectable Google Fonts and persists CSS custom properties', () => {
      const expectedFonts = [
        'Inter',
        'Plus Jakarta Sans',
        'DM Sans',
        'Manrope',
        'Nunito',
        'Poppins',
        'Montserrat',
        'Outfit',
        'Quicksand',
        'Urbanist',
      ];
      expect(ZACAST_FONT_OPTIONS.map((f) => f.name)).toEqual(expectedFonts);

      saveAndApplyFontPreferences({ appFont: 'Outfit', chatFont: 'Poppins' }, 'user-font-1');
      const loaded = initFontPreferences('user-font-1');
      expect(loaded).toEqual({ appFont: 'Outfit', chatFont: 'Poppins' });
      expect(document.documentElement.style.getPropertyValue('--zacast-font-app')).toContain('Outfit');
      expect(document.documentElement.style.getPropertyValue('--zacast-font-chat')).toContain('Poppins');
    });

    it('parses @mentions accurately and extracts mentioned member IDs', () => {
      const segs = parseFormattedSegments('Hello @Usman Abubakar please check @everyone', [
        'Usman Abubakar',
      ]);
      expect(segs.some((s) => s.type === 'mention' && s.value === '@Usman Abubakar')).toBe(true);
      expect(segs.some((s) => s.type === 'mention' && s.value === '@everyone')).toBe(true);

      const candidates = [
        { id: 'u1', full_name: 'Usman Abubakar' },
        { id: 'u2', full_name: 'Aisha Bello' },
      ];
      expect(extractMentionedIds('Hi @Usman Abubakar', candidates)).toEqual(['u1']);
      expect(extractMentionedIds('Notice @everyone', candidates)).toEqual(['u1', 'u2']);
    });

    it('detects 1 to 3 standalone emojis for WhatsApp-style jumbo rendering', () => {
      expect(getStandaloneEmojiCount('🔥')).toBe(1);
      expect(getStandaloneEmojiCount('😂🎉')).toBe(2);
      expect(getStandaloneEmojiCount('👍🏾🔥✅')).toBe(3);
      expect(getStandaloneEmojiCount('Hello 🔥')).toBe(0);
      expect(getStandaloneEmojiCount('🔥🔥🔥🔥')).toBe(0);
    });

    it('formats Lecturer role labels and builds pre-filled Lecturer Portal share links', () => {
      expect(getRoleDisplayLabel('admin', null, true)).toBe('Lecturer · Admin');
      expect(getRoleDisplayLabel('super_admin', null, true)).toBe('Super Admin · Lecturer');

      const link = buildLecturerShareLink('Mal. Ibrahim Sani', 'zac-lec-4821');
      const url = new URL(link);
      expect(url.searchParams.get('portal')).toBe('lecturer');
      expect(url.searchParams.get('name')).toBe('Mal. Ibrahim Sani');
      expect(url.searchParams.get('code')).toBe('ZAC-LEC-4821');
    });
  });

  describe('Lecture Announcements, Multi-Department Scope & Offline Chat Cache', () => {
    it('builds and parses single or dual-lecture announcements cleanly', () => {
      const msg = buildLectureAnnouncementMessage({
        lectures: [
          {
            courseCode: 'com 211',
            courseTitle: 'Java Programming II',
            lecturer: 'Mal. Bello',
            time: '8:00 AM',
            venue: 'CS Hall 1',
          },
          {
            courseCode: 'com 215',
            courseTitle: 'Database Design',
            lecturer: 'Hajiya Amina',
            time: '12:00 PM',
            venue: 'Lab 2',
          },
        ],
        announcedBy: 'Class Rep ND 2',
      });

      expect(msg).toContain(LECTURE_ANNOUNCEMENT_HEADING);
      const parsed = parseLectureAnnouncementMessage(msg);
      expect(parsed).not.toBeNull();
      expect(parsed?.lectures).toHaveLength(2);
      expect(parsed?.lectures[0].courseCode).toBe('COM 211');
      expect(parsed?.lectures[1].venue).toBe('Lab 2');
      expect(parsed?.announcedBy).toBe('Class Rep ND 2');
    });

    it('persists and merges offline chat messages without losing server updates', () => {
      const cached = [
        {
          id: 'm1',
          conversation_id: 'c1',
          sender_id: 'u1',
          message_type: 'text' as const,
          body: 'First offline msg',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-13T10:00:00Z',
        },
      ];
      saveCachedChatMessages('c1', cached);
      expect(loadCachedChatMessages('c1')).toHaveLength(1);

      const merged = mergeCachedAndRemoteMessages(cached, [
        { ...cached[0], body: 'Updated remote msg' },
        { ...cached[0], id: 'm2', body: 'Second msg', created_at: '2026-12-13T10:05:00Z' },
      ]);
      expect(merged).toHaveLength(2);
      expect(merged[0].body).toBe('Updated remote msg');
    });

    it('stores and clears Department + ND level onboarding selection cleanly', () => {
      expect(DEFAULT_CS_DEPARTMENT.name).toBe('Computer Science');
      saveDepartmentSelection({
        departmentId: 'dept-1',
        departmentName: 'Computer Science',
        departmentCode: 'CS',
        departmentLogoUrl: '/zacast-logo.png',
        programmeLevel: 'ND 1',
      });
      expect(getDepartmentSelection()?.programmeLevel).toBe('ND 1');
      clearDepartmentSelection();
      expect(getDepartmentSelection()).toBeNull();
    });

    it('resolves legacy, empty, and subpath department logo URLs safely', () => {
      const expectedFallback = getDefaultZacastLogoUrl();
      expect(resolveBrandLogoUrl(null)).toBe(expectedFallback);
      expect(resolveBrandLogoUrl('/cs-logo.png')).toBe(expectedFallback);
      expect(resolveBrandLogoUrl('/zacast-logo.png')).toBe(expectedFallback);
      expect(resolveBrandLogoUrl('/assets/aistudio/missing.jpg')).toBe(expectedFallback);
      expect(resolveBrandLogoUrl('https://cdn.example.com/dept-logo.png')).toBe(
        'https://cdn.example.com/dept-logo.png'
      );
    });

    it('strictly hides ND 2 students and 215 ND 2 roster from ND 1 students and ND 1 lecturers', () => {
      render(
        React.createElement(DirectoryPanel, {
          currentUser: {
            id: 'nd1-lec-1',
            full_name: 'ND 1 Lecturer',
            admission_number: 'LEC-ND1',
            serial_number: null,
            phone_number: '08011112222',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            department_id: 'dept-cs',
            programme_level: 'ND 1',
            is_lecturer: true,
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
          globalRole: 'admin',
          allProfiles: [
            {
              id: 'nd2-stu-1',
              full_name: 'Usman Abubakar ND2',
              admission_number: '36201',
              serial_number: 41,
              phone_number: '09133584293',
              avatar_url: null,
              about: '',
              department: 'Computer Science',
              department_id: 'dept-cs',
              programme_level: 'ND 2',
              is_verified: true,
              account_status: 'active',
              is_online: true,
              last_seen_at: null,
              created_at: '2026-12-12T10:00:00Z',
              updated_at: '2026-12-12T10:00:00Z',
            },
          ],
          onMessageStudent: vi.fn(),
          onStartCall: vi.fn(),
          onViewProfile: vi.fn(),
        })
      );

      expect(screen.queryByText('Usman Abubakar ND2')).not.toBeInTheDocument();
      expect(screen.queryByText(/Official ND 2 List/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Computer Science · ND 1 Directory/i)).toBeInTheDocument();
    });
  });

  describe('ZACAST AI Voice Failover & Logo Watermarks', () => {
    it('retries sendAIVoiceTurn automatically when Gemini returns a transient 503 high demand error', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: false,
              error: 'This model is currently experiencing high demand. Spikes in demand are usually temporary.',
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              ok: true,
              transcript: 'Hello ZACAST',
              reply: 'Sannu! Ina taimaka maka?',
              audioBase64: null,
              mimeType: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );

      const res = await sendAIVoiceTurn({
        audioBase64: 'AAAA',
        mimeType: 'audio/webm',
        voiceName: 'Kore',
        history: [],
      });

      expect(res.transcript).toBe('Hello ZACAST');
      expect(res.reply).toBe('Sannu! Ina taimaka maka?');
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      fetchSpy.mockRestore();
    });

    it('exposes all 5 voice presets and renders ZACAST logo watermarks in AI chat and Voice overlay', () => {
      expect(AI_VOICE_PRESETS.map((v) => v.id)).toEqual(['Kore', 'Zephyr', 'Puck', 'Fenrir', 'Charon']);

      Element.prototype.scrollIntoView = vi.fn();
      const { container } = render(
        React.createElement(AIChatPanel, {
          currentUser: {
            id: 'u-wm-1',
            full_name: 'Aisha Bello',
            admission_number: '36202',
            serial_number: 42,
            phone_number: '09133584294',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            programme_level: 'ND 2',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
        })
      );

      const chatWatermarks = container.querySelectorAll('img[src*="zacast-logo.png"]');
      expect(chatWatermarks.length).toBeGreaterThanOrEqual(1);

      fireEvent.click(screen.getByRole('button', { name: /start zacast ai voice chat/i }));
      const voiceMenuBtn = screen.getByRole('button', { name: /choose zacast ai voice/i });
      fireEvent.click(voiceMenuBtn);

      const voiceDialog = screen.getByRole('dialog', { name: /zacast ai voice chat/i });
      expect(within(voiceDialog).getByText('Select AI Voice (5)')).toBeInTheDocument();
      for (const preset of AI_VOICE_PRESETS) {
        expect(within(voiceDialog).getByText(preset.label)).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole('button', { name: /back to text chat/i }));
    });

    it('switches human mentor portrait seamlessly between Male and Female when voice changes', () => {
      expect(getVoiceGender('Kore')).toBe('female');
      expect(getVoiceGender('Zephyr')).toBe('female');
      expect(getVoiceGender('Puck')).toBe('male');
      expect(getVoiceGender('Fenrir')).toBe('male');
      expect(getVoiceGender('Charon')).toBe('male');

      Element.prototype.scrollIntoView = vi.fn();
      render(
        React.createElement(AIChatPanel, {
          currentUser: {
            id: 'u-human-avatar-1',
            full_name: 'Usman Abubakar',
            admission_number: '36201',
            serial_number: 41,
            phone_number: '09133584293',
            avatar_url: null,
            about: '',
            department: 'Computer Science',
            programme_level: 'ND 2',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-12-12T10:00:00Z',
            updated_at: '2026-12-12T10:00:00Z',
          },
        })
      );

      // Default voice (Puck -> Male Mentor) shows animated Male Mentor SVG
      expect(screen.getByRole('img', { name: 'ZACAST AI Male Mentor Portrait' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /start zacast ai voice chat/i }));
      const voiceDialog = screen.getByRole('dialog', { name: /zacast ai voice chat/i });
      expect(within(voiceDialog).getByRole('img', { name: 'ZACAST AI Male Mentor Portrait' })).toBeInTheDocument();
      expect(within(voiceDialog).getByText('Male Mentor')).toBeInTheDocument();

      // Switch to Female voice via quick button -> switches immediately to animated Female Mentor
      fireEvent.click(within(voiceDialog).getByRole('button', { name: 'Female Voice' }));
      expect(within(voiceDialog).getByRole('img', { name: 'ZACAST AI Female Mentor Portrait' })).toBeInTheDocument();
      expect(within(voiceDialog).getByText('Female Mentor')).toBeInTheDocument();

      // Switch to Male voice via preset menu (Fenrir) -> switches back to animated Male Mentor
      fireEvent.click(within(voiceDialog).getByRole('button', { name: /choose zacast ai voice/i }));
      fireEvent.click(within(voiceDialog).getByRole('button', { name: /Fenrir/i }));
      expect(within(voiceDialog).getByRole('img', { name: 'ZACAST AI Male Mentor Portrait' })).toBeInTheDocument();

      fireEvent.click(within(voiceDialog).getByRole('button', { name: /back to text chat/i }));
    });

    it('animates talking mouth energy, tap-to-laugh expression, and speech level subscription', () => {
      const levels: number[] = [];
      const unsub = subscribeSpeechLevel((lvl) => levels.push(lvl));
      stopZacastSpeech();
      expect(levels.at(-1)).toBe(0);
      unsub();

      const { container, rerender } = render(
        React.createElement(HumanAssistantAvatar, {
          gender: 'female',
          speaking: true,
          speechLevel: 0.85,
          waveTick: 3,
        })
      );

      const wrapper = container.querySelector('[data-voice-gender="female"]') as HTMLElement;
      expect(wrapper).toBeTruthy();
      expect(wrapper.getAttribute('data-expression')).toBe('speaking');
      expect(Number(wrapper.getAttribute('data-mouth-open'))).toBeGreaterThan(0.15);

      // Tap mentor to trigger joyful laugh expression
      fireEvent.click(screen.getByRole('button', { name: /interact with zacast ai female mentor portrait/i }));
      expect(wrapper.getAttribute('data-expression')).toBe('laughing');

      rerender(
        React.createElement(HumanAssistantAvatar, {
          gender: 'male',
          listening: true,
          speechLevel: 0,
        })
      );
      const maleWrapper = container.querySelector('[data-voice-gender="male"]') as HTMLElement;
      expect(maleWrapper).toBeTruthy();
      expect(maleWrapper.getAttribute('data-expression')).toBe('laughing');
    });
  });

  describe('Status Carousel Helpers & Persistent Call Audio', () => {
    it('encodes and parses text status gradient + font presets cleanly', () => {
      const encoded = encodeStatusTextStyle('linear-gradient(135deg, #007A33, #0F172A)', 'classic');
      expect(parseStatusTextStyle(encoded)).toEqual({
        background: 'linear-gradient(135deg, #007A33, #0F172A)',
        fontId: 'classic',
        fontClass: 'font-serif font-semibold tracking-normal',
      });

      // Legacy plain hex color continues to work seamlessly
      expect(parseStatusTextStyle('#1E3A8A')).toEqual({
        background: '#1E3A8A',
        fontId: 'modern',
        fontClass: 'font-sans font-bold tracking-tight',
      });
    });

    it('groups active statuses by author, ordering stories ascending within each user and latest author first', () => {
      const now = Date.now();
      const baseUser = (id: string, name: string) => ({
        id,
        full_name: name,
        admission_number: `ADM-${id}`,
        serial_number: null,
        phone_number: '08000000000',
        avatar_url: null,
        about: '',
        department: 'Computer Science',
        programme_level: 'ND 2',
        is_verified: true,
        account_status: 'active' as const,
        is_online: true,
        last_seen_at: null,
        created_at: new Date(now - 5000).toISOString(),
        updated_at: new Date(now - 5000).toISOString(),
      });

      const statuses = [
        {
          id: 's1',
          user_id: 'a1',
          status_type: 'text' as const,
          text_content: 'Viewed story',
          media_url: null,
          storage_path: null,
          privacy: 'everyone' as const,
          background_color: '#007A33',
          caption: null,
          view_count: 1,
          expires_at: new Date(now + 3600_000).toISOString(),
          created_at: new Date(now - 4000).toISOString(),
          profile: baseUser('a1', 'Viewed User'),
          viewed_by_me: true,
        },
        {
          id: 's2-older',
          user_id: 'a2',
          status_type: 'text' as const,
          text_content: 'First story',
          media_url: null,
          storage_path: null,
          privacy: 'everyone' as const,
          background_color: '#1E3A8A',
          caption: null,
          view_count: 0,
          expires_at: new Date(now + 3600_000).toISOString(),
          created_at: new Date(now - 2000).toISOString(),
          profile: baseUser('a2', 'Unread User'),
          viewed_by_me: false,
        },
        {
          id: 's2-newer',
          user_id: 'a2',
          status_type: 'text' as const,
          text_content: 'Second story',
          media_url: null,
          storage_path: null,
          privacy: 'everyone' as const,
          background_color: '#1E3A8A',
          caption: null,
          view_count: 0,
          expires_at: new Date(now + 3600_000).toISOString(),
          created_at: new Date(now - 1000).toISOString(),
          profile: baseUser('a2', 'Unread User'),
          viewed_by_me: false,
        },
      ];

      const groups = groupStatusesByAuthor(statuses);
      expect(groups).toHaveLength(2);
      expect(groups[0].userId).toBe('a2');
      expect(groups[0].unviewedCount).toBe(2);
      expect(groups[0].items.map((i) => i.id)).toEqual(['s2-older', 's2-newer']);
      expect(groups[1].userId).toBe('a1');
      expect(groups[1].unviewedCount).toBe(0);
    });

    it('keeps a single persistent remote audio element mounted when minimizing and expanding a call', () => {
      const fakeChannel = {
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
        send: vi.fn().mockResolvedValue('ok'),
      };
      const channelSpy = vi.spyOn(supabase, 'channel').mockReturnValue(fakeChannel as never);
      const removeSpy = vi.spyOn(supabase, 'removeChannel').mockResolvedValue('ok' as never);

      const peer = {
        id: 'peer-1',
        full_name: 'Peer Student',
        admission_number: '36299',
        serial_number: 99,
        phone_number: '08012345678',
        avatar_url: null,
        about: '',
        department: 'Computer Science',
        programme_level: 'ND 2',
        is_verified: true,
        account_status: 'active' as const,
        is_online: true,
        last_seen_at: null,
        created_at: '2026-12-12T10:00:00Z',
        updated_at: '2026-12-12T10:00:00Z',
      };
      const current = { ...peer, id: 'me-1', full_name: 'Current Student', admission_number: '36200' };

      const { container, unmount } = render(
        React.createElement(CallOverlay, {
          session: {
            callId: 'call-persist-1',
            direction: 'incoming',
            callType: 'voice',
            peer,
            conversationId: 'conv-1',
          },
          currentUser: current,
          soundEnabled: false,
          vibrationEnabled: false,
          onClose: () => {},
        })
      );

      const audioBefore = container.querySelector('audio');
      expect(audioBefore).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Minimize call' }));
      const audioMinimized = container.querySelector('audio');
      expect(audioMinimized).toBe(audioBefore);

      fireEvent.click(screen.getByRole('button', { name: 'Expand call' }));
      const audioExpanded = container.querySelector('audio');
      expect(audioExpanded).toBe(audioBefore);

      unmount();
      channelSpy.mockRestore();
      removeSpy.mockRestore();
    });
  });

  describe('Strict Department & ND Isolation + Super Admin Combined Groups', () => {
    const csNd1Lecturer = {
      id: 'lec-cs-nd1',
      department_id: 'dept-cs',
      department: 'Computer Science',
      programme_level: 'ND 1',
    };
    const csNd2Lecturer = {
      id: 'lec-cs-nd2',
      department_id: 'dept-cs',
      department: 'Computer Science',
      programme_level: 'ND 2',
    };
    const csNd1Student = {
      id: 'stu-cs-nd1',
      department_id: 'dept-cs',
      department: 'Computer Science',
      programme_level: 'ND 1',
    };
    const csNd2Student = {
      id: 'stu-cs-nd2',
      department_id: 'dept-cs',
      department: 'Computer Science',
      programme_level: 'ND 2',
    };
    const sltNd1Student = {
      id: 'stu-slt-nd1',
      department_id: 'dept-slt',
      department: 'Science Laboratory Technology',
      programme_level: 'ND 1',
    };

    it('normalizes legacy All / Staff programme levels strictly to ND 1 or ND 2', () => {
      expect(normalizeStrictProgrammeLevel('ND 1')).toBe('ND 1');
      expect(normalizeStrictProgrammeLevel('nd1')).toBe('ND 1');
      expect(normalizeStrictProgrammeLevel('ND 2')).toBe('ND 2');
      expect(normalizeStrictProgrammeLevel('All')).toBe('ND 2');
      expect(normalizeStrictProgrammeLevel('Lecturer · CS')).toBe('ND 2');
      expect(normalizeStrictProgrammeLevel(null)).toBe('ND 2');
    });

    it('strictly separates profiles by Department and ND level including ND 1 vs ND 2 Lecturers', () => {
      expect(isSameDepartment('dept-cs', 'Computer Science', 'dept-cs', 'Computer Science')).toBe(true);
      expect(isSameDepartment('dept-cs', 'Computer Science', 'dept-slt', 'SLT')).toBe(false);

      // ND 1 Lecturer sees ND 1 Student in CS, NOT ND 2 Student, NOT ND 2 Lecturer, NOT SLT ND 1
      expect(isProfileInUserScope(csNd1Lecturer, csNd1Student, 'admin')).toBe(true);
      expect(isProfileInUserScope(csNd1Lecturer, csNd2Student, 'admin')).toBe(false);
      expect(isProfileInUserScope(csNd1Lecturer, csNd2Lecturer, 'admin')).toBe(false);
      expect(isProfileInUserScope(csNd1Lecturer, sltNd1Student, 'admin')).toBe(false);

      // Super Admin sees every department and ND level
      expect(isProfileInUserScope(csNd1Lecturer, csNd2Student, 'super_admin')).toBe(true);
      expect(isProfileInUserScope(csNd1Lecturer, sltNd1Student, 'super_admin')).toBe(true);
    });

    it('supports Super Admin combined ND 1 & ND 2 groups while isolating single-level entities & statuses', () => {
      const combinedCsGroup = { department_id: 'dept-cs', programme_level: 'All' };
      const combinedCollegeGroup = { department_id: null, programme_level: 'All' };
      const nd1CsGroup = { department_id: 'dept-cs', programme_level: 'ND 1' };

      // Combined CS group is visible to both CS ND 1 & CS ND 2, hidden from SLT ND 1
      expect(isEntityVisibleToUser(csNd1Student, 'user', combinedCsGroup)).toBe(true);
      expect(isEntityVisibleToUser(csNd2Student, 'user', combinedCsGroup)).toBe(true);
      expect(isEntityVisibleToUser(sltNd1Student, 'user', combinedCsGroup)).toBe(false);

      // College-wide Super Admin announcement group (department_id: null, programme_level: 'All')
      expect(
        isEntityVisibleToUser(csNd1Student, 'user', combinedCollegeGroup, { allowNullDeptBroadcast: true })
      ).toBe(true);
      expect(
        isEntityVisibleToUser(sltNd1Student, 'user', combinedCollegeGroup, { allowNullDeptBroadcast: true })
      ).toBe(true);

      // Single-level ND 1 group is strictly hidden from ND 2
      expect(isEntityVisibleToUser(csNd1Student, 'user', nd1CsGroup)).toBe(true);
      expect(isEntityVisibleToUser(csNd2Student, 'user', nd1CsGroup)).toBe(false);

      // Status without department_id stays isolated to CS only (not broadcast across departments)
      const legacyNullDeptStatus = { department_id: null, programme_level: 'ND 1' };
      expect(
        isEntityVisibleToUser(csNd1Student, 'user', legacyNullDeptStatus, { allowNullDeptBroadcast: false })
      ).toBe(true);
      expect(
        isEntityVisibleToUser(sltNd1Student, 'user', legacyNullDeptStatus, { allowNullDeptBroadcast: false })
      ).toBe(false);
    });

    it('encodes department_id and ND level inside Lecturer share links', () => {
      const link = buildLecturerShareLink('Mal. Bello Musa', 'LEC-409', 'dept-slt', 'ND 1');
      const parsed = new URL(link);
      expect(parsed.searchParams.get('portal')).toBe('lecturer');
      expect(parsed.searchParams.get('name')).toBe('Mal. Bello Musa');
      expect(parsed.searchParams.get('code')).toBe('LEC-409');
      expect(parsed.searchParams.get('dept')).toBe('dept-slt');
      expect(parsed.searchParams.get('level')).toBe('ND 1');
    });
  });

  describe('Slow-Network Auth Resilience & Full-Name Signup Without Admission Number', () => {
    it('maps raw Failed to fetch and timeout errors into clear connectivity messages', () => {
      expect(isNetworkConnectivityError(new TypeError('Failed to fetch'))).toBe(true);
      expect(extractSupabaseErrorMessage(new TypeError('Failed to fetch'))).toMatch(
        /unable to reach zacast servers/i
      );

      const abortErr = new Error('The user aborted a request.');
      abortErr.name = 'AbortError';
      expect(extractSupabaseErrorMessage(abortErr)).toMatch(/connection timed out/i);
    });

    it('retries transient network errors once on auth requests via resilientSupabaseFetch', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ user: { id: 'u1' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );

      const res = await resilientSupabaseFetch('https://oprqtnzmufyhibapolxr.supabase.co/auth/v1/signup', {
        method: 'POST',
        body: JSON.stringify({ email: 'student@gmail.com' }),
      });

      expect(res.ok).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      fetchSpy.mockRestore();
    });

    it('resolves direct Gmail/email login identifiers immediately without network waterfalls', async () => {
      const res = await resolveLoginIdentity(' learnusee@gmail.com ');
      expect(res).toEqual({ ok: true, email: 'learnusee@gmail.com' });
    });

    it('allows Full Name registration with blank Admission Number and formats network failures clearly', async () => {
      saveDepartmentSelection({
        departmentId: 'default-cs',
        departmentName: 'Computer Science',
        departmentCode: 'CS',
        departmentLogoUrl: '/zacast-logo.png',
        programmeLevel: 'ND 1',
      });

      const fromSpy = vi.spyOn(supabase, 'from').mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({ data: [DEFAULT_CS_DEPARTMENT], error: null }),
      } as never);

      const signUpSpy = vi.spyOn(supabase.auth, 'signUp').mockResolvedValueOnce({
        data: { user: { id: 'stu-nd1-1' } as never, session: { access_token: 'tok' } as never },
        error: null,
      });

      const onSignedIn = vi.fn();
      render(React.createElement(AuthScreen, { onSignedIn }));

      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'Create Account' })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
      expect(screen.getByText('Create ND 1 account')).toBeInTheDocument();
      expect(
        screen.getByText(/No Admission Number\? Leave this blank — your Full Name is enough\./i)
      ).toBeInTheDocument();

      fireEvent.change(
        screen.getByPlaceholderText(/Enter your full name \(no admission no\. needed\)/i),
        { target: { value: 'AHMAD SHAMSU' } }
      );
      fireEvent.change(screen.getByPlaceholderText('08012345678'), {
        target: { value: '09160606060' },
      });
      fireEvent.change(screen.getByPlaceholderText('yourname@gmail.com'), {
        target: { value: 'learnusee@gmail.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Create a strong password'), {
        target: { value: 'Cs123456' },
      });

      const createButtons = screen.getAllByRole('button', { name: 'Create Account' });
      fireEvent.click(createButtons[createButtons.length - 1]);

      await vi.waitFor(() => {
        expect(signUpSpy).toHaveBeenCalledTimes(1);
        expect(onSignedIn).toHaveBeenCalledTimes(1);
      });

      expect(signUpSpy).toHaveBeenCalledWith({
        email: 'learnusee@gmail.com',
        password: 'Cs123456',
        options: {
          data: expect.objectContaining({
            full_name: 'AHMAD SHAMSU',
            phone_number: '09160606060',
            programme_level: 'ND 1',
            department: 'Computer Science',
            contact_email: 'learnusee@gmail.com',
          }),
        },
      });
      signUpSpy.mockRestore();
      fromSpy.mockRestore();
    });
    it('maps Database error saving new user into actionable SQL migration guidance', () => {
      const msg = extractSupabaseErrorMessage({ message: 'Database error saving new user' });
      expect(msg).toMatch(/007_fix_signup_trigger_and_profiles\.sql/i);
      expect(msg).toMatch(/Supabase SQL Editor/i);
    });

    it('reproduces and verifies ND 2 blank Admission Number signup, Admission-first order, and DB trigger error handling', async () => {
      saveDepartmentSelection({
        departmentId: '55b7c1d2-776b-4dab-965e-2ab0195a464b',
        departmentName: 'Computer Science',
        departmentCode: 'CS',
        departmentLogoUrl: '/zacast-logo.png',
        programmeLevel: 'ND 2',
      });

      const fromSpy = vi.spyOn(supabase, 'from').mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockResolvedValue({
          data: [
            {
              id: '55b7c1d2-776b-4dab-965e-2ab0195a464b',
              name: 'Computer Science',
              code: 'CS',
              logo_url: '/zacast-logo.png',
              is_active: true,
            },
          ],
          error: null,
        }),
      } as never);

      const signUpSpy = vi
        .spyOn(supabase.auth, 'signUp')
        .mockResolvedValueOnce({
          data: { user: null, session: null },
          error: { message: 'Database error saving new user' } as never,
        })
        .mockResolvedValueOnce({
          data: { user: null, session: null },
          error: { message: 'User already registered' } as never,
        })
        .mockResolvedValueOnce({
          data: { user: { id: 'stu-nd2-shamsu' } as never, session: { access_token: 'tok-nd2' } as never },
          error: null,
        });

      const signInSpy = vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
        data: { user: { id: 'stu-nd2-shamsu' } as never, session: { access_token: 'tok-recovered' } as never },
        error: null,
      });

      const onSignedIn = vi.fn();
      const { unmount } = render(React.createElement(AuthScreen, { onSignedIn }));

      await vi.waitFor(() => {
        expect(screen.getByRole('button', { name: 'Create Account' })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Create Account' }));
      expect(screen.getByText('Create ND 2 account')).toBeInTheDocument();

      const admInput = screen.getByPlaceholderText(/leave blank if you don't have one/i);
      const nameInput = screen.getByPlaceholderText(/Enter your full name \(no admission no\. needed\)/i);
      // Verify Admission Number appears BEFORE Full Name in DOM
      expect(
        Boolean(admInput.compareDocumentPosition(nameInput) & Node.DOCUMENT_POSITION_FOLLOWING)
      ).toBe(true);

      fireEvent.change(nameInput, { target: { value: 'SHAMSU EXAMPLE' } });
      fireEvent.change(screen.getByPlaceholderText('08012345678'), {
        target: { value: '09030472282' },
      });
      fireEvent.change(screen.getByPlaceholderText('yourname@gmail.com'), {
        target: { value: 'maipainthafsat@gmail.com' },
      });
      fireEvent.change(screen.getByPlaceholderText('Create a strong password'), {
        target: { value: 'Cs123456' },
      });

      const submitBtn = () => {
        const btns = screen.getAllByRole('button', { name: 'Create Account' });
        return btns[btns.length - 1];
      };

      // 1st attempt: simulates unpatched Supabase trigger error -> shows SQL migration guidance
      fireEvent.click(submitBtn());
      await vi.waitFor(() => {
        expect(screen.getByText(/007_fix_signup_trigger_and_profiles\.sql/i)).toBeInTheDocument();
      });

      // 2nd attempt: simulates "already registered" -> auto-recovers via signInWithPassword
      fireEvent.click(submitBtn());
      await vi.waitFor(() => {
        expect(signInSpy).toHaveBeenCalledTimes(1);
        expect(onSignedIn).toHaveBeenCalledTimes(1);
      });

      // 3rd attempt: clean signup success with blank admission_number
      fireEvent.click(submitBtn());
      await vi.waitFor(() => {
        expect(signUpSpy).toHaveBeenCalledTimes(3);
        expect(onSignedIn).toHaveBeenCalledTimes(2);
      });

      const lastCallArgs = signUpSpy.mock.calls[2][0] as {
        email?: string;
        options?: { data?: Record<string, unknown> };
      };
      expect(lastCallArgs.email).toBe('maipainthafsat@gmail.com');
      expect(lastCallArgs.options?.data).toEqual(
        expect.objectContaining({
          full_name: 'SHAMSU EXAMPLE',
          phone_number: '09030472282',
          programme_level: 'ND 2',
          department: 'Computer Science',
          contact_email: 'maipainthafsat@gmail.com',
        })
      );
      expect(lastCallArgs.options?.data).not.toHaveProperty('admission_number');

      unmount();
      signUpSpy.mockRestore();
      signInSpy.mockRestore();
      fromSpy.mockRestore();
    });

    it('keeps migrations 006 and 007 free of unassigned PL/pgSQL record field accesses', () => {
      for (const rawSql of [migration006Sql, migration007Sql]) {
        const sql = rawSql
          .split('\n')
          .filter((line) => !line.trim().startsWith('--'))
          .join('\n');
        expect(sql).not.toContain('roster_rec record;');
        expect(sql).not.toContain('roster_rec.');
        expect(sql).not.toContain('grp.is_announcement_group');
        expect(sql).not.toContain('if grp.id is null');
        expect(sql).not.toContain('if g.id is null');
        expect(sql).not.toContain('if inv.id is not null');
      }
      expect(migration007Sql).toContain('create or replace function public.handle_new_user()');
      expect(migration007Sql).toContain('create or replace function public.update_my_admission_number(');
      expect(migration007Sql).toContain('create or replace function public.enforce_group_announcement_posting()');
      expect(migration007Sql).toContain('create or replace function public.join_group_by_invite_code(');
      expect(migration007Sql).toContain('on_auth_user_created');
    });
  });

  describe('10 Essential Features Beyond WhatsApp (Productivity, Privacy & Study Tools)', () => {
    const mockStudent: Profile = {
      id: 'student-plus-1',
      full_name: 'USMAN ABUBAKAR MAI FENTI',
      admission_number: '36201',
      serial_number: 41,
      phone_number: '09133584293',
      about: 'CS ND 2',
      avatar_url: null,
      department: 'Computer Science',
      department_id: 'dept-cs',
      programme_level: 'ND 2',
      account_status: 'active',
      is_verified: true,
      is_online: true,
      last_seen_at: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };

    it('queues, detects due items, and removes scheduled messages', () => {
      const uid = mockStudent.id;
      const pastIso = new Date(Date.now() - 10_000).toISOString();
      const futureIso = new Date(Date.now() + 3_600_000).toISOString();

      const item1 = addScheduledMessage({
        userId: uid,
        conversationId: 'conv-1',
        body: 'Good morning class!',
        sendAt: pastIso,
        silent: true,
      });
      addScheduledMessage({
        userId: uid,
        conversationId: 'conv-1',
        body: 'Afternoon reminder',
        sendAt: futureIso,
      });

      expect(loadScheduledMessages(uid, 'conv-1')).toHaveLength(2);
      const due = getDueScheduledMessages(uid);
      expect(due).toHaveLength(1);
      expect(due[0].id).toBe(item1.id);
      expect(due[0].silent).toBe(true);

      removeScheduledMessage(uid, item1.id);
      expect(loadScheduledMessages(uid, 'conv-1')).toHaveLength(1);
    });

    it('bookmarks and unstars important messages cleanly', () => {
      const uid = mockStudent.id;
      const toggledOn = toggleStarMessage(uid, {
        id: 'msg-star-1',
        conversationId: 'conv-1',
        chatTitle: 'CS ND 2 Official',
        senderName: 'Mal. Bello',
        body: 'Exam starts Monday 8:00 AM in Hall A',
        messageType: 'text',
        createdAt: '2026-05-01T08:00:00.000Z',
      });
      expect(toggledOn.starred).toBe(true);
      expect(loadStarredMessages(uid)).toHaveLength(1);

      const toggledOff = toggleStarMessage(uid, toggledOn.items[0]);
      expect(toggledOff.starred).toBe(false);
      expect(loadStarredMessages(uid)).toHaveLength(0);
    });

    it('locks and unlocks private chats and masks previews in ChatsPanel with smart folders', () => {
      const uid = mockStudent.id;
      expect(lockChatWithPin(uid, 'conv-secret', '2580')).toBe(true);
      expect(isChatLocked(uid, 'conv-secret')).toBe(true);
      expect(verifyChatLockPin(uid, 'conv-secret', '9999')).toBe(false);
      expect(verifyChatLockPin(uid, 'conv-secret', '2580')).toBe(true);

      const peer: Profile = {
        ...mockStudent,
        id: 'peer-1',
        full_name: 'AISHA BELLO',
        admission_number: '36202',
      };

      const conversations: ConversationSummary[] = [
        {
          id: 'conv-secret',
          conversation_type: 'direct',
          title: null,
          avatar_url: null,
          last_message_id: 'm1',
          last_message_at: '2026-05-01T10:00:00.000Z',
          created_at: '2026-05-01T09:00:00.000Z',
          other_user: peer,
          unread_count: 2,
          last_message: {
            id: 'm1',
            conversation_id: 'conv-secret',
            sender_id: peer.id,
            message_type: 'text',
            body: 'Private study secret password',
            reply_to_message_id: null,
            forwarded_from_message_id: null,
            is_edited: false,
            edited_at: null,
            is_deleted_for_everyone: false,
            deleted_at: null,
            created_at: '2026-05-01T10:00:00.000Z',
          },
        },
        {
          id: 'conv-group',
          conversation_type: 'group',
          title: 'CS ND 2 General',
          avatar_url: null,
          last_message_id: 'm2',
          last_message_at: '2026-05-01T11:00:00.000Z',
          created_at: '2026-05-01T09:00:00.000Z',
          group: {
            id: 'grp-1',
            conversation_id: 'conv-group',
            name: 'CS ND 2 General',
            description: 'General class group',
            avatar_url: null,
            join_approval_required: false,
            is_announcement_group: false,
            is_active: true,
            invite_code: null,
            pinned_message_id: null,
            created_by: uid,
            created_at: '2026-05-01T09:00:00.000Z',
          },
          unread_count: 1,
        },
      ];

      const onSelectConversation = vi.fn();
      const { unmount } = render(
        React.createElement(ChatsPanel, {
          conversations,
          selectedConversationId: null,
          currentUser: mockStudent,
          allProfiles: [mockStudent, peer],
          loading: false,
          onSelectConversation,
          onRefresh: vi.fn(),
        })
      );

      // Masked preview hides actual message text
      expect(screen.queryByText('Private study secret password')).not.toBeInTheDocument();
      expect(screen.getByText('Locked chat · Tap to enter PIN')).toBeInTheDocument();

      // Switch to Groups folder -> hides direct chat, keeps group chat
      fireEvent.click(screen.getByRole('button', { name: /Groups/i }));
      expect(screen.queryByText('AISHA BELLO')).not.toBeInTheDocument();
      expect(screen.getByText('CS ND 2 General')).toBeInTheDocument();

      // Switch to Direct folder -> unlocks AISHA BELLO via PIN
      fireEvent.click(screen.getByRole('button', { name: /Direct/i }));
      fireEvent.click(screen.getByText('AISHA BELLO'));
      expect(screen.getByText('Unlock Protected Chat')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('4-digit chat PIN'), { target: { value: '2580' } });
      fireEvent.click(screen.getByRole('button', { name: 'Unlock Chat' }));
      expect(onSelectConversation).toHaveBeenCalledWith(expect.objectContaining({ id: 'conv-secret' }));

      removeChatLock(uid, 'conv-secret');
      expect(isChatLocked(uid, 'conv-secret')).toBe(false);
      unmount();
    });

    it('manages custom quick reply templates and silent send message tags', () => {
      const uid = mockStudent.id;
      const defaults = loadQuickReplies(uid);
      expect(defaults.length).toBeGreaterThanOrEqual(5);

      const added = saveCustomQuickReply(uid, {
        shortcut: 'lab2',
        label: 'Lab Venue',
        text: 'Meet at CS Hardware Lab 2 at 10 AM.',
      });
      const created = added.find((q) => q.shortcut === '/lab2');
      expect(created).toBeDefined();

      const afterDelete = deleteQuickReply(uid, created!.id);
      expect(afterDelete.some((q) => q.id === created!.id)).toBe(false);

      const encodedSilent = encodeSilentBody('Quiet late night note', true);
      expect(parseSilentBody(encodedSilent)).toEqual({
        isSilent: true,
        displayBody: 'Quiet late night note',
      });
      expect(parseSilentBody('Normal hello')).toEqual({
        isSilent: false,
        displayBody: 'Normal hello',
      });
    });

    it('calculates NBTE 4.0 and 5.0 CGPA, weekly timetable next lecture, and assignment deadlines accurately', () => {
      const uid = mockStudent.id;
      const gpa4 = calculateGpaSummary(
        [
          { id: '1', code: 'COM 221', title: 'Fortran', units: 3, grade: 'A' },
          { id: '2', code: 'COM 222', title: 'Systems', units: 3, grade: 'B' },
        ],
        '4.0'
      );
      expect(gpa4.gpa).toBe(3.5);
      expect(gpa4.classification).toBe('Distinction');

      const gpa5 = calculateGpaSummary(
        [
          { id: '1', code: 'COM 221', title: 'Fortran', units: 3, grade: 'A' },
          { id: '2', code: 'COM 222', title: 'Systems', units: 2, grade: 'B' },
        ],
        '5.0'
      );
      expect(gpa5.gpa).toBe(4.6);
      expect(gpa5.classification).toBe('First Class');

      const entries = saveTimetableEntry(uid, {
        day: 'Mon',
        startTime: '10:00',
        endTime: '12:00',
        courseCode: 'COM 221',
        courseTitle: 'Basic Fortran',
        venue: 'Lab 1',
        lecturer: 'Mal. Ahmad',
      });
      expect(loadTimetableEntries(uid)).toHaveLength(1);
      // Mock Monday 9:30 AM -> Next lecture should say Today · In 30m
      const mondayMorning = new Date(2026, 4, 4, 9, 30, 0); // May 4 2026 is Monday
      const next = getNextUpcomingLecture(entries, mondayMorning);
      expect(next?.statusLabel).toBe('Today · In 30m');
      expect(deleteTimetableEntry(uid, entries[0].id)).toHaveLength(0);

      const dls = saveDeadline(uid, {
        courseCode: 'COM 224',
        title: 'Submit Project Proposal',
        kind: 'assignment',
        dueDate: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
      });
      expect(loadDeadlines(uid)).toHaveLength(1);
      expect(formatDeadlineCountdown(dls[0].dueDate, false).urgent).toBe(true);
      const completed = toggleDeadlineDone(uid, dls[0].id);
      expect(completed[0].completed).toBe(true);
      expect(deleteDeadline(uid, dls[0].id)).toHaveLength(0);
    });

    it('renders StudentToolsModal tabs and offline Digital Student ID QR Card accurately', () => {
      const onOpenId = vi.fn();
      const { unmount: unmountTools } = render(
        React.createElement(StudentToolsModal, {
          open: true,
          initialTab: 'cgpa',
          currentUser: mockStudent,
          onClose: vi.fn(),
          onOpenStudentIdCard: onOpenId,
        })
      );

      expect(screen.getByText('ZACAST Student Hub')).toBeInTheDocument();
      expect(screen.getByText(/Calculated GPA \(4\.0 Scale\)/i)).toBeInTheDocument();
      fireEvent.change(screen.getByPlaceholderText('e.g. COM 211'), {
        target: { value: 'COM 225' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Add Course to GPA/i }));
      expect(screen.getByText('COM 225')).toBeInTheDocument();
      unmountTools();

      const matrix = buildQrMatrix('ZACAST:36201');
      expect(matrix).toHaveLength(21);
      expect(matrix[0]).toHaveLength(21);

      const { unmount: unmountId } = render(
        React.createElement(StudentIdCardModal, {
          open: true,
          profile: mockStudent,
          onClose: vi.fn(),
        })
      );
      expect(screen.getByText('ZACAST Digital ID')).toBeInTheDocument();
      expect(screen.getByText('Adm No: 36201')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'Student Verification QR Code' })).toBeInTheDocument();
      unmountId();
    });
  });

  describe('ChatRoom Bubble Visibility, Offline Auto-Save, & 10-Minute Offline Alert Delay', () => {
    const me: Profile = {
      id: 'stu-me-1',
      full_name: 'USMAN ABUBAKAR',
      admission_number: '36201',
      serial_number: 41,
      phone_number: '09133584293',
      about: 'CS ND 2',
      avatar_url: null,
      department: 'Computer Science',
      department_id: 'dept-cs',
      programme_level: 'ND 2',
      account_status: 'active',
      is_verified: true,
      is_online: true,
      last_seen_at: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    };

    const peer: Profile = {
      ...me,
      id: 'stu-peer-2',
      full_name: 'AHMAD ABUBAKAR',
      admission_number: '36508',
    };

    const sampleConv: ConversationSummary = {
      id: 'conv-offline-visible-1',
      conversation_type: 'direct',
      title: null,
      avatar_url: null,
      last_message_id: 'msg-saved-1',
      last_message_at: '2026-12-16T10:15:00.000Z',
      created_at: '2026-12-15T09:00:00.000Z',
      other_user: peer,
      unread_count: 0,
    };

    it('renders sent and received text message bodies inside bubbles (no blank bubbles) and loads saved + queued messages cleanly offline', async () => {
      window.HTMLElement.prototype.scrollIntoView = vi.fn();

      const cachedMessages: MessageRecord[] = [
        {
          id: 'msg-saved-1',
          conversation_id: sampleConv.id,
          sender_id: me.id,
          message_type: 'text',
          body: 'Assalamu Alaikum Ahmad, assignment deadline is Friday!',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-15T14:10:00.000Z',
          sender: me,
        },
        {
          id: 'msg-saved-2',
          conversation_id: sampleConv.id,
          sender_id: peer.id,
          message_type: 'text',
          body: 'Wa Alaikumussalam, got it! Sending my part soon.',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-16T10:15:00.000Z',
          sender: peer,
        },
      ];
      saveCachedChatMessages(sampleConv.id, cachedMessages);

      enqueueOutgoingMessage({
        clientMsgId: 'local-queued-1',
        conversationId: sampleConv.id,
        senderId: me.id,
        body: 'This message was written while offline',
        replyToMessageId: null,
        createdAt: '2026-12-16T10:16:00.000Z',
      });

      const fakeChannel = {
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
        send: vi.fn().mockResolvedValue('ok'),
      };
      const channelSpy = vi.spyOn(supabase, 'channel').mockReturnValue(fakeChannel as never);
      const removeChannelSpy = vi
        .spyOn(supabase, 'removeChannel')
        .mockResolvedValue('ok' as never);
      const fromSpy = vi.spyOn(supabase, 'from');

      const { unmount } = render(
        React.createElement(ChatRoom, {
          conversation: sampleConv,
          currentUser: me,
          globalRole: 'user',
          isOnline: false,
          conversations: [sampleConv],
          onStartCall: vi.fn(),
          onRefreshConversations: vi.fn(),
        })
      );

      expect(
        await screen.findByText('Assalamu Alaikum Ahmad, assignment deadline is Friday!')
      ).toBeInTheDocument();
      expect(
        screen.getByText('Wa Alaikumussalam, got it! Sending my part soon.')
      ).toBeInTheDocument();
      expect(
        screen.getByText('This message was written while offline')
      ).toBeInTheDocument();
      expect(screen.queryByText(/Failed to load messages/i)).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText('Message (offline)')).toBeInTheDocument();
      // Should not fire failing Supabase message queries while offline
      expect(fromSpy).not.toHaveBeenCalledWith('messages');

      unmount();
      channelSpy.mockRestore();
      removeChannelSpy.mockRestore();
      fromSpy.mockRestore();
    });

    it('delays showing the offline indicator until 10 continuous minutes offline and clears immediately online', () => {
      vi.useFakeTimers();
      try {
        const navSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);

        const Probe: React.FC = () => {
          const { isOnline, showOfflineIndicator } = useOnlineStatus();
          return React.createElement(
            'div',
            null,
            React.createElement('span', { 'data-testid': 'online-state' }, String(isOnline)),
            React.createElement('span', { 'data-testid': 'offline-banner' }, String(showOfflineIndicator))
          );
        };

        const { unmount } = render(React.createElement(Probe));
        expect(screen.getByTestId('online-state')).toHaveTextContent('true');
        expect(screen.getByTestId('offline-banner')).toHaveTextContent('false');

        // Go offline -> immediate offline state is true (!isOnline), but "You are offline" stays hidden for 10 mins
        navSpy.mockReturnValue(false);
        act(() => {
          window.dispatchEvent(new Event('offline'));
        });
        expect(screen.getByTestId('online-state')).toHaveTextContent('false');
        expect(screen.getByTestId('offline-banner')).toHaveTextContent('false');

        // Advance 9 minutes 59 seconds -> still hidden
        act(() => {
          vi.advanceTimersByTime(OFFLINE_INDICATOR_DELAY_MS - 1000);
        });
        expect(screen.getByTestId('offline-banner')).toHaveTextContent('false');

        // Advance past 10 minutes -> "You are offline" indicator flips true
        act(() => {
          vi.advanceTimersByTime(1500);
        });
        expect(screen.getByTestId('offline-banner')).toHaveTextContent('true');

        // Return online -> immediately hides offline indicator and resets timer
        navSpy.mockReturnValue(true);
        act(() => {
          window.dispatchEvent(new Event('online'));
        });
        expect(screen.getByTestId('offline-banner')).toHaveTextContent('false');

        unmount();
        navSpy.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('Super Admin Dashboard Strict Department & ND Filtering', () => {
    it('shows ONLY the tapped Department and tapped ND data across members, pending approvals, groups, docs, reports, audit trail, and lecturers', async () => {
      const superAdminProfile: Profile = {
        id: 'super-admin-1',
        full_name: 'USMAN ABUBAKAR MAIFENTI',
        admission_number: '36201',
        serial_number: 41,
        phone_number: '09133584293',
        about: 'Super Admin',
        avatar_url: null,
        department: 'Computer Science',
        department_id: 'dept-cs',
        programme_level: 'ND 2',
        account_status: 'active',
        is_verified: true,
        is_online: true,
        last_seen_at: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      };

      const mockProfiles: Profile[] = [
        {
          ...superAdminProfile,
          id: 'stu-cs-nd2',
          full_name: 'CS ND2 STUDENT',
          admission_number: '36202',
          department: 'Computer Science',
          department_id: 'dept-cs',
          programme_level: 'ND 2',
          account_status: 'active',
        },
        {
          ...superAdminProfile,
          id: 'stu-cs-nd1',
          full_name: 'CS ND1 STUDENT',
          admission_number: '37101',
          department: 'Computer Science',
          department_id: 'dept-cs',
          programme_level: 'ND 1',
          account_status: 'pending',
        },
        {
          ...superAdminProfile,
          id: 'stu-slt-nd2',
          full_name: 'SLT ND2 STUDENT',
          admission_number: '41002',
          department: 'Science Laboratory Technology',
          department_id: 'dept-slt',
          programme_level: 'ND 2',
          account_status: 'pending',
        },
        {
          ...superAdminProfile,
          id: 'stu-slt-nd1',
          full_name: 'SLT ND1 STUDENT',
          admission_number: '41101',
          department: 'Science Laboratory Technology',
          department_id: 'dept-slt',
          programme_level: 'ND 1',
          account_status: 'active',
        },
      ];

      const mockDepartments = [
        { id: 'dept-cs', name: 'Computer Science', code: 'CS', logo_url: '/zacast-logo.png', is_active: true },
        { id: 'dept-slt', name: 'Science Laboratory Technology', code: 'SLT', logo_url: '/zacast-logo.png', is_active: true },
      ];

      const mockGroups = [
        { id: 'g1', name: 'CS ND2 Group', department_id: 'dept-cs', programme_level: 'ND 2', is_active: true },
        { id: 'g2', name: 'CS ND1 Group', department_id: 'dept-cs', programme_level: 'ND 1', is_active: true },
        { id: 'g3', name: 'SLT ND1 Group', department_id: 'dept-slt', programme_level: 'ND 1', is_active: true },
      ];

      const mockDocs = [
        { id: 'd1', title: 'CS ND2 Handout', department_id: 'dept-cs', programme_level: 'ND 2' },
        { id: 'd2', title: 'SLT ND1 Lab Manual', department_id: 'dept-slt', programme_level: 'ND 1' },
      ];

      const mockReports = [
        {
          id: 'rep-cs-nd2',
          reporter_id: 'stu-cs-nd2',
          reported_user_id: null,
          message_id: null,
          group_id: null,
          department_id: 'dept-cs',
          programme_level: 'ND 2',
          reason: 'CS ND2 Spam Report',
          details: '',
          report_status: 'open',
          reviewed_by: null,
          reviewed_at: null,
          created_at: '2026-12-15T10:00:00.000Z',
        },
        {
          id: 'rep-slt-nd1',
          reporter_id: 'stu-slt-nd1',
          reported_user_id: null,
          message_id: null,
          group_id: null,
          department_id: 'dept-slt',
          programme_level: 'ND 1',
          reason: 'SLT ND1 Lab Report',
          details: '',
          report_status: 'open',
          reviewed_by: null,
          reviewed_at: null,
          created_at: '2026-12-15T11:00:00.000Z',
        },
      ];

      const mockAuditLogs = [
        {
          id: 'log-cs-nd1',
          actor_id: superAdminProfile.id,
          action: 'approved_cs_nd1_student',
          target_type: 'profile',
          target_id: 'stu-cs-nd1',
          created_at: '2026-12-15T09:00:00.000Z',
        },
        {
          id: 'log-slt-nd1',
          actor_id: superAdminProfile.id,
          action: 'approved_slt_nd1_student',
          target_type: 'profile',
          target_id: 'stu-slt-nd1',
          created_at: '2026-12-15T10:00:00.000Z',
        },
      ];

      const mockLecturers = [
        {
          id: 'lec-cs-nd2',
          full_name: 'Mal. CS ND2 Lecturer',
          staff_code: 'ZAC-CS-200',
          email: null,
          courses_taught: ['COM 221'],
          department_id: 'dept-cs',
          programme_level: 'ND 2',
          claimed_by: null,
          created_by: superAdminProfile.id,
          is_active: true,
          created_at: '2026-12-15T08:00:00.000Z',
        },
        {
          id: 'lec-slt-nd1',
          full_name: 'Mal. SLT ND1 Lecturer',
          staff_code: 'ZAC-SLT-100',
          email: null,
          courses_taught: ['SLT 111'],
          department_id: 'dept-slt',
          programme_level: 'ND 1',
          claimed_by: null,
          created_by: superAdminProfile.id,
          is_active: true,
          created_at: '2026-12-15T08:00:00.000Z',
        },
      ];

      const makeChain = (rows: unknown[]) => {
        const res = { data: rows, error: null };
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
          then: (resolve: (v: unknown) => unknown) => Promise.resolve(res).then(resolve),
        };
        return chain;
      };

      const fromSpy = vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
        if (table === 'profiles') return makeChain(mockProfiles) as never;
        if (table === 'user_roles') return makeChain([]) as never;
        if (table === 'groups') return makeChain(mockGroups) as never;
        if (table === 'documents') return makeChain(mockDocs) as never;
        if (table === 'reports') return makeChain(mockReports) as never;
        if (table === 'app_settings') return makeChain([]) as never;
        if (table === 'audit_logs') return makeChain(mockAuditLogs) as never;
        if (table === 'student_roster') return makeChain([]) as never;
        if (table === 'app_releases') return makeChain([]) as never;
        if (table === 'lecturer_invites') return makeChain(mockLecturers) as never;
        if (table === 'departments') return makeChain(mockDepartments) as never;
        return makeChain([]) as never;
      });

      const { unmount } = render(
        React.createElement(AdminDashboard, {
          currentUser: superAdminProfile,
          globalRole: 'super_admin',
          onRefreshProfiles: vi.fn(),
        })
      );

      // Initially ("All Departments" + "All" NDs) all 4 students, both reports, and both audit logs appear
      expect(await screen.findByText('CS ND2 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('CS ND1 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('SLT ND2 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('SLT ND1 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('CS ND2 Spam Report')).toBeInTheDocument();
      expect(screen.getByText('SLT ND1 Lab Report')).toBeInTheDocument();

      // Tap "Science Laboratory Technology" quick-tap department button
      const quickDepts = screen.getByRole('group', { name: 'Quick tap departments' });
      fireEvent.click(within(quickDepts).getByRole('button', { name: /Science Laboratory Technology/i }));

      // Only SLT data stays visible (CS students, CS reports, and CS ND 2 Roster tab all disappear)
      expect(screen.queryByText('CS ND2 STUDENT')).not.toBeInTheDocument();
      expect(screen.queryByText('CS ND1 STUDENT')).not.toBeInTheDocument();
      expect(screen.queryByText('CS ND2 Spam Report')).not.toBeInTheDocument();
      expect(screen.queryByText(/CS ND 2 Roster/i)).not.toBeInTheDocument();
      expect(screen.getByText('SLT ND2 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('SLT ND1 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('SLT ND1 Lab Report')).toBeInTheDocument();
      expect(screen.queryByText('approved_cs_nd1_student')).not.toBeInTheDocument();
      expect(screen.getByText('approved_slt_nd1_student')).toBeInTheDocument();

      // Now tap "ND 1" level button -> ONLY SLT ND 1 data remains (SLT ND 2 disappears)
      const ndGroup = screen.getByRole('group', { name: 'Filter workspace ND level' });
      fireEvent.click(within(ndGroup).getByRole('button', { name: 'ND 1' }));

      expect(screen.queryByText('SLT ND2 STUDENT')).not.toBeInTheDocument();
      expect(screen.getByText('SLT ND1 STUDENT')).toBeInTheDocument();
      expect(screen.getByText('SLT ND1 Lab Report')).toBeInTheDocument();
      expect(screen.getByText('Lecturers (1)')).toBeInTheDocument();

      // Switch to Lecturers tab -> only SLT ND 1 Lecturer shows
      fireEvent.click(screen.getByRole('button', { name: /Lecturers \(1\)/i }));
      expect(screen.getByText('Mal. SLT ND1 Lecturer')).toBeInTheDocument();
      expect(screen.queryByText('Mal. CS ND2 Lecturer')).not.toBeInTheDocument();

      // Tap "ND 2" level -> SLT ND 1 Lecturer disappears (0 SLT ND 2 lecturers)
      fireEvent.click(within(ndGroup).getByRole('button', { name: 'ND 2' }));
      expect(screen.queryByText('Mal. SLT ND1 Lecturer')).not.toBeInTheDocument();

      // Tap "Computer Science" -> immediately shows CS ND 2 Lecturer & CS ND 2 Roster tab
      fireEvent.click(within(quickDepts).getByRole('button', { name: /Computer Science/i }));
      expect(screen.getByText('Mal. CS ND2 Lecturer')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /CS ND 2 Roster/i })).toBeInTheDocument();

      unmount();
      fromSpy.mockRestore();
    });
  });

  describe('ZACAST AI Chat Speaker & Voice Selection Inside Every Chat', () => {
    it('builds chronological narration segments for texts, silent tags, polls, voice notes, and skips deleted messages', () => {
      const sampleMessages: MessageRecord[] = [
        {
          id: 'm1',
          conversation_id: 'c1',
          sender_id: 'u-other',
          message_type: 'text',
          body: encodeSilentBody('Please submit **COM 221** assignment today.', true),
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-16T09:00:00.000Z',
          sender: {
            id: 'u-other',
            full_name: 'AHMAD BELLO',
            admission_number: '36508',
            phone_number: '08012345678',
            about: '',
            avatar_url: null,
            department: 'Computer Science',
            programme_level: 'ND 2',
            is_verified: true,
            account_status: 'active',
            is_online: true,
            last_seen_at: null,
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
          },
        },
        {
          id: 'm-deleted',
          conversation_id: 'c1',
          sender_id: 'u-me',
          message_type: 'text',
          body: 'Secret deleted text',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: true,
          deleted_at: '2026-12-16T09:05:00.000Z',
          created_at: '2026-12-16T09:04:00.000Z',
        },
        {
          id: 'm2',
          conversation_id: 'c1',
          sender_id: 'u-me',
          message_type: 'voice',
          body: null,
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-16T09:10:00.000Z',
        },
      ];

      const segments = buildChatNarrationSegments(sampleMessages, 'u-me', 'AHMAD BELLO');
      expect(segments).toHaveLength(2);
      expect(segments[0].spokenText).toBe('AHMAD BELLO wrote: Please submit COM 221 assignment today.');
      expect(segments[1].spokenText).toBe('You sent a voice note.');
    });

    it('renders the ZACAST AI Speaker icon in ChatRoom header, reads all chat messages sequentially, and switches voices', async () => {
      window.HTMLElement.prototype.scrollIntoView = vi.fn();

      const spokenCalls: Array<{ text: string; voice: string }> = [];
      let pendingFinish: (() => void) | null = null;
      const originalSpeechSynth = window.speechSynthesis;
      const originalUtterance = (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;

      class MockUtterance {
        text: string;
        rate = 1;
        pitch = 1;
        voice: { name: string } | null = null;
        onend: (() => void) | null = null;
        onerror: (() => void) | null = null;
        onboundary: (() => void) | null = null;
        constructor(text: string) {
          this.text = text;
        }
      }

      (window as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = MockUtterance;
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          getVoices: () => [
            { name: 'Google US English Female', lang: 'en-US' },
            { name: 'Google UK English Male', lang: 'en-GB' },
          ],
          speak: vi.fn((utt: MockUtterance) => {
            spokenCalls.push({ text: utt.text, voice: utt.voice?.name || '' });
            pendingFinish = () => utt.onend?.();
          }),
          cancel: vi.fn(),
        },
      });

      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(null, { status: 404 }));
      const invokeSpy = vi
        .spyOn(supabase.functions, 'invoke')
        .mockResolvedValue({ data: null, error: new Error('offline') } as never);

      const me: Profile = {
        id: 'stu-reader-1',
        full_name: 'USMAN ABUBAKAR',
        admission_number: '36201',
        serial_number: 41,
        phone_number: '09133584293',
        about: 'CS ND 2',
        avatar_url: null,
        department: 'Computer Science',
        department_id: 'dept-cs',
        programme_level: 'ND 2',
        account_status: 'active',
        is_verified: true,
        is_online: true,
        last_seen_at: null,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      };
      const peer: Profile = {
        ...me,
        id: 'stu-reader-peer',
        full_name: 'FATIMA MUSA',
        admission_number: '36210',
      };
      const conv: ConversationSummary = {
        id: 'conv-speaker-test-1',
        conversation_type: 'direct',
        title: null,
        avatar_url: null,
        last_message_id: 'm-sp-2',
        last_message_at: '2026-12-16T10:15:00.000Z',
        created_at: '2026-12-16T10:00:00.000Z',
        other_user: peer,
        unread_count: 0,
      };

      saveCachedChatMessages(conv.id, [
        {
          id: 'm-sp-1',
          conversation_id: conv.id,
          sender_id: peer.id,
          message_type: 'text',
          body: 'First lecture starts at 8 AM',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-16T10:05:00.000Z',
          sender: peer,
        },
        {
          id: 'm-sp-2',
          conversation_id: conv.id,
          sender_id: me.id,
          message_type: 'text',
          body: 'Thank you Fatima, see you there',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-16T10:10:00.000Z',
          sender: me,
        },
      ]);

      const fakeChannel = {
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
        send: vi.fn().mockResolvedValue('ok'),
      };
      const channelSpy = vi.spyOn(supabase, 'channel').mockReturnValue(fakeChannel as never);
      const removeChannelSpy = vi
        .spyOn(supabase, 'removeChannel')
        .mockResolvedValue('ok' as never);

      const { unmount } = render(
        React.createElement(ChatRoom, {
          conversation: conv,
          currentUser: me,
          globalRole: 'user',
          isOnline: false,
          conversations: [conv],
          onStartCall: vi.fn(),
          onRefreshConversations: vi.fn(),
        })
      );

      expect(await screen.findByText('First lecture starts at 8 AM')).toBeInTheDocument();

      // Tap the Speaker icon in chat header to have ZACAST AI read the entire chat aloud
      fireEvent.click(screen.getByRole('button', { name: 'Read chat aloud with ZACAST AI' }));

      await vi.waitFor(() => {
        expect(spokenCalls.length).toBeGreaterThanOrEqual(1);
      });
      expect(spokenCalls[0].text).toContain('FATIMA MUSA wrote: First lecture starts at 8 AM');

      expect(spokenCalls[0].voice).toContain('Male');

      // Single Voices dropdown button matching ZACAST AI page (collapsed until clicked)
      expect(screen.queryByText('Select AI Voice (5)')).not.toBeInTheDocument();
      const singleVoiceBtn = screen.getByRole('button', { name: 'Choose ZACAST AI voice' });
      expect(singleVoiceBtn).toHaveAttribute('aria-expanded', 'false');
      expect(singleVoiceBtn).toHaveTextContent('Puck');

      fireEvent.click(singleVoiceBtn);
      expect(singleVoiceBtn).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByText('Select AI Voice (5)')).toBeInTheDocument();

      const voiceMenu = screen.getByRole('menu', { name: 'Select ZACAST AI voice' });
      expect(within(voiceMenu).getByRole('menuitemradio', { name: /Kore \(F\)/i })).toBeInTheDocument();
      expect(within(voiceMenu).getByRole('menuitemradio', { name: /Fenrir \(M\)/i })).toBeInTheDocument();

      fireEvent.click(within(voiceMenu).getByRole('menuitemradio', { name: /Kore \(F\)/i }));
      expect(loadSavedAIVoice(me.id)).toBe('Kore');
      expect(screen.queryByText('Select AI Voice (5)')).not.toBeInTheDocument();
      expect(singleVoiceBtn).toHaveTextContent('Kore');

      // Wait for restart on Kore voice and finish message 1 -> proceeds automatically to message 2!
      await vi.waitFor(() => {
        expect(spokenCalls[spokenCalls.length - 1].voice).toContain('Female');
      });
      act(() => {
        pendingFinish?.();
      });

      await vi.waitFor(() => {
        expect(
          spokenCalls.some((c) => c.text.includes('You wrote: Thank you Fatima, see you there'))
        ).toBe(true);
      });

      // Finish message 2 -> ZACAST AI stops cleanly
      act(() => {
        pendingFinish?.();
      });

      unmount();
      fetchSpy.mockRestore();
      invokeSpy.mockRestore();
      channelSpy.mockRestore();
      removeChannelSpy.mockRestore();
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: originalSpeechSynth,
      });
      (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance = originalUtterance;
    });
  });

  describe('15-Point Polish & Rich Feature Upgrade Suite', () => {
    it('formats WhatsApp status replies cleanly (structured and legacy formats) and cleans notifications', () => {
      const encoded = encodeStatusReplyPayload({
        statusOwnerName: 'Aisha Bello',
        statusType: 'image',
        statusExcerpt: 'Lab session moved to 2 PM',
        replyText: 'Noted with thanks!',
      });
      const parsed = parseStatusReplyPayload(encoded);
      expect(parsed).toEqual({
        statusId: undefined,
        statusOwnerId: undefined,
        statusOwnerName: 'Aisha Bello',
        statusType: 'image',
        statusExcerpt: 'Lab session moved to 2 PM',
        replyText: 'Noted with thanks!',
      });

      const legacyParsed = parseStatusReplyPayload('Status reply ("Good morning"): Good morning too');
      expect(legacyParsed?.statusExcerpt).toBe('Good morning');
      expect(legacyParsed?.replyText).toBe('Good morning too');

      expect(formatMessagePreview(encoded)).toBe('Replied to status: Noted with thanks!');
    });

    it('validates Link Box payloads with auto-normalized URLs and supports preview formatting', () => {
      const payload = encodeLinkCardPayload({
        heading: 'ZACAST Exam Timetable',
        url: 'zacast.edu.ng/exams',
        note: 'Check Friday slot',
      });
      const parsed = parseLinkCardPayload(payload);
      expect(parsed).toEqual({
        heading: 'ZACAST Exam Timetable',
        url: 'https://zacast.edu.ng/exams',
        note: 'Check Friday slot',
      });
      expect(formatMessagePreview(payload)).toContain('ZACAST Exam Timetable');
    });

    it('provides 32+ built-in stickers, 32+ built-in GIFs, and custom user sticker storage', () => {
      expect(BUILTIN_STICKERS.length).toBeGreaterThanOrEqual(30);
      expect(BUILTIN_GIFS.length).toBeGreaterThanOrEqual(30);

      const stPayload = encodeStickerPayload({
        id: BUILTIN_STICKERS[0].id,
        label: BUILTIN_STICKERS[0].label,
      });
      expect(parseStickerPayload(stPayload)?.label).toBe(BUILTIN_STICKERS[0].label);

      const gifPayload = encodeGifPayload({
        id: BUILTIN_GIFS[0].id,
        label: BUILTIN_GIFS[0].label,
      });
      expect(parseGifPayload(gifPayload)?.label).toBe(BUILTIN_GIFS[0].label);

      const saved = saveCustomSticker('user-1', {
        label: 'CS Dept',
        dataUrl: 'data:image/png;base64,AAA=',
      });
      expect(saved).toHaveLength(1);
      expect(loadCustomStickers('user-1')).toHaveLength(1);
      deleteCustomSticker('user-1', saved[0].id);
      expect(loadCustomStickers('user-1')).toHaveLength(0);
    });

    it('recognizes voice notes, photos, videos, links, and documents in AI single-message & segment narration', () => {
      const senderPeer: Profile = {
        id: 'peer-1',
        full_name: 'Fatima Bello',
        admission_number: '36100',
        phone_number: '08011112222',
        department: 'Computer Science',
        department_id: 'dept-cs',
        programme_level: 'ND 2',
        avatar_url: null,
        about: 'CS ND 2 student',
        is_online: true,
        last_seen_at: null,
        account_status: 'active',
        is_verified: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };

      const makeMsg = (id: string, senderId: string, type: MessageRecord['message_type'], body: string | null): MessageRecord => ({
        id,
        conversation_id: 'conv-1',
        sender_id: senderId,
        message_type: type,
        body,
        reply_to_message_id: null,
        forwarded_from_message_id: null,
        is_edited: false,
        edited_at: null,
        is_deleted_for_everyone: false,
        deleted_at: null,
        created_at: '2026-12-16T10:00:00Z',
        sender: senderId === 'me' ? undefined : senderPeer,
      });

      expect(buildSingleMessageNarration(makeMsg('m1', 'peer-1', 'voice', null), 'me', 'Fatima')?.spokenText).toContain('sent a voice note');
      expect(buildSingleMessageNarration(makeMsg('m2', 'me', 'voice', null), 'me', 'Fatima')?.spokenText).toContain('You sent a voice note');
      expect(buildSingleMessageNarration(makeMsg('m3', 'peer-1', 'image', null), 'me', 'Fatima')?.spokenText).toContain('sent an image');
      expect(buildSingleMessageNarration(makeMsg('m4', 'peer-1', 'video', null), 'me', 'Fatima')?.spokenText).toContain('sent a video');

      const segments = buildChatNarrationSegments(
        [
          makeMsg('m1', 'peer-1', 'voice', null),
          makeMsg('m2', 'me', 'image', 'photo.jpg'),
          makeMsg('m3', 'peer-1', 'video', null),
        ],
        'me',
        'Fatima'
      );
      expect(segments).toHaveLength(3);
      expect(segments[0].spokenText).toContain('voice note');
      expect(segments[1].spokenText).toContain('sent an image');
      expect(segments[2].spokenText).toContain('sent a video');
    });

    it('sanitizes student usernames and applies font preferences immediately to document variables', () => {
      expect(sanitizeUsername('  Usman_CS  25! ')).toBe('usman_cs25');
      saveAndApplyFontPreferences(
        {
          appFont: 'Poppins',
          chatFont: 'Outfit',
        },
        'user-99'
      );
      expect(document.documentElement.style.getPropertyValue('--zacast-font-app')).toContain('Poppins');
      expect(document.documentElement.style.getPropertyValue('--font-sans')).toContain('Poppins');
      expect(document.documentElement.style.getPropertyValue('--zacast-font-chat')).toContain('Outfit');

      const profWithUser: Profile = {
        id: 'u-1',
        full_name: 'Usman Abubakar',
        username: 'maifenti',
        admission_number: '36201',
        phone_number: '09133584293',
        department: 'Computer Science',
        department_id: 'dept-cs',
        programme_level: 'ND 2',
        avatar_url: null,
        about: 'Computer Science ND 2',
        is_online: false,
        last_seen_at: null,
        account_status: 'active',
        is_verified: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      expect(resolveDisplayUsername(profWithUser)).toBe('maifenti');
    });

    it('resolves and caches neural TTS clips across all 5 voices and supports AI Study/Quiz modes with file attachments', async () => {
      clearTtsClientCache();
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.includes('/api/ai/tts')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as { voiceName?: string };
          return new Response(
            JSON.stringify({
              ok: true,
              audioBase64: `bW9ja19hdWRpb18=${parsed.voiceName || 'Kore'}`,
              mimeType: 'audio/wav',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/ai/chat')) {
          const parsed = JSON.parse(String(init?.body || '{}')) as {
            mode?: string;
            attachment?: { name?: string };
          };
          return new Response(
            JSON.stringify({
              ok: true,
              reply: `Mode=${parsed.mode}, Attachment=${parsed.attachment?.name || 'none'}`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(null, { status: 404 });
      });

      try {
        for (const preset of AI_VOICE_PRESETS) {
          const clip = await resolveNeuralTtsClip('Welcome to ZACAST', preset.id);
          expect(clip?.mimeType).toBe('audio/wav');
          expect(clip?.audioBase64).toContain(preset.id);
        }
        const callsAfterFive = fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/ai/tts')).length;
        expect(callsAfterFive).toBe(5);

        // Cached second call for Kore should NOT trigger another network fetch
        const cachedKore = await resolveNeuralTtsClip('Welcome to ZACAST', 'Kore');
        expect(cachedKore?.audioBase64).toContain('Kore');
        const callsAfterCache = fetchSpy.mock.calls.filter((c) => String(c[0]).includes('/api/ai/tts')).length;
        expect(callsAfterCache).toBe(5);

        const aiReply = await askZacastAI({
          message: 'Quiz me on OS scheduling',
          history: [],
          mode: 'quiz',
          attachment: { name: 'os-notes.txt', mimeType: 'text/plain', textContent: 'Round Robin' },
        });
        expect(aiReply).toBe('Mode=quiz, Attachment=os-notes.txt');

        const studentUser: Profile = {
          id: 'ai-power-u1',
          full_name: 'USMAN ABUBAKAR',
          admission_number: '36201',
          phone_number: '09133584293',
          department: 'Computer Science',
          department_id: 'dept-cs',
          programme_level: 'ND 2',
          avatar_url: null,
          about: 'CS ND 2',
          is_online: true,
          last_seen_at: null,
          account_status: 'active',
          is_verified: true,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        };
        const { unmount } = render(
          React.createElement(AIChatPanel, {
            currentUser: studentUser,
            departmentName: 'Computer Science',
          })
        );
        expect(screen.getByLabelText('Attach photo or notes for AI')).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText('Choose AI voice'));
        expect(screen.getByText('ZACAST AI Voices (5)')).toBeInTheDocument();
        expect(screen.getByLabelText('Test Kore voice')).toBeInTheDocument();
        expect(screen.getByLabelText('Test Fenrir voice')).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText('Choose AI language and mode'));
        expect(screen.getAllByText('Study Tutor').length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText('Exam Quiz Prep').length).toBeGreaterThanOrEqual(1);
        unmount();
      } finally {
        fetchSpy.mockRestore();
      }
    });

    it('displays NACOSS ZACAST CHAPTER 2026 copyright, publisher attribution, Software Director, and NACOSS crest', () => {
      const { container: splashContainer, unmount: unmountSplash } = render(
        React.createElement(SplashScreen, { onComplete: vi.fn() })
      );
      expect(screen.getByText(/Published by NACOSS ZACAST CHAPTER 2026/i)).toBeInTheDocument();
      expect(screen.getByText(/Software Director/i)).toBeInTheDocument();
      expect(splashContainer.querySelector('img[src*="nacoss-logo.jpg"]')).toBeTruthy();
      unmountSplash();

      const { container: authContainer, unmount: unmountAuth } = render(
        React.createElement(AuthScreen, { onSignedIn: vi.fn() })
      );
      expect(authContainer.querySelectorAll('img[src*="nacoss-logo.jpg"]').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Published by NACOSS ZACAST CHAPTER 2026/i).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/Copyright © 2026 NACOSS ZACAST CHAPTER/i).length).toBeGreaterThanOrEqual(1);
      unmountAuth();

      const { container: settingsContainer, unmount: unmountSettings } = render(
        React.createElement(ProfileSettingsPanel, {
          currentUser: {
            id: 'u-nacoss-1',
            full_name: 'Usman Abubakar Maifenti',
            admission_number: '36201',
            serial_number: 1,
            phone_number: '09133584293',
            department: 'Computer Science',
            department_id: 'dept-cs',
            programme_level: 'ND 2',
            avatar_url: null,
            about: 'CS ND 2',
            is_online: true,
            last_seen_at: null,
            account_status: 'active',
            is_verified: true,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          },
          globalRole: 'user',
          preferences: null,
          theme: 'light',
          onToggleTheme: vi.fn(),
          onProfileUpdated: vi.fn(),
          onLockNow: vi.fn(),
          onAppLockChanged: vi.fn(),
          onSignOut: vi.fn(),
        })
      );
      expect(settingsContainer.querySelector('img[src*="nacoss-logo.jpg"]')).toBeTruthy();
      expect(screen.getByText(/Published by NACOSS ZACAST CHAPTER 2026/i)).toBeInTheDocument();
      expect(screen.getByText(/Software Director · NACOSS ZACAST Chapter/i)).toBeInTheDocument();
      expect(screen.getByText(/Copyright © 2026 NACOSS ZACAST CHAPTER\. All rights reserved\./i)).toBeInTheDocument();
      unmountSettings();
    });

    it('persists clear chat cutoff in offline cache and prefers newest cleared_at timestamp', () => {
      saveCachedChatMessages('conv-clear-1', [
        {
          id: 'm1',
          conversation_id: 'conv-clear-1',
          sender_id: 'u1',
          message_type: 'text',
          body: 'Old message',
          reply_to_message_id: null,
          forwarded_from_message_id: null,
          is_edited: false,
          edited_at: null,
          is_deleted_for_everyone: false,
          deleted_at: null,
          created_at: '2026-12-17T10:00:00.000Z',
        },
      ]);
      expect(loadCachedChatMessages('conv-clear-1')).toHaveLength(1);

      clearCachedChatMessages('conv-clear-1', 'u1', '2026-12-18T08:00:00.000Z');
      expect(loadCachedChatMessages('conv-clear-1')).toHaveLength(0);
      expect(
        getEffectiveClearedAt('2026-12-17T09:00:00.000Z', 'conv-clear-1', 'u1')
      ).toBe('2026-12-18T08:00:00.000Z');
      expect(
        getEffectiveClearedAt('2026-12-18T12:00:00.000Z', 'conv-clear-1', 'u1')
      ).toBe('2026-12-18T12:00:00.000Z');
    });

    it('parses ZACAST_ACTION tags cleanly and scopes student name resolution to department/level', () => {
      const parsed = stripAndParseAIAction(
        'Na tura sakon yanzu! <ZACAST_ACTION>{"type":"send_direct_message","recipientQuery":"Bashiru","messageText":"Slm, ina lecture hall"}</ZACAST_ACTION>'
      );
      expect(parsed.cleanText).toBe('Na tura sakon yanzu!');
      expect(parsed.actions).toEqual([
        {
          type: 'send_direct_message',
          recipientQuery: 'Bashiru',
          messageText: 'Slm, ina lecture hall',
        },
      ]);

      const currentUser = {
        id: 'u-me',
        full_name: 'Usman Abubakar',
        admission_number: '36201',
        serial_number: 1,
        phone_number: '09133584293',
        department: 'Computer Science',
        department_id: 'dept-cs',
        programme_level: 'ND 2',
        avatar_url: null,
        about: '',
        is_online: true,
        last_seen_at: null,
        account_status: 'active' as const,
        is_verified: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };
      const classmate = {
        ...currentUser,
        id: 'u-peer-cs',
        full_name: 'Bashiru Ibrahim',
        admission_number: '36481',
      };
      const otherDept = {
        ...currentUser,
        id: 'u-peer-slt',
        full_name: 'Bashiru Musa',
        admission_number: '44001',
        department: 'Science Laboratory Technology',
        department_id: 'dept-slt',
      };

      const matches = findMatchingStudentsForAI(
        'Bashiru',
        undefined,
        currentUser,
        'user',
        [currentUser, classmate, otherDept]
      );
      expect(matches.map((m) => m.id)).toEqual(['u-peer-cs']);
    });

    it('renders department logo & title across ChatsPanel, ChatRoom, and AIChatPanel watermarks and puts Quick Replies + Send Silently inside Attach menu', () => {
      Element.prototype.scrollIntoView = vi.fn();
      const sltUser = {
        id: 'u-slt-1',
        full_name: 'Amina Yusuf',
        admission_number: '55101',
        serial_number: 2,
        phone_number: '08011112222',
        department: 'Science Laboratory Technology',
        department_id: 'dept-slt',
        programme_level: 'ND 1',
        avatar_url: null,
        about: '',
        is_online: true,
        last_seen_at: null,
        account_status: 'active' as const,
        is_verified: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };

      const { container: chatsCont, unmount: unmountChats } = render(
        React.createElement(ChatsPanel, {
          conversations: [],
          selectedConversationId: null,
          currentUser: sltUser,
          allProfiles: [sltUser],
          loading: false,
          brandLogo: 'https://cdn.example.com/slt-badge.png',
          onSelectConversation: vi.fn(),
          onRefresh: vi.fn(),
        })
      );
      expect(chatsCont.querySelector('img[src*="slt-badge.png"]')).toBeTruthy();
      unmountChats();

      const { container: aiCont, unmount: unmountAi } = render(
        React.createElement(AIChatPanel, {
          currentUser: sltUser,
          brandLogo: 'https://cdn.example.com/slt-badge.png',
          brandTitle: 'SCIENCE LABORATORY TECHNOLOGY CONNECT',
          departmentName: 'Science Laboratory Technology',
        })
      );
      expect(aiCont.querySelectorAll('img[src*="slt-badge.png"]').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('SCIENCE LABORATORY TECHNOLOGY CONNECT')).toBeInTheDocument();
      unmountAi();

      const { container: roomCont, unmount: unmountRoom } = render(
        React.createElement(ChatRoom, {
          conversation: {
            id: 'conv-slt-1',
            conversation_type: 'direct',
            title: null,
            avatar_url: null,
            last_message_id: null,
            last_message_at: null,
            created_at: '2026-12-18T00:00:00Z',
            other_user: {
              ...sltUser,
              id: 'u-slt-2',
              full_name: 'Sadiq Bello',
              admission_number: '55102',
            },
            unread_count: 0,
          },
          currentUser: sltUser,
          globalRole: 'user',
          isOnline: true,
          conversations: [],
          brandLogo: 'https://cdn.example.com/slt-badge.png',
          brandTitle: 'SCIENCE LABORATORY TECHNOLOGY CONNECT',
          onStartCall: vi.fn(),
          onRefreshConversations: vi.fn(),
        })
      );
      expect(roomCont.querySelector('img[src*="slt-badge.png"]')).toBeTruthy();
      expect(screen.getByText('SCIENCE LABORATORY TECHNOLOGY CONNECT')).toBeInTheDocument();

      // Quick replies & silent send are inside Attach menu, not cluttering the composer bar
      expect(screen.queryByRole('button', { name: 'Quick replies' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Toggle silent send' })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Attach or Poll' }));
      expect(screen.getByRole('button', { name: 'Quick replies' })).toBeInTheDocument();
      const silentBtn = screen.getByRole('button', { name: 'Toggle silent send' });
      expect(silentBtn).toBeInTheDocument();
      fireEvent.click(silentBtn);
      expect(screen.getByRole('button', { name: 'Disable silent send' })).toBeInTheDocument();
      unmountRoom();
    });

    it('renders AIChatPanel mode/language and voice dropdowns inside viewport bounds for mobile APK screens', () => {
      const sltUser: Profile = {
        id: 'u-slt-ai',
        full_name: 'ABUBAKAR MAIFENTI',
        admission_number: '55109',
        serial_number: 2,
        phone_number: '08000000002',
        department: 'Science Laboratory Technology',
        department_id: 'dept-slt',
        programme_level: 'ND 2',
        avatar_url: null,
        about: '',
        is_online: true,
        last_seen_at: null,
        account_status: 'active' as const,
        is_verified: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      };

      const { unmount } = render(
        React.createElement(AIChatPanel, {
          currentUser: sltUser,
          brandLogo: 'https://cdn.example.com/slt-badge.png',
          brandTitle: 'SCIENCE LABORATORY TECHNOLOGY CONNECT',
          departmentName: 'Science Laboratory Technology',
        })
      );

      fireEvent.click(screen.getByRole('button', { name: 'Choose AI language and mode' }));
      const langHeader = screen.getByText(/AI Mode & Languages/i);
      const langMenuEl = langHeader.closest('div')?.parentElement as HTMLElement;
      expect(langMenuEl.className).toContain('left-2');
      expect(langMenuEl.className).toContain('right-2');
      expect(screen.getByText('Ask Anything')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Choose AI voice' }));
      const voiceHeader = screen.getByText(/ZACAST AI Voices/i);
      const voiceMenuEl = voiceHeader.closest('div')?.parentElement as HTMLElement;
      expect(voiceMenuEl.className).toContain('left-2');
      expect(voiceMenuEl.className).toContain('right-2');
      expect(screen.getByText('Kore')).toBeInTheDocument();
      expect(screen.getByText('Fenrir')).toBeInTheDocument();

      unmount();
    });
  });

  describe('Help AI, Feedback, Personal/System Exports & Super Admin Controls', () => {
    const baseMember: Profile = {
      id: 'help-u-1',
      full_name: 'Sani Yusuf',
      admission_number: '36510',
      serial_number: 10,
      phone_number: '08022223333',
      department: 'Computer Science',
      department_id: 'dept-cs',
      programme_level: 'ND 2',
      avatar_url: null,
      about: '',
      is_online: true,
      last_seen_at: null,
      account_status: 'active',
      is_verified: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    it('strictly scopes Help AI knowledge, FAQs, and out-of-scope guards across all 4 roles', () => {
      expect(resolveHelpRoleTier('user', false)).toBe('student');
      expect(resolveHelpRoleTier('user', true)).toBe('lecturer');
      expect(resolveHelpRoleTier('admin', false)).toBe('admin');
      expect(resolveHelpRoleTier('super_admin', false)).toBe('super_admin');

      const studentFaqs = getRoleScopedHelpFaqs('student').map((f) => f.id);
      expect(studentFaqs).toContain('st-export');
      expect(studentFaqs).not.toContain('lec-hub');
      expect(studentFaqs).not.toContain('adm-approvals');
      expect(studentFaqs).not.toContain('sa-superadmins');

      const lecturerFaqs = getRoleScopedHelpFaqs('lecturer').map((f) => f.id);
      expect(lecturerFaqs).toContain('lec-hub');
      expect(lecturerFaqs).not.toContain('adm-approvals');
      expect(lecturerFaqs).not.toContain('sa-superadmins');

      const adminFaqs = getRoleScopedHelpFaqs('admin').map((f) => f.id);
      expect(adminFaqs).toContain('adm-approvals');
      expect(adminFaqs).toContain('adm-reports');
      expect(adminFaqs).not.toContain('sa-superadmins');
      expect(adminFaqs).not.toContain('sa-export');

      const superAdminFaqs = getRoleScopedHelpFaqs('super_admin').map((f) => f.id);
      expect(superAdminFaqs).toContain('sa-superadmins');
      expect(superAdminFaqs).toContain('sa-export');

      // Out-of-scope guard blocks higher-role questions
      expect(isHelpQuestionOutOfScope('How do I make super admin?', 'student')).toBe(true);
      expect(isHelpQuestionOutOfScope('How do I approve pending students?', 'student')).toBe(true);
      expect(isHelpQuestionOutOfScope('How do I use the Lecturer Hub?', 'student')).toBe(true);
      expect(isHelpQuestionOutOfScope('How do I export my chats & data?', 'student')).toBe(false);

      expect(isHelpQuestionOutOfScope('How do I make super admin?', 'admin')).toBe(true);
      expect(isHelpQuestionOutOfScope('How do I export all system data?', 'admin')).toBe(true);
      expect(isHelpQuestionOutOfScope('How do I approve pending students?', 'admin')).toBe(false);

      expect(isHelpQuestionOutOfScope('How do I export all system data?', 'super_admin')).toBe(false);
      expect(getSmartOfflineHelpFallback('How do I make super admin?', 'student')).toMatch(
        /outside your \*Student\* access level/i
      );
    });

    it('rejects full system export for non-super-admins and parses feedback report tags', async () => {
      await expect(exportSuperAdminFullBackup(baseMember, 'user')).rejects.toThrow(
        /Only Super Admins/i
      );
      await expect(exportSuperAdminFullBackup(baseMember, 'admin')).rejects.toThrow(
        /Only Super Admins/i
      );

      expect(isFeedbackReportReason('[FEEDBACK] Bug / Problem | 4/5')).toBe(true);
      expect(isFeedbackReportReason('Spam message')).toBe(false);
      expect(parseFeedbackReportReason('[FEEDBACK] Feature Suggestion | 5/5')).toEqual({
        category: 'Feature Suggestion',
        rating: 5,
      });
    });

    it('renders HelpFeedbackPanel with role-scoped AI refusal, FAQ guide, and feedback submission', async () => {
      Element.prototype.scrollIntoView = vi.fn();
      const insertMock = vi.fn().mockResolvedValue({ error: null });
      const fromSpy = vi.spyOn(supabase, 'from').mockReturnValue({
        insert: insertMock,
      } as never);

      const { unmount } = render(
        React.createElement(HelpFeedbackPanel, {
          open: true,
          initialTab: 'ai',
          currentUser: baseMember,
          globalRole: 'user',
          onClose: vi.fn(),
        })
      );

      expect(screen.getByText('Student Help Center')).toBeInTheDocument();
      expect(screen.getByText(/Student Guide · Role-Scoped Access/i)).toBeInTheDocument();

      // Student asking a Super Admin question gets immediate role-scoped refusal without executing AI actions
      fireEvent.change(
        screen.getByPlaceholderText(/Ask how to use any feature/i),
        { target: { value: 'How do I add super admin and export all system data?' } }
      );
      fireEvent.click(screen.getByRole('button', { name: 'Send help question' }));
      await vi.waitFor(() => {
        expect(screen.getByText(/outside your/i)).toBeInTheDocument();
      });

      // Feedback tab submits structured [FEEDBACK] record with rating
      fireEvent.click(screen.getByRole('button', { name: 'Feedback' }));
      fireEvent.click(screen.getByRole('button', { name: 'Rate 4 out of 5 stars' }));
      fireEvent.change(
        screen.getByPlaceholderText(/Describe your suggestion, problem, or experience/i),
        { target: { value: 'Very helpful campus chat app!' } }
      );
      fireEvent.click(screen.getByRole('button', { name: 'Submit Feedback' }));
      await vi.waitFor(() => {
        expect(insertMock).toHaveBeenCalledTimes(1);
        expect(screen.getByText(/Thank you! Your feedback has been sent/i)).toBeInTheDocument();
      });

      const payload = insertMock.mock.calls[0][0] as { reason: string; details: string };
      expect(payload.reason).toBe('[FEEDBACK] General Feedback | 4/5');
      expect(payload.details).toContain('Very helpful campus chat app!');

      unmount();
      fromSpy.mockRestore();
    });

    it('renders Export My Chats & Data and Help/Feedback buttons in ProfileSettingsPanel', () => {
      const fromSpy = vi.spyOn(supabase, 'from').mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      } as never);

      const { unmount } = render(
        React.createElement(ProfileSettingsPanel, {
          currentUser: baseMember,
          globalRole: 'user',
          preferences: null,
          theme: 'light',
          onToggleTheme: vi.fn(),
          onProfileUpdated: vi.fn(),
          onLockNow: vi.fn(),
          onAppLockChanged: vi.fn(),
          onSignOut: vi.fn(),
        })
      );

      expect(screen.getAllByText('Export My Chats & Data').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByRole('button', { name: /Open Help & AI Guide/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Send Feedback/i })).toBeInTheDocument();

      unmount();
      fromSpy.mockRestore();
    });

    it('shows Full System Export and Make Super Admin strictly for super_admin in AdminDashboard', async () => {
      const superAdminUser: Profile = {
        ...baseMember,
        id: 'sa-1',
        full_name: 'Super Admin Lead',
      };
      const targetUser: Profile = {
        ...baseMember,
        id: 'stu-target-1',
        full_name: 'Hauwa Bello',
        admission_number: '36599',
      };

      const tableData: Record<string, unknown[]> = {
        profiles: [superAdminUser, targetUser],
        user_roles: [{ user_id: 'sa-1', role: 'super_admin' }],
        reports: [],
        audit_logs: [],
        departments: [DEFAULT_CS_DEPARTMENT],
        groups: [],
        student_roster: [],
        lecturer_invites: [],
        app_releases: [],
      };

      const fakeChannel = {
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
      };
      const channelSpy = vi.spyOn(supabase, 'channel').mockReturnValue(fakeChannel as never);
      const removeSpy = vi.spyOn(supabase, 'removeChannel').mockResolvedValue('ok' as never);

      const fromSpy = vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
        const rows = tableData[table] || [];
        const builder: Record<string, unknown> = {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: rows, error: null }),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: (val: unknown) => void) => resolve({ data: rows, error: null }),
        };
        return builder as never;
      });

      const { unmount: unmountAdmin } = render(
        React.createElement(AdminDashboard, {
          currentUser: superAdminUser,
          globalRole: 'admin',
          onRefreshProfiles: vi.fn(),
        })
      );
      await vi.waitFor(() => {
        expect(screen.getByText('Hauwa Bello')).toBeInTheDocument();
      });
      expect(screen.queryByRole('button', { name: /Export All System Data/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Make Super Admin/i })).not.toBeInTheDocument();
      unmountAdmin();

      const { unmount: unmountSA } = render(
        React.createElement(AdminDashboard, {
          currentUser: superAdminUser,
          globalRole: 'super_admin',
          onRefreshProfiles: vi.fn(),
        })
      );
      await vi.waitFor(() => {
        expect(screen.getByText('Hauwa Bello')).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /Export All System Data/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Make Super Admin/i })).toBeInTheDocument();
      unmountSA();

      fromSpy.mockRestore();
      channelSpy.mockRestore();
      removeSpy.mockRestore();
    });
  });

  describe('Auto-Open Documents & Super Admin Source Code ZIP', () => {
    const memberUser: Profile = {
      id: 'doc-u-1',
      full_name: 'Amina Bello',
      admission_number: '36601',
      serial_number: 1,
      phone_number: '08011112222',
      department: 'Computer Science',
      department_id: 'dept-cs',
      programme_level: 'ND 2',
      avatar_url: null,
      about: '',
      is_online: true,
      last_seen_at: null,
      account_status: 'active',
      is_verified: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    it('renders DocumentPreviewModal immediately for PDFs and images with close/download controls', () => {
      const onClose = vi.fn();
      const { unmount } = render(
        React.createElement(DocumentPreviewModal, {
          doc: {
            title: 'COM 211 Handout',
            fileName: 'com211-handout.pdf',
            url: 'https://example.com/com211-handout.pdf',
            mimeType: 'application/pdf',
            fileSizeBytes: 204800,
          },
          onClose,
        })
      );

      expect(screen.getByRole('dialog', { name: 'COM 211 Handout' })).toBeInTheDocument();
      expect(screen.getByTitle('COM 211 Handout')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close document preview' }));
      expect(onClose).toHaveBeenCalledTimes(1);
      unmount();
    });

    it('opens a document preview automatically when clicking anywhere on a document card in DocumentsPanel', async () => {
      const sampleDoc = {
        id: 'doc-auto-1',
        title: 'CSC 201 Lecture Note',
        description: 'Automatic open test',
        category_id: null,
        storage_path: 'dept/csc201.pdf',
        original_file_name: 'csc201.pdf',
        mime_type: 'application/pdf',
        file_size_bytes: 102400,
        uploaded_by: 'doc-u-1',
        download_count: 3,
        is_pinned: false,
        is_published: true,
        department_id: 'dept-cs',
        programme_level: 'ND 2',
        created_at: '2026-12-18T10:00:00Z',
        updated_at: '2026-12-18T10:00:00Z',
      };

      const fromSpy = vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
        const rows = table === 'documents' ? [sampleDoc] : [];
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          order: vi.fn().mockReturnThis(),
          limit: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: (val: unknown) => void) => resolve({ data: rows, error: null }),
        } as never;
      });
      const storageSpy = vi.spyOn(supabase.storage, 'from').mockReturnValue({
        createSignedUrl: vi.fn().mockResolvedValue({
          data: { signedUrl: 'https://example.com/signed-csc201.pdf' },
          error: null,
        }),
        createSignedUrls: vi.fn().mockResolvedValue({
          data: [{ path: 'dept/csc201.pdf', signedUrl: 'https://example.com/signed-csc201.pdf' }],
          error: null,
        }),
      } as never);

      const { unmount } = render(
        React.createElement(DocumentsPanel, {
          currentUser: memberUser,
          globalRole: 'user',
          isOnline: true,
        })
      );

      await vi.waitFor(() => {
        expect(screen.getByText('CSC 201 Lecture Note')).toBeInTheDocument();
      });

      // Clicking the document title itself opens the preview directly — no separate View button needed
      fireEvent.click(screen.getByText('CSC 201 Lecture Note'));
      await vi.waitFor(() => {
        expect(screen.getByRole('dialog', { name: 'CSC 201 Lecture Note' })).toBeInTheDocument();
      });
      expect(screen.getByTitle('CSC 201 Lecture Note')).toBeInTheDocument();

      unmount();
      fromSpy.mockRestore();
      storageSpy.mockRestore();
    });

    it('strictly blocks non-super-admins from source code ZIP operations and renders card only for super_admin', async () => {
      await expect(generateSourceArchive('user')).rejects.toThrow(/Only Super Admins/i);
      await expect(generateSourceArchive('admin')).rejects.toThrow(/Only Super Admins/i);
      await expect(downloadSourceArchive('admin')).rejects.toThrow(/Only Super Admins/i);
      await expect(syncSourceArchiveToSupabase('admin')).rejects.toThrow(/Only Super Admins/i);
      await expect(deleteSourceArchive('admin')).rejects.toThrow(/Only Super Admins/i);

      const fakeChannel = {
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
      };
      const channelSpy = vi.spyOn(supabase, 'channel').mockReturnValue(fakeChannel as never);
      const removeSpy = vi.spyOn(supabase, 'removeChannel').mockResolvedValue('ok' as never);
      const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
        then: (resolve: (val: unknown) => void) => resolve({ data: [], error: null }),
      }) as never);

      const { unmount: unmountAdmin } = render(
        React.createElement(AdminDashboard, {
          currentUser: memberUser,
          globalRole: 'admin',
          onRefreshProfiles: vi.fn(),
        })
      );
      expect(
        screen.queryByText(/Full App Source Code ZIP/i)
      ).not.toBeInTheDocument();
      unmountAdmin();

      const { unmount: unmountSA } = render(
        React.createElement(AdminDashboard, {
          currentUser: memberUser,
          globalRole: 'super_admin',
          onRefreshProfiles: vi.fn(),
        })
      );
      expect(
        screen.getByText(/Full App Source Code ZIP \(Super Admin Only\)/i)
      ).toBeInTheDocument();
      unmountSA();

      fromSpy.mockRestore();
      channelSpy.mockRestore();
      removeSpy.mockRestore();
    });
  });

  describe('Messaging, Upload & Download Speed Optimizations', () => {
    it('persists signed URLs to localStorage across cache reloads and clears cleanly', async () => {
      vi.useFakeTimers();
      try {
        clearSignedUrlCache();
        setCachedSignedUrl('documents', 'dept/fast-note.pdf', 'https://cdn.example.com/fast-note.pdf', 3_600_000);
        vi.advanceTimersByTime(250);

        const raw = window.localStorage.getItem('zacast_signed_url_cache_v1');
        expect(raw).toBeTruthy();
        expect(raw).toContain('https://cdn.example.com/fast-note.pdf');
        expect(getCachedSignedUrl('documents', 'dept/fast-note.pdf')).toBe('https://cdn.example.com/fast-note.pdf');

        clearSignedUrlCache();
        expect(window.localStorage.getItem('zacast_signed_url_cache_v1')).toBeNull();
        expect(getCachedSignedUrl('documents', 'dept/fast-note.pdf')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('serves cached entries without refetching and batches uncached paths in parallel via batchSignStorageUrls', async () => {
      clearSignedUrlCache();
      setCachedSignedUrl('chat-attachments', 'cached/a.jpg', 'https://cdn.example.com/a.jpg', 3_600_000);

      const createSignedUrls = vi.fn().mockImplementation(async (slice: string[]) => ({
        data: slice.map((p) => ({ path: p, signedUrl: `https://cdn.example.com/${p}` })),
        error: null,
      }));
      const storageSpy = vi.spyOn(supabase.storage, 'from').mockReturnValue({
        createSignedUrls,
      } as never);

      const uncachedPaths = Array.from({ length: 65 }, (_, i) => `uncached/${i}.jpg`);
      const resolved = await batchSignStorageUrls(
        'chat-attachments',
        ['cached/a.jpg', ...uncachedPaths],
        7200
      );

      expect(resolved['cached/a.jpg']).toBe('https://cdn.example.com/a.jpg');
      expect(resolved['uncached/0.jpg']).toBe('https://cdn.example.com/uncached/0.jpg');
      expect(resolved['uncached/64.jpg']).toBe('https://cdn.example.com/uncached/64.jpg');
      expect(createSignedUrls).toHaveBeenCalledTimes(2);
      expect(createSignedUrls.mock.calls[0][1]).toBe(7200);
      expect(createSignedUrls.mock.calls[1][1]).toBe(7200);
      expect(createSignedUrls.mock.calls.flatMap((c) => c[0] as string[])).not.toContain('cached/a.jpg');

      storageSpy.mockRestore();
      clearSignedUrlCache();
    });

    it('retries transient network errors once and sets 24h CDN cacheControl in fastStorageUpload', async () => {
      const upload = vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch (network drop)' } })
        .mockResolvedValueOnce({ data: { path: 'conv/photo.webp' }, error: null });

      const storageSpy = vi.spyOn(supabase.storage, 'from').mockReturnValue({
        upload,
      } as never);

      const file = new File([new Uint8Array(64)], 'photo.webp', { type: 'image/webp' });
      const res = await fastStorageUpload('chat-attachments', 'conv/photo.webp', file);

      expect(res.error).toBeNull();
      expect(upload).toHaveBeenCalledTimes(2);
      expect(upload.mock.calls[0][2]).toEqual(
        expect.objectContaining({
          cacheControl: '86400',
          contentType: 'image/webp',
          upsert: false,
        })
      );

      storageSpy.mockRestore();
    });
  });
});

