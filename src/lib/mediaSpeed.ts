import { supabase } from './supabase';

interface CachedSignedEntry {
  url: string;
  expiresAt: number;
}

// Persistent client cache TTL: 50 minutes default (safe for 60m signed URLs),
// or caller-provided expiry minus 5 minute safety buffer.
const DEFAULT_CACHE_TTL_MS = 50 * 60 * 1000;
const STORAGE_CACHE_KEY = 'zacast_signed_url_cache_v1';
const MAX_CACHE_ENTRIES = 250;

const signedUrlCache = new Map<string, CachedSignedEntry>();
let cacheHydrated = false;
let persistTimer: number | null = null;

function hydrateCache(): void {
  if (cacheHydrated) return;
  cacheHydrated = true;
  if (typeof window === 'undefined') return;
  try {
    const raw = window.localStorage.getItem(STORAGE_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedSignedEntry>;
    const now = Date.now();
    for (const [k, entry] of Object.entries(parsed)) {
      if (entry && typeof entry.url === 'string' && entry.expiresAt > now) {
        signedUrlCache.set(k, entry);
      }
    }
  } catch {
    // Ignore storage read errors
  }
}

function schedulePersistCache(): void {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const now = Date.now();
      const entries: Array<[string, CachedSignedEntry]> = [];
      signedUrlCache.forEach((v, k) => {
        if (v.expiresAt > now) entries.push([k, v]);
      });
      // Keep the most recently expiring entries within cap
      if (entries.length > MAX_CACHE_ENTRIES) {
        entries.sort((a, b) => b[1].expiresAt - a[1].expiresAt);
        entries.length = MAX_CACHE_ENTRIES;
      }
      const obj: Record<string, CachedSignedEntry> = {};
      for (const [k, v] of entries) obj[k] = v;
      window.localStorage.setItem(STORAGE_CACHE_KEY, JSON.stringify(obj));
    } catch {
      // Ignore quota errors
    }
  }, 180);
}

function makeCacheKey(bucket: string, path: string): string {
  return `${bucket}:${path}`;
}

export function getCachedSignedUrl(bucket: string, path: string): string | null {
  hydrateCache();
  const key = makeCacheKey(bucket, path);
  const entry = signedUrlCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    signedUrlCache.delete(key);
    return null;
  }
  return entry.url;
}

export function setCachedSignedUrl(
  bucket: string,
  path: string,
  url: string,
  ttlMs = DEFAULT_CACHE_TTL_MS
): void {
  hydrateCache();
  signedUrlCache.set(makeCacheKey(bucket, path), {
    url,
    expiresAt: Date.now() + Math.max(60_000, ttlMs),
  });
  schedulePersistCache();
}

export function clearSignedUrlCache(): void {
  if (persistTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  signedUrlCache.clear();
  cacheHydrated = true;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(STORAGE_CACHE_KEY);
    } catch {
      // Ignore
    }
  }
}

/**
 * Resolves signed URLs in memory/localStorage cache first, then fetches only uncached paths
 * using parallel batched createSignedUrls requests for rapid media & document access.
 */
export async function batchSignStorageUrls(
  bucket: string,
  paths: string[],
  expiresInSeconds = 3600
): Promise<Record<string, string>> {
  hydrateCache();
  const result: Record<string, string> = {};
  const uncached: string[] = [];

  for (const rawPath of paths) {
    if (!rawPath) continue;
    const cached = getCachedSignedUrl(bucket, rawPath);
    if (cached) {
      result[rawPath] = cached;
    } else if (!uncached.includes(rawPath)) {
      uncached.push(rawPath);
    }
  }

  if (uncached.length === 0) return result;

  const ttlMs = Math.max(60_000, expiresInSeconds * 1000 - 5 * 60_000);
  const CHUNK_SIZE = 50;
  const chunks: string[][] = [];
  for (let i = 0; i < uncached.length; i += CHUNK_SIZE) {
    chunks.push(uncached.slice(i, i + CHUNK_SIZE));
  }

  await Promise.all(
    chunks.map(async (slice) => {
      try {
        const { data } = await supabase.storage.from(bucket).createSignedUrls(slice, expiresInSeconds);
        if (data) {
          for (const item of data) {
            if (item.path && item.signedUrl) {
              setCachedSignedUrl(bucket, item.path, item.signedUrl, ttlMs);
              result[item.path] = item.signedUrl;
            }
          }
        }
      } catch {
        // Ignore transient batch signing errors; caller falls back gracefully
      }
    })
  );

  return result;
}

