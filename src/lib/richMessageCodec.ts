import { BUILTIN_GIFS, BUILTIN_STICKERS } from './stickerGifCatalog';

export const STATUS_REPLY_PREFIX = '__ZACAST_STATUS_REPLY__:';
export const LINK_CARD_PREFIX = '__ZACAST_LINK__:';
export const STICKER_PREFIX = '__ZACAST_STICKER__:';
export const GIF_PREFIX = '__ZACAST_GIF__:';

export interface StatusReplyPayload {
  statusId?: string;
  statusOwnerId?: string;
  statusOwnerName: string;
  statusType: 'text' | 'image' | 'video';
  statusExcerpt: string;
  replyText: string;
  isMineReply?: boolean;
}

export interface LinkCardPayload {
  heading: string;
  url: string;
  note?: string;
}

export interface StickerPayload {
  id: string;
  label: string;
  dataUrl?: string;
}

export interface GifPayload {
  id: string;
  label: string;
}

export function normalizeExternalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function encodeStatusReplyPayload(payload: StatusReplyPayload): string {
  return `${STATUS_REPLY_PREFIX}${JSON.stringify({
    statusId: payload.statusId || undefined,
    statusOwnerId: payload.statusOwnerId || undefined,
    statusOwnerName: payload.statusOwnerName.trim() || 'Status',
    statusType: payload.statusType || 'text',
    statusExcerpt: payload.statusExcerpt.trim().slice(0, 140),
    replyText: payload.replyText.trim(),
  })}`;
}

export function parseStatusReplyPayload(body: string | null | undefined): StatusReplyPayload | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (trimmed.startsWith(STATUS_REPLY_PREFIX)) {
    try {
      const parsed = JSON.parse(trimmed.slice(STATUS_REPLY_PREFIX.length)) as Partial<StatusReplyPayload>;
      if (typeof parsed.replyText === 'string' && parsed.replyText.trim()) {
        return {
          statusId: parsed.statusId,
          statusOwnerId: parsed.statusOwnerId,
          statusOwnerName: parsed.statusOwnerName || 'Status',
          statusType: parsed.statusType === 'image' || parsed.statusType === 'video' ? parsed.statusType : 'text',
          statusExcerpt: parsed.statusExcerpt || 'Status update',
          replyText: parsed.replyText.trim(),
        };
      }
    } catch {
      return null;
    }
  }

  // Backward compatibility with legacy plain-text status replies saved in DB:
  // e.g. Status reply ("COMPUTER SCIENCE LOGO"):\nAn amazing 😍 app
  const legacyMatch = trimmed.match(/^Status reply\s*\("([\s\S]*?)"\)\s*:\s*\n?([\s\S]+)$/i);
  if (legacyMatch) {
    const excerpt = (legacyMatch[1] || 'Status update').trim();
    const reply = (legacyMatch[2] || '').trim();
    const lowerExcerpt = excerpt.toLowerCase();
    const inferredType: 'text' | 'image' | 'video' =
      lowerExcerpt.includes('video')
        ? 'video'
        : lowerExcerpt.includes('photo') || lowerExcerpt.includes('image') || lowerExcerpt.includes('logo')
          ? 'image'
          : 'text';
    if (reply) {
      return {
        statusOwnerName: 'Status',
        statusType: inferredType,
        statusExcerpt: excerpt,
        replyText: reply,
      };
    }
  }
  return null;
}

export function encodeLinkCardPayload(payload: LinkCardPayload): string {
  const url = normalizeExternalUrl(payload.url);
  return `${LINK_CARD_PREFIX}${JSON.stringify({
    heading: payload.heading.trim() || url,
    url,
    note: payload.note?.trim() || undefined,
  })}`;
}

export function parseLinkCardPayload(body: string | null | undefined): LinkCardPayload | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed.startsWith(LINK_CARD_PREFIX)) return null;
  try {
    const parsed = JSON.parse(trimmed.slice(LINK_CARD_PREFIX.length)) as Partial<LinkCardPayload>;
    if (!parsed.url) return null;
    return {
      heading: parsed.heading?.trim() || parsed.url,
      url: normalizeExternalUrl(parsed.url),
      note: parsed.note?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

export function encodeStickerPayload(payload: StickerPayload): string {
  return `${STICKER_PREFIX}${JSON.stringify({
    id: payload.id,
    label: payload.label,
    ...(payload.dataUrl ? { dataUrl: payload.dataUrl } : {}),
  })}`;
}

export function parseStickerPayload(body: string | null | undefined): StickerPayload | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed.startsWith(STICKER_PREFIX)) return null;
  try {
    const parsed = JSON.parse(trimmed.slice(STICKER_PREFIX.length)) as Partial<StickerPayload>;
    if (!parsed.id) return null;
    const builtIn = BUILTIN_STICKERS.find((s) => s.id === parsed.id);
    return {
      id: parsed.id,
      label: parsed.label || builtIn?.label || 'Sticker',
      dataUrl: parsed.dataUrl,
    };
  } catch {
    return null;
  }
}

export function isStickerMessageBody(body: string | null | undefined): boolean {
  return Boolean(parseStickerPayload(body));
}

export function encodeGifPayload(payload: GifPayload): string {
  return `${GIF_PREFIX}${JSON.stringify({
    id: payload.id,
    label: payload.label,
  })}`;
}

export function parseGifPayload(body: string | null | undefined): GifPayload | null {
  if (!body) return null;
  const trimmed = body.trim();
  if (!trimmed.startsWith(GIF_PREFIX)) return null;
  try {
    const parsed = JSON.parse(trimmed.slice(GIF_PREFIX.length)) as Partial<GifPayload>;
    if (!parsed.id) return null;
    const builtIn = BUILTIN_GIFS.find((g) => g.id === parsed.id);
    return {
      id: parsed.id,
      label: parsed.label || builtIn?.label || 'GIF',
    };
  } catch {
    return null;
  }
}

export function formatRichMessagePreview(body: string | null | undefined): string | null {
  if (!body) return null;
  const statusReply = parseStatusReplyPayload(body);
  if (statusReply) {
    return `Replied to status: ${statusReply.replyText}`;
  }
  const linkCard = parseLinkCardPayload(body);
  if (linkCard) {
    return `🔗 ${linkCard.heading}`;
  }
  const sticker = parseStickerPayload(body);
  if (sticker) {
    return `Sticker: ${sticker.label}`;
  }
  const gif = parseGifPayload(body);
  if (gif) {
    return `GIF: ${gif.label}`;
  }
  return null;
}
