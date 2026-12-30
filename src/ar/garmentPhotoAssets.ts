import type { GarmentType } from '../types/product';
import { getGarmentTextureCanvas } from './garmentTexture';

const TEXTURE_SIZE = 1024;
const GARMENT_TYPES: GarmentType[] = [
  'tshirt',
  'shirt',
  'hoodie',
  'polo',
  'jacket',
];

const loadedImagesBySrc = new Map<string, HTMLImageElement>();
const loadingSrcSet = new Set<string>();
const loadedNormalsByType = new Map<GarmentType, HTMLCanvasElement>();
const loadingNormalTypes = new Set<GarmentType>();
const customNormalCache = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
const normalizedCustomCanvasCache = new Map<string, HTMLCanvasElement>();
const cleanColorCanvasCache = new Map<string, HTMLCanvasElement>();
const tintedCanvasCache = new Map<string, HTMLCanvasElement>();
const backCanvasCache = new Map<string, HTMLCanvasElement>();
const dominantRgbCache = new Map<string, [number, number, number]>();
const listeners = new Set<() => void>();
let preloadStarted = false;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 24, g: 24, b: 27 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function notifyListeners(): void {
  for (const cb of listeners) {
    cb();
  }
}

export function getBuiltInGarmentUrl(type: GarmentType): string {
  return `/garments/${type}.png`;
}

export function preloadGarmentPhotos(): void {
  if (preloadStarted || typeof Image === 'undefined') return;
  preloadStarted = true;

  for (const type of GARMENT_TYPES) {
    ensureGarmentPhotoLoaded(getBuiltInGarmentUrl(type));
    ensureGarmentNormalLoaded(type);
  }
}

export function ensureGarmentNormalLoaded(type: GarmentType): void {
  if (typeof Image === 'undefined') return;
  if (loadedNormalsByType.has(type) || loadingNormalTypes.has(type)) return;

  loadingNormalTypes.add(type);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    loadingNormalTypes.delete(type);
    const canvas = document.createElement('canvas');
    canvas.width = TEXTURE_SIZE;
    canvas.height = TEXTURE_SIZE;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
      loadedNormalsByType.set(type, canvas);
      notifyListeners();
    }
  };
  img.onerror = () => {
    loadingNormalTypes.delete(type);
  };
  img.src = `/garments/${type}_normal.png`;
}

function generateProceduralNormalCanvas(
  sourceCanvas: HTMLCanvasElement
): HTMLCanvasElement {
  const cached = customNormalCache.get(sourceCanvas);
  if (cached) return cached;

  const size = 256;
  const out = document.createElement('canvas');
  out.width = size;
  out.height = size;
  const octx = out.getContext('2d');
  if (!octx) return out;

  const work = document.createElement('canvas');
  work.width = size;
  work.height = size;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  if (!wctx) return out;

  wctx.drawImage(sourceCanvas, 0, 0, size, size);
  const srcData = wctx.getImageData(0, 0, size, size).data;
  const outImg = octx.createImageData(size, size);
  const dst = outImg.data;

  const lumaAt = (px: number, py: number): number => {
    const cx = Math.max(0, Math.min(size - 1, px));
    const cy = Math.max(0, Math.min(size - 1, py));
    const i = (cy * size + cx) * 4;
    if (srcData[i + 3] < 40) return 128;
    return 0.299 * srcData[i] + 0.587 * srcData[i + 1] + 0.114 * srcData[i + 2];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const a = srcData[i + 3];
      if (a < 20) {
        dst[i] = 128;
        dst[i + 1] = 128;
        dst[i + 2] = 255;
        dst[i + 3] = 0;
        continue;
      }
      const dx = (lumaAt(x + 1, y) - lumaAt(x - 1, y)) * 0.024;
      const dy = (lumaAt(x, y + 1) - lumaAt(x, y - 1)) * 0.024;
      const len = Math.hypot(-dx, -dy, 1) || 1;
      dst[i] = Math.max(0, Math.min(255, Math.round(((-dx / len) * 0.5 + 0.5) * 255)));
      dst[i + 1] = Math.max(0, Math.min(255, Math.round(((-dy / len) * 0.5 + 0.5) * 255)));
      dst[i + 2] = Math.max(0, Math.min(255, Math.round(((1 / len) * 0.5 + 0.5) * 255)));
      dst[i + 3] = a;
    }
  }
  octx.putImageData(outImg, 0, 0);
  customNormalCache.set(sourceCanvas, out);
  return out;
}

