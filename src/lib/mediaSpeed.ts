import { supabase } from './supabase';

interface CachedSignedEntry {
  url: string;
  expiresAt: number;
}

// 50 minutes client TTL for 60-minute Supabase signed URLs
const CACHE_TTL_MS = 50 * 60 * 1000;
const signedUrlCache = new Map<string, CachedSignedEntry>();

function makeCacheKey(bucket: string, path: string): string {
  return `${bucket}:${path}`;
}

export function getCachedSignedUrl(bucket: string, path: string): string | null {
  const key = makeCacheKey(bucket, path);
  const entry = signedUrlCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    signedUrlCache.delete(key);
    return null;
  }
  return entry.url;
}

export function setCachedSignedUrl(bucket: string, path: string, url: string): void {
  signedUrlCache.set(makeCacheKey(bucket, path), {
    url,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

export function clearSignedUrlCache(): void {
  signedUrlCache.clear();
}

/**
 * Resolves signed URLs in memory cache first, then fetches only uncached paths
 * using batched createSignedUrls requests for rapid media & document access.
 */
export async function batchSignStorageUrls(
  bucket: string,
  paths: string[],
  expiresInSeconds = 3600
): Promise<Record<string, string>> {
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

  // Chunk into batches of 50 to avoid overly large query payloads
  const CHUNK_SIZE = 50;
  for (let i = 0; i < uncached.length; i += CHUNK_SIZE) {
    const slice = uncached.slice(i, i + CHUNK_SIZE);
    try {
      const { data } = await supabase.storage.from(bucket).createSignedUrls(slice, expiresInSeconds);
      if (data) {
        for (const item of data) {
          if (item.path && item.signedUrl) {
            setCachedSignedUrl(bucket, item.path, item.signedUrl);
            result[item.path] = item.signedUrl;
          }
        }
      }
    } catch {
      // Ignore transient batch signing errors; caller falls back gracefully
    }
  }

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
  setCachedSignedUrl(bucket, path, data.signedUrl);
  return data.signedUrl;
}

const SKIP_IMAGE_THRESHOLD_BYTES = 350 * 1024; // 350 KB
const MAX_IMAGE_DIMENSION = 1600;

/**
 * Fast client-side image optimization before upload.
 * Keeps PDFs, videos, audio, and small images (< 350 KB) untouched.
 */
export async function compressImageForFastUpload(
  file: File,
  options?: { maxDimension?: number; quality?: number; skipBelowBytes?: number }
): Promise<File> {
  const maxDimension = options?.maxDimension ?? MAX_IMAGE_DIMENSION;
  const quality = options?.quality ?? 0.82;
  const skipBelow = options?.skipBelowBytes ?? SKIP_IMAGE_THRESHOLD_BYTES;

  if (!file.type.startsWith('image/')) return file;
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  if (file.size <= skipBelow) return file;
  if (typeof document === 'undefined') return file;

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
}

/**
 * Extra-fast lightweight preset specifically for 24-hour Status photos so uploads finish quickly even on 3G.
 * Guarantees completion within 2.5 seconds by falling back to raw file if canvas compression stalls.
 */
export async function compressStatusImageFast(file: File): Promise<File> {
  const timeoutFallback = new Promise<File>((resolve) => {
    setTimeout(() => resolve(file), 2500);
  });
  return Promise.race([
    compressImageForFastUpload(file, {
      maxDimension: 1080,
      quality: 0.72,
      skipBelowBytes: 200 * 1024,
    }),
    timeoutFallback,
  ]);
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
