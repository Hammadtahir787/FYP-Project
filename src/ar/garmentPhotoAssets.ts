import type { GarmentType } from '../types/product';
import { getGarmentTextureCanvas } from './garmentTexture';

const TEXTURE_SIZE = 1024;
const GARMENT_TYPES: GarmentType[] = ['tshirt', 'hoodie', 'polo', 'jacket'];

const loadedImagesBySrc = new Map<string, HTMLImageElement>();
const loadingSrcSet = new Set<string>();
const normalizedCustomCanvasCache = new Map<string, HTMLCanvasElement>();
const tintedCanvasCache = new Map<string, HTMLCanvasElement>();
const backCanvasCache = new Map<string, HTMLCanvasElement>();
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
  }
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
  const effectivePreserve =
    preserveOriginalColor || colorHex.toLowerCase() === 'original';
  const effectiveColorKey = effectivePreserve ? 'original' : colorHex.toLowerCase();
  const key = `${type}:${src}:${effectiveColorKey}:${loadedFlag}`;

  const cached = tintedCanvasCache.get(key);
  if (cached) return cached;

  if (!img) {
    // Fallback to procedural texture while loading
    return getGarmentTextureCanvas(
      type,
      effectivePreserve ? '#334155' : colorHex
    );
  }

  const baseSource: HTMLCanvasElement | HTMLImageElement = imageUrl
    ? getNormalizedCustomBase(src, img)
    : img;

  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  if (effectivePreserve) {
    ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    tintedCanvasCache.set(key, canvas);
    return canvas;
  }

  const { r, g, b } = hexToRgb(colorHex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  // 1. Draw base garment image
  ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

  // 2. Lift ultra-dark colors slightly before multiply so natural folds stay rich
  const lift = luminance < 0.2 ? 22 : luminance < 0.35 ? 10 : 0;
  const tr = Math.min(255, r + lift);
  const tg = Math.min(255, g + lift);
  const tb = Math.min(255, b + lift);

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgb(${tr}, ${tg}, ${tb})`;
  ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.restore();

  // 3. Restore subtle fabric sheen & fold highlights
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = luminance < 0.25 ? 0.14 : luminance < 0.6 ? 0.18 : 0.24;
  ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.restore();

  // 4. Mask strictly to the garment alpha channel
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(baseSource, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.restore();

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
  const ctx = canvas.getContext('2d');
  if (!ctx) return frontCanvas;

  ctx.save();
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frontCanvas, 0, 0, size, size);
  ctx.restore();

  // Sample clean chest fabric patch to cover front scoop/zipper/placket on back shell
  const patch = document.createElement('canvas');
  patch.width = 64;
  patch.height = 64;
  const pctx = patch.getContext('2d');
  if (pctx) {
    pctx.drawImage(
      frontCanvas,
      frontCanvas.width * 0.31,
      frontCanvas.height * 0.28,
      frontCanvas.width * 0.14,
      frontCanvas.height * 0.16,
      0,
      0,
      64,
      64
    );

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      size * 0.5,
      size * 0.165,
      size * 0.135,
      size * 0.085,
      0,
      0,
      Math.PI * 2
    );
    ctx.clip();
    ctx.drawImage(patch, size * 0.34, size * 0.07, size * 0.32, size * 0.2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.12)';
    ctx.fillRect(size * 0.34, size * 0.07, size * 0.32, size * 0.2);
    ctx.restore();

    if (type === 'polo' || type === 'jacket' || type === 'hoodie') {
      const centerStrip = ctx.createLinearGradient(size * 0.41, 0, size * 0.59, 0);
      centerStrip.addColorStop(0, 'rgba(0,0,0,0)');
      centerStrip.addColorStop(0.25, 'rgba(0,0,0,1)');
      centerStrip.addColorStop(0.75, 'rgba(0,0,0,1)');
      centerStrip.addColorStop(1, 'rgba(0,0,0,0)');

      const stripCanvas = document.createElement('canvas');
      stripCanvas.width = size;
      stripCanvas.height = size;
      const sctx = stripCanvas.getContext('2d');
      if (sctx) {
        sctx.drawImage(patch, size * 0.41, size * 0.16, size * 0.18, size * 0.78);
        sctx.globalCompositeOperation = 'destination-in';
        sctx.fillStyle = centerStrip;
        sctx.fillRect(size * 0.41, size * 0.16, size * 0.18, size * 0.78);

        ctx.save();
        ctx.globalAlpha = 0.9;
        ctx.drawImage(stripCanvas, 0, 0);
        ctx.restore();
      }
    }
  }

  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frontCanvas, 0, 0, size, size);
  ctx.restore();

  backCanvasCache.set(key, canvas);
  return canvas;
}