export function getGarmentNormalCanvas(
  type: GarmentType,
  imageUrl?: string,
  preserveOriginalColor = false,
  colorHex = '#18181b'
): HTMLCanvasElement | null {
  preloadGarmentPhotos();

  if (imageUrl) {
    if (
      imageUrl.includes('crewneck-sweatshirt') ||
      imageUrl.includes('henley-shirt') ||
      imageUrl.includes('pocket-tee')
    ) {
      ensureGarmentNormalLoaded('tshirt');
      return loadedNormalsByType.get('tshirt') ?? null;
    }
    if (
      imageUrl.includes('camp-shirt') ||
      imageUrl.includes('twill-overshirt')
    ) {
      ensureGarmentNormalLoaded('shirt');
      return loadedNormalsByType.get('shirt') ?? null;
    }
    if (!imageUrl.startsWith('/garments/')) {
      const base = getPhotographicGarmentCanvas(
        type,
        colorHex,
        imageUrl,
        preserveOriginalColor
      );
      return generateProceduralNormalCanvas(base);
    }
  }

  ensureGarmentNormalLoaded(type);
  return loadedNormalsByType.get(type) ?? null;
}

export function ensureGarmentPhotoLoaded(src: string): void {
  if (typeof Image === 'undefined' || !src) return;
  if (loadedImagesBySrc.has(src) || loadingSrcSet.has(src)) return;

  loadingSrcSet.add(src);
  const img = new Image();
  if (!src.startsWith('data:') && !src.startsWith('blob:')) {
    img.crossOrigin = 'anonymous';
  }
  img.onload = () => {
    loadingSrcSet.delete(src);
    loadedImagesBySrc.set(src, img);
    notifyListeners();
  };
  img.onerror = () => {
    loadingSrcSet.delete(src);
  };
  img.src = src;
}

