import type { GarmentType } from '../types/product';
import { getGarmentTextureCanvas } from './garmentTexture';

const TEXTURE_SIZE = 1024;
const GARMENT_TYPES: GarmentType[] = ['tshirt', 'hoodie', 'polo', 'jacket'];

const loadedImages = new Map<GarmentType, HTMLImageElement>();
const tintedCanvasCache = new Map<string, HTMLCanvasElement>();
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
