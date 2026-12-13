import React from 'react';

export type TextFormatType = 'bold' | 'italic' | 'strike' | 'code';

const MARKER_MAP: Record<TextFormatType, string> = {
  bold: '*',
  italic: '_',
  strike: '~',
  code: '`',
};

export interface FormatSelectionResult {
  nextText: string;
  nextSelectionStart: number;
  nextSelectionEnd: number;
}

/**
 * Wraps or unwraps the highlighted text range in WhatsApp-style markers
 * (*bold*, _italic_, ~strikethrough~, `monospace`), preserving leading/trailing whitespace.
 */
export function applyMarkdownFormat(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  format: TextFormatType
): FormatSelectionResult {
  const start = Math.max(0, Math.min(selectionStart, selectionEnd));
  const end = Math.max(start, Math.max(selectionStart, selectionEnd));
  const marker = MARKER_MAP[format];

  if (start === end) {
    return { nextText: text, nextSelectionStart: start, nextSelectionEnd: end };
  }

  const selected = text.slice(start, end);
  const leadingMatch = selected.match(/^\s*/)?.[0] ?? '';
  const trailingMatch = selected.match(/\s*$/)?.[0] ?? '';
  const coreStart = start + leadingMatch.length;
  const coreEnd = end - trailingMatch.length;

  if (coreEnd <= coreStart) {
    return { nextText: text, nextSelectionStart: start, nextSelectionEnd: end };
  }

  const core = text.slice(coreStart, coreEnd);

  if (
    core.length >= marker.length * 2 &&
    core.startsWith(marker) &&
    core.endsWith(marker)
  ) {
    const inner = core.slice(marker.length, core.length - marker.length);
    const nextText = text.slice(0, coreStart) + inner + text.slice(coreEnd);
    return {
      nextText,
      nextSelectionStart: coreStart,
      nextSelectionEnd: coreStart + inner.length,
    };
  }

  const beforeChar = coreStart >= marker.length ? text.slice(coreStart - marker.length, coreStart) : '';
  const afterChar = text.slice(coreEnd, coreEnd + marker.length);
  if (beforeChar === marker && afterChar === marker) {
    const nextText =
      text.slice(0, coreStart - marker.length) +
      core +
      text.slice(coreEnd + marker.length);
    return {
      nextText,
      nextSelectionStart: coreStart - marker.length,
      nextSelectionEnd: coreStart - marker.length + core.length,
    };
  }

  const wrapped = `${marker}${core}${marker}`;
  const nextText = text.slice(0, coreStart) + wrapped + text.slice(coreEnd);
  return {
    nextText,
    nextSelectionStart: coreStart + marker.length,
    nextSelectionEnd: coreStart + marker.length + core.length,
  };
}

export interface FormattedSegment {
  type: 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'link' | 'mention';
  value: string;
}