export function subscribeGarmentPhotosLoaded(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function isGarmentPhotoLoaded(
  type: GarmentType,
  imageUrl?: string
): boolean {
  const src = imageUrl || getBuiltInGarmentUrl(type);
  return loadedImagesBySrc.has(src);
}

export interface BoundaryCropInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Flood-fills uniform light/white studio backgrounds from image edges (preserving white prints inside the garment)
 * and normalizes the extracted garment bounds into a 1024x1024 transparent canvas.
 */
export function normalizeExternalGarmentImage(
  img: HTMLImageElement | HTMLCanvasElement,
  removeBackground = true,
  cropInsets?: BoundaryCropInsets
): HTMLCanvasElement {
  const maxWork = 512;
  const rawW =
    img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const rawH =
    img instanceof HTMLImageElement
      ? img.naturalHeight || img.height
      : img.height;

  const topPct = Math.max(0, Math.min(0.4, cropInsets?.top ?? 0));
  const bottomPct = Math.max(0, Math.min(0.4, cropInsets?.bottom ?? 0));
  const leftPct = Math.max(0, Math.min(0.4, cropInsets?.left ?? 0));
  const rightPct = Math.max(0, Math.min(0.4, cropInsets?.right ?? 0));

  const cropX = Math.round(rawW * leftPct);
  const cropY = Math.round(rawH * topPct);
  const srcW = Math.max(1, Math.round(rawW * (1 - leftPct - rightPct)));
  const srcH = Math.max(1, Math.round(rawH * (1 - topPct - bottomPct)));

  const scale = Math.min(1, maxWork / Math.max(1, srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const wctx = work.getContext('2d', { willReadFrequently: true });
  if (!wctx) return work;

  wctx.drawImage(img, cropX, cropY, srcW, srcH, 0, 0, w, h);
  const imgData = wctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Check if the image already has meaningful transparency at corners
  const cornerIdx = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  let transparentCorners = 0;
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const idx of cornerIdx) {
    if (data[idx + 3] < 40) {
      transparentCorners += 1;
    }
    bgR += data[idx];
    bgG += data[idx + 1];
    bgB += data[idx + 2];
  }
  bgR /= 4;
  bgG /= 4;
  bgB /= 4;

  const shouldRemoveBg =
    removeBackground && transparentCorners < 2 && bgR + bgG + bgB > 540;

  if (shouldRemoveBg) {
    const visited = new Uint8Array(w * h);
    const queue = new Int32Array(w * h);
    let head = 0;
    let tail = 0;

    const isBgLike = (pIdx: number): boolean => {
      const o = pIdx * 4;
      const a = data[o + 3];
      if (a < 30) return true;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxChan = Math.max(r, g, b);
      const minChan = Math.min(r, g, b);
      const sat = maxChan - minChan;
      return (dist < 44 && sat < 36) || (luma > 232 && sat < 24);
    };

    const enqueue = (x: number, y: number) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const id = y * w + x;
      if (visited[id]) return;
      if (isBgLike(id)) {
        visited[id] = 1;
        queue[tail++] = id;
      }
    };

    for (let x = 0; x < w; x++) {
      enqueue(x, 0);
      enqueue(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      enqueue(0, y);
      enqueue(w - 1, y);
    }

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = Math.floor(cur / w);
      enqueue(cx + 1, cy);
      enqueue(cx - 1, cy);
      enqueue(cx, cy + 1);
      enqueue(cx, cy - 1);
    }

    for (let i = 0; i < w * h; i++) {
      if (visited[i]) {
        data[i * 4 + 3] = 0;
      } else {
        // Soften 1px fringe pixels touching removed background
        const x = i % w;
        const y = Math.floor(i / w);
        const touchesBg =
          (x > 0 && visited[i - 1]) ||
          (x < w - 1 && visited[i + 1]) ||
          (y > 0 && visited[i - w]) ||
          (y < h - 1 && visited[i + w]);
        if (touchesBg) {
          const o = i * 4;
          const luma = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
          if (luma > 205) {
            data[o + 3] = Math.round(data[o + 3] * 0.45);
          }
        }
      }
    }
    wctx.putImageData(imgData, 0, 0);
  }

  // Find bounding box of opaque garment pixels
  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 24) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const out = document.createElement('canvas');
  out.width = TEXTURE_SIZE;
  out.height = TEXTURE_SIZE;
  const octx = out.getContext('2d');
  if (!octx) return out;

  if (maxX <= minX || maxY <= minY) {
    octx.drawImage(work, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    return out;
  }

  const boxW = maxX - minX + 1;
  const boxH = maxY - minY + 1;
  const targetSpan = TEXTURE_SIZE * 0.86;
  const fit = Math.min(targetSpan / boxW, targetSpan / boxH);
  const drawW = boxW * fit;
  const drawH = boxH * fit;
  const dx = (TEXTURE_SIZE - drawW) / 2;
  const dy = TEXTURE_SIZE * 0.08 + (targetSpan - drawH) * 0.35;

  octx.drawImage(work, minX, minY, boxW, boxH, dx, dy, drawW, drawH);
  return out;
}

function getNormalizedCustomBase(src: string, img: HTMLImageElement): HTMLCanvasElement {
  const cached = normalizedCustomCanvasCache.get(src);
  if (cached) return cached;
  const normalized = normalizeExternalGarmentImage(img, true);
  normalizedCustomCanvasCache.set(src, normalized);
  return normalized;
}

export function getGarmentNormalSource(
  type: GarmentType,
  imageUrl?: string
): HTMLCanvasElement | undefined {
  const mappedType: GarmentType =
    imageUrl?.includes('crewneck-sweatshirt') ||
    imageUrl?.includes('henley-shirt') ||
    imageUrl?.includes('pocket-tee')
      ? 'tshirt'
      : imageUrl?.includes('camp-shirt') || imageUrl?.includes('twill-overshirt')
        ? 'shirt'
        : type;
  return loadedNormalsByType.get(mappedType);
}

/**
 * Returns the cached 1024x1024 color-tinted garment texture without CPU normal-map baking.
 * Used by WebGL2 GPU shader so color swaps happen in <3ms while GPU handles volumetric relighting.
 */
export function getCleanColorizedGarmentCanvas(
  type: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): HTMLCanvasElement {
  preloadGarmentPhotos();

  const src = imageUrl || getBuiltInGarmentUrl(type);
  ensureGarmentPhotoLoaded(src);

  const img = loadedImagesBySrc.get(src);
  const loadedFlag = img ? '1' : '0';
  const effectivePreserve =
    preserveOriginalColor || colorHex.toLowerCase() === 'original';
  const effectiveColorKey = effectivePreserve ? 'original' : colorHex.toLowerCase();
  const key = `${type}:${src}:${effectiveColorKey}:${loadedFlag}`;

  const cached = cleanColorCanvasCache.get(key);
  if (cached) return cached;

  if (!img) {
    return getGarmentTextureCanvas(
      type,
      effectivePreserve ? '#334155' : colorHex
    );
  }

  const isPrecalibratedAsset = !imageUrl || imageUrl.startsWith('/garments/');
  const baseSource: HTMLCanvasElement | HTMLImageElement = isPrecalibratedAsset
    ? img
    : getNormalizedCustomBase(src, img);

  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (effectivePreserve) {
    ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  } else {
    const { r, g, b } = hexToRgb(colorHex);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

    const lift = luminance < 0.2 ? 12 : luminance < 0.35 ? 6 : 0;
    const tr = Math.min(255, r + lift);
    const tg = Math.min(255, g + lift);
    const tb = Math.min(255, b + lift);

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = `rgb(${tr}, ${tg}, ${tb})`;
    ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = luminance < 0.25 ? 0.08 : luminance < 0.6 ? 0.15 : 0.2;
    ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    ctx.restore();
  }

  cleanColorCanvasCache.set(key, canvas);
  return canvas;
}

export function getPhotographicGarmentCanvas(
  type: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): HTMLCanvasElement {
  preloadGarmentPhotos();

  const src = imageUrl || getBuiltInGarmentUrl(type);
  ensureGarmentPhotoLoaded(src);

  const img = loadedImagesBySrc.get(src);
  const loadedFlag = img ? '1' : '0';
  const normalSource = img ? getGarmentNormalSource(type, imageUrl) : undefined;
  const normalFlag = normalSource ? '1' : '0';
  const effectivePreserve =
    preserveOriginalColor || colorHex.toLowerCase() === 'original';
  const effectiveColorKey = effectivePreserve ? 'original' : colorHex.toLowerCase();
  const key = `${type}:${src}:${effectiveColorKey}:${loadedFlag}:${normalFlag}`;

  const cached = tintedCanvasCache.get(key);
  if (cached) return cached;

  if (!img) {
    return getGarmentTextureCanvas(
      type,
      effectivePreserve ? '#334155' : colorHex
    );
  }

  const cleanColorCanvas = getCleanColorizedGarmentCanvas(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );

  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cleanColorCanvas, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

  // 5. One-time bake of 3D cylindrical ribcage depth + tangent-space normal map creases
  //    (zero per-frame CPU pixel loops while preserving rich fold depth & 100% solid interior opacity)
  let normalPixels: Uint8ClampedArray | null = null;
  let normW = 0;
  let normH = 0;
  if (normalSource) {
    const nctx = normalSource.getContext('2d', { willReadFrequently: true });
    if (nctx) {
      normW = normalSource.width;
      normH = normalSource.height;
      normalPixels = nctx.getImageData(0, 0, normW, normH).data;
    }
  }

  const bakedImg = ctx.getImageData(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  const d = bakedImg.data;
  const invW = 1 / TEXTURE_SIZE;
  const invH = 1 / TEXTURE_SIZE;
  // Soft studio key light slightly upper-right
  const lx = 0.22;
  const ly = -0.32;
  const lz = Math.sqrt(1 - lx * lx - ly * ly);
  const hLen = Math.hypot(lx, ly, lz + 1) || 1;
  const hx = lx / hLen;
  const hy = ly / hLen;
  const hz = (lz + 1) / hLen;

  for (let y = 0; y < TEXTURE_SIZE; y++) {
    const v = y * invH;
    const nyBase = -0.1 + 0.22 * Math.max(0, Math.min(1, (v - 0.15) / 0.5));
    const nRow = normalPixels
      ? Math.min(normH - 1, Math.floor(v * normH)) * normW
      : 0;

    for (let x = 0; x < TEXTURE_SIZE; x++) {
      const p = (y * TEXTURE_SIZE + x) * 4;
      const a = d[p + 3];
      if (a < 4) continue;

      const u = x * invW;
      const tx = Math.max(-1, Math.min(1, (u - 0.5) / 0.26));
      const cylNx = Math.sin(tx * 1.05) * 0.58;
      const cylNz = Math.sqrt(Math.max(0.22, 1 - cylNx * cylNx * 0.8));

      let nx = cylNx;
      let ny = nyBase;
      let nz = cylNz;
      if (normalPixels) {
        const np = (nRow + Math.min(normW - 1, Math.floor(u * normW))) * 4;
        if (normalPixels[np + 3] > 20) {
          const tnx = (normalPixels[np] / 255) * 2 - 1;
          const tny = (normalPixels[np + 1] / 255) * 2 - 1;
          const tnz = Math.max(0.2, (normalPixels[np + 2] / 255) * 2 - 1);
          nx += tnx * 0.52;
          ny -= tny * 0.52;
          nz *= 0.6 + 0.4 * tnz;
        }
      }
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const ndotl = Math.max(0.2, nx * lx + ny * ly + nz * lz);
      const sideFall = 1 - Math.pow(Math.max(0, (Math.abs(tx) - 0.6) / 0.4), 1.8) * 0.16;
      const ndoth = Math.max(0, nx * hx + ny * hy + nz * hz);
      const spec = Math.pow(ndoth, 18) * 14;
      const mul = (0.64 + 0.42 * ndotl) * sideFall;

      d[p] = Math.max(0, Math.min(255, Math.round(d[p] * mul + spec)));
      d[p + 1] = Math.max(0, Math.min(255, Math.round(d[p + 1] * mul + spec)));
      d[p + 2] = Math.max(0, Math.min(255, Math.round(d[p + 2] * mul + spec)));
      // Keep interior garment 100% opaque so zero underlying clothing shows through
      if (a >= 170) {
        d[p + 3] = 255;
      }
    }
  }
  ctx.putImageData(bakedImg, 0, 0);

  tintedCanvasCache.set(key, canvas);
  return canvas;
}

export function getBackGarmentCanvas(
  type: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): HTMLCanvasElement {
  const frontCanvas = getPhotographicGarmentCanvas(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  const src = imageUrl || getBuiltInGarmentUrl(type);
  const loadedFlag = isGarmentPhotoLoaded(type, imageUrl) ? '1' : '0';
  const effectiveColorKey =
    preserveOriginalColor || colorHex.toLowerCase() === 'original'
      ? 'original'
      : colorHex.toLowerCase();
  const key = `${type}:${src}:${effectiveColorKey}:${loadedFlag}`;

  const cached = backCanvasCache.get(key);
  if (cached) return cached;

  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return frontCanvas;

  // Base contour mirrored for accurate left/right sleeve and torso silhouette alignment
  ctx.save();
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frontCanvas, 0, 0, size, size);
  ctx.restore();

  // Sample clean solid torso cloth strips (outer torso bands free of front plackets/zippers/pockets)
  const imgData = ctx.getImageData(0, 0, size, size);
  const d = imgData.data;
  const copy = new Uint8ClampedArray(d);

  const torsoCenter = size * 0.5;
  const healStartY = Math.round(size * 0.14);
  const healEndY = Math.round(size * 0.90);

  for (let y = healStartY; y <= healEndY; y++) {
    // Cover center front closures (plackets/zippers/chest pockets/kangaroo pocket) cleanly
    const isPocketBand = y >= Math.round(size * 0.30) && y <= Math.round(size * 0.87);
    const halfSpan = isPocketBand ? Math.round(size * 0.21) : Math.round(size * 0.17);
    const x0 = Math.round(torsoCenter - halfSpan);
    const x1 = Math.round(torsoCenter + halfSpan);

    // Find solid clean cloth samples strictly outside center details
    let lr = 0, lg = 0, lb = 0, lc = 0;
    for (let sx = Math.max(4, x0 - 24); sx < x0 - 4; sx++) {
      const p = (y * size + sx) * 4;
      if (copy[p + 3] > 210) {
        lr += copy[p]; lg += copy[p + 1]; lb += copy[p + 2]; lc++;
      }
    }
    let rr = 0, rg = 0, rb = 0, rc = 0;
    for (let sx = x1 + 5; sx <= Math.min(size - 5, x1 + 24); sx++) {
      const p = (y * size + sx) * 4;
      if (copy[p + 3] > 210) {
        rr += copy[p]; rg += copy[p + 1]; rb += copy[p + 2]; rc++;
      }
    }

    if (lc === 0 && rc === 0) continue;
    if (lc === 0) { lr = rr; lg = rg; lb = rb; lc = rc; }
    if (rc === 0) { rr = lr; rg = lg; rb = lb; rc = lc; }
    lr /= lc; lg /= lc; lb /= lc;
    rr /= rc; rg /= rc; rb /= rc;

    for (let x = x0; x <= x1; x++) {
      const p = (y * size + x) * 4;
      if (copy[p + 3] < 25) continue;
      const t = (x - x0) / Math.max(1, x1 - x0);
      // Subtle upper back shoulder-blade curvature highlight
      const dome = Math.sin(t * Math.PI) * 5;
      const tr = Math.max(0, Math.min(255, lr * (1 - t) + rr * t + dome));
      const tg = Math.max(0, Math.min(255, lg * (1 - t) + rg * t + dome));
      const tb = Math.max(0, Math.min(255, lb * (1 - t) + rb * t + dome));

      const edgeDist = Math.min(x - x0, x1 - x, y - healStartY, healEndY - y);
      const blend = Math.min(1, edgeDist / 22);
      d[p] = Math.round(copy[p] * (1 - blend) + tr * blend);
      d[p + 1] = Math.round(copy[p + 1] * (1 - blend) + tg * blend);
      d[p + 2] = Math.round(copy[p + 2] * (1 - blend) + tb * blend);
    }
  }
  ctx.putImageData(imgData, 0, 0);

  // Raise anatomical rear collar band & fill front-only neck scoop cleanly so back views show proper nape collar
  const patch = document.createElement('canvas');
  patch.width = 64;
  patch.height = 64;
  const pctx = patch.getContext('2d');
  if (pctx) {
    pctx.drawImage(
      canvas,
      size * 0.31,
      size * 0.28,
      size * 0.12,
      size * 0.14,
      0,
      0,
      64,
      64
    );

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(size * 0.35, size * 0.105);
    ctx.quadraticCurveTo(size * 0.5, size * 0.088, size * 0.65, size * 0.105);
    ctx.quadraticCurveTo(size * 0.65, size * 0.21, size * 0.5, size * 0.215);
    ctx.quadraticCurveTo(size * 0.35, size * 0.21, size * 0.35, size * 0.105);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(patch, size * 0.34, size * 0.08, size * 0.32, size * 0.16);

    // Rear collarband edge seam + nape shade
    ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
    ctx.fillRect(size * 0.34, size * 0.08, size * 0.32, size * 0.032);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.18)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(size * 0.35, size * 0.118);
    ctx.quadraticCurveTo(size * 0.5, size * 0.132, size * 0.65, size * 0.118);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle horizontal rear back-yoke tailored seam for collared shirts & jackets
  if (type === 'shirt' || type === 'polo' || type === 'jacket') {
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(size * 0.28, size * 0.245);
    ctx.quadraticCurveTo(size * 0.5, size * 0.258, size * 0.72, size * 0.245);
    ctx.stroke();
    ctx.restore();
  }

  // Mask strictly to mirrored silhouette + raised rear nape collar
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frontCanvas, 0, 0, size, size);
  ctx.restore();

  backCanvasCache.set(key, canvas);
  return canvas;
}

/**
 * Samples the median/mean opaque fabric color across the clean chest region of the
 * active garment canvas (normalized sRGB [0..1]) so the 360° side wrap and neural
 * cloth vanishing pass match the exact rendered garment color & brightness.
 */
export function getGarmentDominantFabricRgb(
  type: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): [number, number, number] {
  const src = imageUrl || getBuiltInGarmentUrl(type);
  const loadedFlag = isGarmentPhotoLoaded(type, imageUrl) ? '1' : '0';
  const effectiveColorKey =
    preserveOriginalColor || colorHex.toLowerCase() === 'original'
      ? 'original'
      : colorHex.toLowerCase();
  const key = `${type}:${src}:${effectiveColorKey}:${loadedFlag}`;

  const cached = dominantRgbCache.get(key);
  if (cached) return cached;

  const canvas = getPhotographicGarmentCanvas(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    const rgb = hexToRgb(colorHex);
    return [rgb.r / 255, rgb.g / 255, rgb.b / 255];
  }

  const x0 = Math.floor(canvas.width * 0.34);
  const y0 = Math.floor(canvas.height * 0.36);
  const cw = Math.max(1, Math.floor(canvas.width * 0.32));
  const ch = Math.max(1, Math.floor(canvas.height * 0.26));

  let sr = 0;
  let sg = 0;
  let sb = 0;
  let count = 0;
  try {
    const px = ctx.getImageData(x0, y0, cw, ch).data;
    const step = 4 * 4;
    for (let i = 0; i < px.length; i += step) {
      if (px[i + 3] > 180) {
        sr += px[i];
        sg += px[i + 1];
        sb += px[i + 2];
        count += 1;
      }
    }
  } catch {
    // Fallback to hex if canvas is tainted
  }

  const result: [number, number, number] =
    count > 10
      ? [sr / count / 255, sg / count / 255, sb / count / 255]
      : (() => {
          const rgb = hexToRgb(colorHex);
          return [rgb.r / 255, rgb.g / 255, rgb.b / 255];
        })();

  dominantRgbCache.set(key, result);
  return result;
}
