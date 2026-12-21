import type { GarmentType } from '../types/product';
import { getGarmentTextureCanvas } from './garmentTexture';

const TEXTURE_SIZE = 1024;
const GARMENT_TYPES: GarmentType[] = ['tshirt', 'hoodie', 'polo', 'jacket'];

const loadedImages = new Map<GarmentType, HTMLImageElement>();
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

export function preloadGarmentPhotos(): void {
  if (preloadStarted || typeof Image === 'undefined') return;
  preloadStarted = true;

  for (const type of GARMENT_TYPES) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      loadedImages.set(type, img);
      // Notify subscribers (AR scene / storefront previews) to swap in photorealistic texture
      for (const cb of listeners) {
        cb();
      }
    };
    img.src = `/garments/${type}.png`;
  }
}

export function subscribeGarmentPhotosLoaded(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function isGarmentPhotoLoaded(type: GarmentType): boolean {
  return loadedImages.has(type);
}

export function getPhotographicGarmentCanvas(
  type: GarmentType,
  colorHex: string
): HTMLCanvasElement {
  preloadGarmentPhotos();

  const img = loadedImages.get(type);
  const loadedFlag = img ? '1' : '0';
  const key = `${type}:${colorHex.toLowerCase()}:${loadedFlag}`;

  const cached = tintedCanvasCache.get(key);
  if (cached) return cached;

  if (!img) {
    return getGarmentTextureCanvas(type, colorHex);
  }

  const canvas = document.createElement('canvas');
  canvas.width = TEXTURE_SIZE;
  canvas.height = TEXTURE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const { r, g, b } = hexToRgb(colorHex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  // 1. Draw base studio ghost-mannequin photo
  ctx.drawImage(img, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);

  // 2. Lift ultra-dark colors slightly before multiply so natural photographic folds stay rich
  const lift = luminance < 0.2 ? 22 : luminance < 0.35 ? 10 : 0;
  const tr = Math.min(255, r + lift);
  const tg = Math.min(255, g + lift);
  const tb = Math.min(255, b + lift);

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = `rgb(${tr}, ${tg}, ${tb})`;
  ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.restore();

  // 3. Restore subtle photographic fabric sheen & fold highlights
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = luminance < 0.25 ? 0.14 : luminance < 0.6 ? 0.18 : 0.24;
  ctx.drawImage(img, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.restore();

  // 4. Mask strictly to the original photographic garment alpha channel
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(img, 0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
  ctx.restore();

  tintedCanvasCache.set(key, canvas);
  return canvas;
}

export function getBackGarmentCanvas(
  type: GarmentType,
  colorHex: string
): HTMLCanvasElement {
  const frontCanvas = getPhotographicGarmentCanvas(type, colorHex);
  const loadedFlag = isGarmentPhotoLoaded(type) ? '1' : '0';
  const key = `${type}:${colorHex.toLowerCase()}:${loadedFlag}`;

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
