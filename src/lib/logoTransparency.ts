const processedLogoCache = new Map<string, string>();
const inflightLogoWork = new Map<string, Promise<string>>();

function isNearWhite(r: number, g: number, b: number, a: number): boolean {
  if (a < 25) return true;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return min >= 224 && max - min <= 34;
}

function colorDistance(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);
}

/**
 * Flood-fills uniform outer white/near-white (or matching uniform corner box)
 * from the image perimeter into alpha = 0 while preserving interior crest details.
 */
function stripOuterBackgroundFromImageData(imageData: ImageData): boolean {
  const { width, height, data } = imageData;
  if (width < 4 || height < 4) return false;

  const idxAt = (x: number, y: number) => (y * width + x) * 4;
  const corners = [
    idxAt(0, 0),
    idxAt(width - 1, 0),
    idxAt(0, height - 1),
    idxAt(width - 1, height - 1),
  ];

  // Check if corners already transparent
  let alreadyTransparent = 0;
  for (const c of corners) {
    if (data[c + 3] < 20) alreadyTransparent += 1;
  }
  if (alreadyTransparent === 4) {
    return false;
  }

  // Determine whether perimeter is near-white OR uniform solid box across all 4 corners
  const c0 = corners[0];
  const r0 = data[c0];
  const g0 = data[c0 + 1];
  const b0 = data[c0 + 2];
  const a0 = data[c0 + 3];

  const allCornersNearWhite = corners.every((c) =>
    isNearWhite(data[c], data[c + 1], data[c + 2], data[c + 3])
  );
  const allCornersMatchCorner0 =
    a0 > 220 &&
    corners.every(
      (c) =>
        data[c + 3] > 220 &&
        colorDistance(data[c], data[c + 1], data[c + 2], r0, g0, b0) <= 36
    );

  if (!allCornersNearWhite && !allCornersMatchCorner0) {
    return false;
  }

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  const matchesBackdrop = (px: number): boolean => {
    const o = px * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const a = data[o + 3];
    if (a < 20) return true;
    if (allCornersNearWhite) {
      return isNearWhite(r, g, b, a);
    }
    return colorDistance(r, g, b, r0, g0, b0) <= 44;
  };

  const enqueue = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const p = y * width + x;
    if (visited[p]) return;
    if (!matchesBackdrop(p)) return;
    visited[p] = 1;
    queue[tail++] = p;
  };

  for (let x = 0; x < width; x++) {
    enqueue(x, 0);
    enqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(0, y);
    enqueue(width - 1, y);
  }

  let removed = 0;
  while (head < tail) {
    const p = queue[head++];
    data[p * 4 + 3] = 0;
    removed += 1;

    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) enqueue(x - 1, y);
    if (x + 1 < width) enqueue(x + 1, y);
    if (y > 0) enqueue(x, y - 1);
    if (y + 1 < height) enqueue(x, y + 1);
  }

  if (removed === 0) return false;

  // Soft 1px feather on boundary pixels adjacent to erased background
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (visited[p]) continue;
      const o = p * 4;
      if (data[o + 3] === 0) continue;
      const adjTransparent =
        visited[p - 1] || visited[p + 1] || visited[p - width] || visited[p + width];
      if (!adjTransparent) continue;

      const dist = allCornersNearWhite
        ? Math.max(0, 255 - Math.min(data[o], data[o + 1], data[o + 2]))
        : colorDistance(data[o], data[o + 1], data[o + 2], r0, g0, b0);
      if (dist < 72) {
        data[o + 3] = Math.round((dist / 72) * data[o + 3]);
      }
    }
  }

  return true;
}

export async function makeLogoTransparentDataUrl(src: string): Promise<string> {
  const cleanSrc = (src || '').trim();
  if (!cleanSrc || typeof window === 'undefined' || typeof document === 'undefined') {
    return cleanSrc;
  }

  const cached = processedLogoCache.get(cleanSrc);
  if (cached) return cached;

  const inflight = inflightLogoWork.get(cleanSrc);
  if (inflight) return inflight;

  const job = new Promise<string>((resolve) => {
    try {
      const img = new Image();
      if (/^https?:/i.test(cleanSrc)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => {
        try {
          const maxDim = 512;
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const w = Math.max(1, Math.round((img.naturalWidth || 128) * scale));
          const h = Math.max(1, Math.round((img.naturalHeight || 128) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(cleanSrc);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          const changed = stripOuterBackgroundFromImageData(imageData);
          if (!changed) {
            processedLogoCache.set(cleanSrc, cleanSrc);
            resolve(cleanSrc);
            return;
          }
          ctx.putImageData(imageData, 0, 0);
          const out = canvas.toDataURL('image/png');
          processedLogoCache.set(cleanSrc, out);
          resolve(out);
        } catch {
          resolve(cleanSrc);
        }
      };
      img.onerror = () => resolve(cleanSrc);
      img.src = cleanSrc;
    } catch {
      resolve(cleanSrc);
    }
  }).finally(() => {
    inflightLogoWork.delete(cleanSrc);
  });

  inflightLogoWork.set(cleanSrc, job);
  return job;
}

export async function convertUploadedLogoToTransparentPng(file: File): Promise<File> {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !file.type.startsWith('image/')) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        resolve(file);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 512;
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
          const w = Math.max(1, Math.round((img.naturalWidth || 256) * scale));
          const h = Math.max(1, Math.round((img.naturalHeight || 256) * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(file);
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          stripOuterBackgroundFromImageData(imgData);
          ctx.putImageData(imgData, 0, 0);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                resolve(file);
                return;
              }
              const baseName = file.name.replace(/\.[^.]+$/, '') || 'department-logo';
              resolve(new File([blob], `${baseName}.png`, { type: 'image/png' }));
            },
            'image/png',
            0.95
          );
        } catch {
          resolve(file);
        }
      };
      img.onerror = () => resolve(file);
      img.src = dataUrl;
    };
    reader.onerror = () => resolve(file);
    reader.readAsDataURL(file);
  });
}