export async function signSingleStorageUrl(
  bucket: string,
  path: string,
  expiresInSeconds = 3600
): Promise<string | null> {
  const cached = getCachedSignedUrl(bucket, path);
  if (cached) return cached;

  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  const ttlMs = Math.max(60_000, expiresInSeconds * 1000 - 5 * 60_000);
  setCachedSignedUrl(bucket, path, data.signedUrl, ttlMs);
  return data.signedUrl;
}

/**
 * Fast, resilient Supabase Storage upload with long CDN edge caching (24h)
 * and one automatic retry on transient network drops.
 */
export async function fastStorageUpload(
  bucket: string,
  storagePath: string,
  file: File | Blob,
  options?: { contentType?: string; cacheControl?: string; upsert?: boolean }
): Promise<{ error: { message: string } | null }> {
  const uploadOpts = {
    contentType: options?.contentType || (file instanceof File ? file.type : '') || 'application/octet-stream',
    cacheControl: options?.cacheControl || '86400',
    upsert: options?.upsert ?? false,
  };

  let lastErr: { message: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { error } = await supabase.storage.from(bucket).upload(storagePath, file, uploadOpts);
      if (!error) return { error: null };
      lastErr = { message: error.message || 'Upload failed.' };
      if (!/network|fetch|timeout|temporar|502|503|504|connection/i.test(lastErr.message)) {
        return { error: lastErr };
      }
    } catch (err) {
      lastErr = { message: err instanceof Error ? err.message : 'Network error during upload.' };
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  return { error: lastErr };
}

const SKIP_IMAGE_THRESHOLD_BYTES = 180 * 1024; // 180 KB for snappy mobile uploads
const MAX_IMAGE_DIMENSION = 1280;

/**
 * Fast client-side image optimization before upload.
 * Keeps PDFs, videos, audio, and small images (< 180 KB) untouched.
 * Guaranteed not to stall slow devices via a 2.5s timeout fallback.
 */
export async function compressImageForFastUpload(
  file: File,
  options?: { maxDimension?: number; quality?: number; skipBelowBytes?: number }
): Promise<File> {
  const maxDimension = options?.maxDimension ?? MAX_IMAGE_DIMENSION;
  const quality = options?.quality ?? 0.78;
  const skipBelow = options?.skipBelowBytes ?? SKIP_IMAGE_THRESHOLD_BYTES;

  if (!file.type.startsWith('image/')) return file;
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  if (file.size <= skipBelow) return file;
  if (typeof document === 'undefined') return file;

  const compressTask = async (): Promise<File> => {
    try {
      let sourceWidth = 0;
      let sourceHeight = 0;
      let drawSource: CanvasImageSource;
      let cleanupBitmap: (() => void) | null = null;

      if (typeof createImageBitmap === 'function') {
        const bitmap = await createImageBitmap(file);
        sourceWidth = bitmap.width;
        sourceHeight = bitmap.height;
        drawSource = bitmap;
        cleanupBitmap = () => bitmap.close?.();
      } else {
        const objectUrl = URL.createObjectURL(file);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = objectUrl;
          });
          sourceWidth = img.naturalWidth || img.width;
          sourceHeight = img.naturalHeight || img.height;
          drawSource = img;
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }

      if (!sourceWidth || !sourceHeight) {
        cleanupBitmap?.();
        return file;
      }

      const scale = Math.min(1, maxDimension / Math.max(sourceWidth, sourceHeight));
      const targetW = Math.max(1, Math.round(sourceWidth * scale));
      const targetH = Math.max(1, Math.round(sourceHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        cleanupBitmap?.();
        return file;
      }

      ctx.drawImage(drawSource, 0, 0, targetW, targetH);
      cleanupBitmap?.();

      const outputMime = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((b) => resolve(b), outputMime, quality);
      });

      if (!blob || blob.size >= file.size) {
        return file;
      }

      const ext = outputMime === 'image/webp' ? 'webp' : 'jpg';
      const baseName = file.name.replace(/\.[^.]+$/, '');
      return new File([blob], `${baseName}.${ext}`, {
        type: outputMime,
        lastModified: Date.now(),
      });
    } catch {
      return file;
    }
  };

  return Promise.race([
    compressTask(),
    new Promise<File>((resolve) => setTimeout(() => resolve(file), 2500)),
  ]);
}

/**
 * Extra-fast lightweight preset specifically for 24-hour Status photos so uploads finish quickly even on 3G.
 * Guarantees completion within 2.5 seconds by falling back to raw file if canvas compression stalls.
 */
export async function compressStatusImageFast(file: File): Promise<File> {
  return compressImageForFastUpload(file, {
    maxDimension: 1080,
    quality: 0.72,
    skipBelowBytes: 180 * 1024,
  });
}

export function triggerFastDownloadLink(url: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
