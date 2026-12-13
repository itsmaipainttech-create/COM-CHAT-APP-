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

  // Case 1: markers are already inside the selection (e.g. "*hello*")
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

  // Case 2: markers sit immediately outside the selection (e.g. *[hello]*)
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

  // Otherwise wrap the core selection cleanly
  const wrapped = `${marker}${core}${marker}`;
  const nextText = text.slice(0, coreStart) + wrapped + text.slice(coreEnd);
  return {
    nextText,
    nextSelectionStart: coreStart + marker.length,
    nextSelectionEnd: coreStart + marker.length + core.length,
  };
}

export interface FormattedSegment {
  type: 'text' | 'bold' | 'italic' | 'strike' | 'code' | 'link';
  value: string;
}

const TOKEN_REGEX =
  /(`[^`\n]+`|\*(?=\S)[^\n*]*?\S\*|\*(?=\S)\S\*|_(?=\S)[^\n_]*?\S_|_(?=\S)\S_|~(?=\S)[^\n~]*?\S~|~(?=\S)\S~|https?:\/\/[^\s<>()]+)/g;

export function parseFormattedSegments(input: string): FormattedSegment[] {
  if (!input) return [];
  const segments: FormattedSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TOKEN_REGEX.lastIndex = 0;

  while ((match = TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: input.slice(lastIndex, match.index) });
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
    segments.push({ type: 'text', value: input.slice(lastIndex) });
  }
  return segments;
}

interface FormattedMessageTextProps {
  text: string;
  className?: string;
}

export function stripMarkdownMarkers(input: string): string {
  if (!input) return '';
  return parseFormattedSegments(input)
    .map((seg) => seg.value)
    .join('');
}

export const FormattedMessageText: React.FC<FormattedMessageTextProps> = ({
  text,
  className = '',
}) => {
  const segments = parseFormattedSegments(text);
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
        if (seg.type === 'link') {
          return (
            <a
              key={idx}
              href={seg.value}
              target="_blank"
              rel="noopener noreferrer"
              className="underline text-[#087A45] dark:text-emerald-400 break-all"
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
