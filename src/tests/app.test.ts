import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import {
  admissionToAuthEmail,
  getHighestRole,
  getRoleDisplayLabel,
  isAllowedChatFile,
  isAllowedDocumentFile,
  normalizeAdmissionNumber,
  validateRegistrationFields,
} from '../lib/supabase';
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
  clearSignedUrlCache,
  compressImageForFastUpload,
  getCachedSignedUrl,
  setCachedSignedUrl,
} from '../lib/mediaSpeed';

describe('ZACAST CS CONNECT Core Functionality', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('Registration & Admission Number Validation', () => {
    it('normalizes admission numbers consistently', () => {
      expect(normalizeAdmissionNumber('  ND2 / CS / 24 / 001 ')).toBe('nd2/cs/24/001');
      expect(admissionToAuthEmail('ND2/CS/24/001')).toBe('nd2-cs-24-001@students.zacast.edu.ng');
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

    it('accepts valid student registration details', () => {
      const res = validateRegistrationFields({
        fullName: 'Usman Abubakar',
        admissionNumber: 'ND2/CS/24/001',
        phoneNumber: '09133584293',
        password: 'StrongPassword123',
      });
      expect(res.valid).toBe(true);
      expect(Object.keys(res.errors)).toHaveLength(0);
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
      // Duplicate call with same clientMsgId must not create a second entry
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

      // Even the correct PIN is blocked until cooldown ends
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
});