const TOKEN_REGEX =
  /(`[^`\n]+`|\*(?=\S)[^\n*]*?\S\*|\*(?=\S)\S\*|_(?=\S)[^\n_]*?\S_|_(?=\S)\S_|~(?=\S)[^\n~]*?\S~|~(?=\S)\S~|https?:\/\/[^\s<>()]+)/g;

function splitPlainTextWithMentions(
  chunk: string,
  mentionNames: string[] = []
): FormattedSegment[] {
  if (!chunk) return [];
  const normalizedKnown = mentionNames
    .map((n) => n.trim())
    .filter((n) => n.length >= 2)
    .sort((a, b) => b.length - a.length);

  const out: FormattedSegment[] = [];
  let cursor = 0;

  while (cursor < chunk.length) {
    const atIndex = chunk.indexOf('@', cursor);
    if (atIndex === -1) {
      out.push({ type: 'text', value: chunk.slice(cursor) });
      break;
    }

    // Require whitespace/start before '@' so emails like a@b.com aren't treated as mentions
    if (atIndex > 0 && !/[\s(\["']/.test(chunk[atIndex - 1])) {
      out.push({ type: 'text', value: chunk.slice(cursor, atIndex + 1) });
      cursor = atIndex + 1;
      continue;
    }

    if (atIndex > cursor) {
      out.push({ type: 'text', value: chunk.slice(cursor, atIndex) });
    }

    const afterAt = chunk.slice(atIndex + 1);
    let matchedLen = 0;

    if (afterAt.toLowerCase().startsWith('everyone') && (afterAt.length === 8 || !/\w/.test(afterAt[8]))) {
      matchedLen = 8;
    } else {
      for (const name of normalizedKnown) {
        if (afterAt.toLowerCase().startsWith(name.toLowerCase())) {
          const nextChar = afterAt[name.length];
          if (!nextChar || /[\s.,!?;:)\]]/.test(nextChar)) {
            matchedLen = name.length;
            break;
          }
        }
      }
      if (matchedLen === 0) {
        const fallback = afterAt.match(/^([A-Za-z0-9][A-Za-z0-9._-]{1,29})/);
        if (fallback) matchedLen = fallback[1].length;
      }
    }

    if (matchedLen > 0) {
      out.push({ type: 'mention', value: chunk.slice(atIndex, atIndex + 1 + matchedLen) });
      cursor = atIndex + 1 + matchedLen;
    } else {
      out.push({ type: 'text', value: '@' });
      cursor = atIndex + 1;
    }
  }

  return out;
}

export function parseFormattedSegments(
  input: string,
  mentionNames: string[] = []
): FormattedSegment[] {
  if (!input) return [];
  const segments: FormattedSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_REGEX.lastIndex = 0;

  while ((match = TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push(...splitPlainTextWithMentions(input.slice(lastIndex, match.index), mentionNames));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      segments.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('*') && token.endsWith('*') && token.length >= 2) {
      segments.push({ type: 'bold', value: token.slice(1, -1) });
    } else if (token.startsWith('_') && token.endsWith('_') && token.length >= 2) {
      segments.push({ type: 'italic', value: token.slice(1, -1) });
    } else if (token.startsWith('~') && token.endsWith('~') && token.length >= 2) {
      segments.push({ type: 'strike', value: token.slice(1, -1) });
    } else if (token.startsWith('http://') || token.startsWith('https://')) {
      segments.push({ type: 'link', value: token });
    } else {
      segments.push({ type: 'text', value: token });
    }
    lastIndex = TOKEN_REGEX.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push(...splitPlainTextWithMentions(input.slice(lastIndex), mentionNames));
  }
  return segments;
}

export function stripMarkdownMarkers(input: string): string {
  if (!input) return '';
  return parseFormattedSegments(input)
    .map((seg) => seg.value)
    .join('');
}

/**
 * Returns 1..3 when text contains ONLY 1 to 3 standalone emojis (WhatsApp jumbo emoji style),
 * otherwise returns 0.
 */
export function getStandaloneEmojiCount(input: string | null | undefined): number {
  const trimmed = (input || '').trim();
  if (!trimmed || trimmed.length > 24) return 0;

  // Strip whitespace & variation selectors / ZWJ sequences per grapheme via Intl.Segmenter if available
  const noSpaces = trimmed.replace(/\s+/g, '');
  if (!noSpaces) return 0;

  let graphemes: string[] = [];
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
    graphemes = Array.from(segmenter.segment(noSpaces), (s) => s.segment);
  } else {
    graphemes = Array.from(noSpaces);
  }

  if (graphemes.length < 1 || graphemes.length > 3) return 0;
  const emojiRegex = /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*$/u;
  const allEmoji = graphemes.every((g) => emojiRegex.test(g));
  return allEmoji ? graphemes.length : 0;
}

export function extractMentionedIds<T extends { id: string; full_name: string }>(
  text: string,
  candidates: T[]
): string[] {
  if (!text.includes('@')) return [];
  const lower = text.toLowerCase();
  if (/(^|\s)@everyone\b/i.test(text)) {
    return candidates.map((c) => c.id);
  }
  const ids = new Set<string>();
  for (const c of candidates) {
    const cleanName = c.full_name.trim().toLowerCase();
    if (!cleanName) continue;
    if (lower.includes(`@${cleanName}`)) {
      ids.add(c.id);
    }
  }
  return Array.from(ids);
}

interface FormattedMessageTextProps {
  text: string;
  className?: string;
  mentionNames?: string[];
}

export const FormattedMessageText: React.FC<FormattedMessageTextProps> = ({
  text,
  className = '',
  mentionNames = [],
}) => {
  const segments = parseFormattedSegments(text, mentionNames);
  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.type === 'bold') {
          return (
            <strong key={idx} className="font-bold">
              {seg.value}
            </strong>
          );
        }
        if (seg.type === 'italic') {
          return (
            <em key={idx} className="italic">
              {seg.value}
            </em>
          );
        }
        if (seg.type === 'strike') {
          return (
            <s key={idx} className="line-through opacity-85">
              {seg.value}
            </s>
          );
        }
        if (seg.type === 'code') {
          return (
            <code
              key={idx}
              className="px-1.5 py-0.5 rounded bg-black/10 dark:bg-white/15 font-mono text-[0.88em]"
            >
              {seg.value}
            </code>
          );
        }
        if (seg.type === 'mention') {
          return (
            <span
              key={idx}
              className="font-semibold text-[#087A45] dark:text-[#53BDEB] bg-[#087A45]/10 dark:bg-[#00A884]/15 px-1 py-0.5 rounded"
            >
              {seg.value}
            </span>
          );
        }
        if (seg.type === 'link') {
          return (
            <a
              key={idx}
              href={seg.value}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-[#087A45] dark:text-[#53BDEB] break-all"
            >
              {seg.value}
            </a>
          );
        }
        return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
      })}
    </span>
  );
};
