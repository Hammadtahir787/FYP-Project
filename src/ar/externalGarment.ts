import { DEFAULT_CATALOG_SIZES, UPPER_BODY_CATEGORY_LABELS } from '../data/products';
import type { GarmentType, Product, SleeveType } from '../types/product';
import {
  normalizeExternalGarmentImage,
  type BoundaryCropInsets,
} from './garmentPhotoAssets';

export interface RemoteImageFetchResult {
  dataUrl: string;
  cachedUrl?: string;
  sourceFormat?: string;
  width?: number;
  height?: number;
  cached?: boolean;
}

const SUPPORTED_UPLOAD_MIME_PREFIXES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
];

const FRIENDLY_PROXY_ERRORS: Record<string, string> = {
  INVALID_URL: 'URL is not valid. Please paste a valid http:// or https:// image address.',
  BLOCKED_HOST: 'Source host blocked for security (private, local, or restricted network).',
  SOURCE_UNAVAILABLE: 'Source website blocked access or could not be reached.',
  IMAGE_NOT_FOUND: 'Image was not found at that URL (404).',
  NOT_AN_IMAGE: 'Link points to a webpage or non-image content instead of an image.',
  UNSUPPORTED_FORMAT: 'Unsupported image format. Supported formats: JPEG, PNG, WebP, GIF, AVIF.',
  IMAGE_TOO_LARGE: 'Image exceeds the 15 MB size limit or safe resolution bounds.',
  FETCH_TIMEOUT: 'Network timeout while fetching the image.',
  IMAGE_PROCESSING_FAILED: 'Downloaded file could not be decoded as a valid image.',
  RATE_LIMIT_EXCEEDED: 'Too many requests. Please wait a moment and try again.',
};

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const mime = file.type.toLowerCase();
    const hasImageExt = /\.(png|jpe?g|webp|gif|avif)$/i.test(file.name);
    if (!mime.startsWith('image/') && !hasImageExt) {
      reject(
        new Error(
          'Unsupported image format. Please choose a JPEG, PNG, WebP, GIF, or AVIF image.'
        )
      );
      return;
    }
    if (
      mime &&
      mime.startsWith('image/') &&
      !SUPPORTED_UPLOAD_MIME_PREFIXES.includes(mime)
    ) {
      reject(
        new Error(
          'Unsupported image format. Please choose a JPEG, PNG, WebP, GIF, or AVIF image.'
        )
      );
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('Image exceeds the 15 MB size limit.'));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the image file.'));
    reader.readAsDataURL(file);
  });
}

export function extractDroppedImageUrl(dt: DataTransfer): string | null {
  const html = dt.getData('text/html');
  let htmlImgUrl: string | null = null;
  if (html) {
    const match = /<img[^>]+src=["']([^"']+)["']/i.exec(html);
    if (match?.[1]) {
      const candidate = match[1].replace(/&amp;/g, '&').trim();
      if (/^(https?:\/\/|data:image\/)/i.test(candidate)) {
        htmlImgUrl = candidate;
      }
    }
  }

  const uriList = dt.getData('text/uri-list')?.trim();
  if (uriList) {
    const firstLine = uriList
      .split(/\r?\n/)
      .find((line) => line.trim() && !line.startsWith('#'))
      ?.trim();
    if (firstLine && /^https?:\/\//i.test(firstLine)) {
      // When dragging from Google Images results, the link may point to /imgres without direct image bytes while <img src> holds the thumbnail
      const isGoogleSearchPage =
        /google\.[a-z.]+\/(search|imgres)/i.test(firstLine) &&
        !/[?&]imgurl=/i.test(firstLine);
      if (isGoogleSearchPage && htmlImgUrl) {
        return htmlImgUrl;
      }
      return firstLine;
    }
  }

  if (htmlImgUrl) {
    return htmlImgUrl;
  }

  const plain = dt.getData('text/plain')?.trim();
  if (plain && /^(https?:\/\/|data:image\/)/i.test(plain)) {
    return plain;
  }

  return null;
}

export async function fetchRemoteImage(
  url: string
): Promise<RemoteImageFetchResult> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error(FRIENDLY_PROXY_ERRORS.INVALID_URL);
  }

  if (/^data:image\//i.test(trimmed)) {
    if (
      !/^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,[a-z0-9+/=\s]+$/i.test(
        trimmed
      )
    ) {
      throw new Error(FRIENDLY_PROXY_ERRORS.UNSUPPORTED_FORMAT);
    }
    return { dataUrl: trimmed, sourceFormat: 'inline', cached: false };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 20_000);

  try {
    const resp = await fetch('/api/image-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: trimmed }),
      signal: controller.signal,
    });

    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error('Image proxy returned an unexpected response.');
    }

    const payload = (await resp.json()) as {
      ok: boolean;
      code?: string;
      dataUrl?: string;
      cachedUrl?: string;
      sourceFormat?: string;
      width?: number;
      height?: number;
      cached?: boolean;
      error?: string;
    };

    if (!resp.ok || !payload.ok || !payload.dataUrl) {
      const fallback =
        (payload.code && FRIENDLY_PROXY_ERRORS[payload.code]) ||
        'Could not fetch garment image from that URL.';
      throw new Error(payload.error || fallback);
    }

    return {
      dataUrl: payload.dataUrl,
      cachedUrl: payload.cachedUrl,
      sourceFormat: payload.sourceFormat,
      width: payload.width,
      height: payload.height,
      cached: payload.cached,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(FRIENDLY_PROXY_ERRORS.FETCH_TIMEOUT);
    }
    throw err instanceof Error
      ? err
      : new Error('Could not fetch garment image from that URL.');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchRemoteImageAsDataUrl(url: string): Promise<string> {
  const result = await fetchRemoteImage(url);
  return result.dataUrl;
}

export async function resolveDataTransferToDataUrl(
  dt: DataTransfer
): Promise<string> {
  const file = Array.from(dt.files).find(
    (f) =>
      f.type.startsWith('image/') ||
      /\.(png|jpe?g|webp|gif|avif)$/i.test(f.name)
  );
  if (file) {
    return readFileAsDataUrl(file);
  }

  const remoteUrl = extractDroppedImageUrl(dt);
  if (remoteUrl) {
    return fetchRemoteImageAsDataUrl(remoteUrl);
  }

  throw new Error(
    'Drop a shirt image file or drag a shirt image directly from another website.'
  );
}

export function processDataUrlBackground(
  rawDataUrl: string,
  removeBg: boolean,
  cropInsets?: BoundaryCropInsets
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = normalizeExternalGarmentImage(img, removeBg, cropInsets);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () =>
      reject(new Error('Image could not be decoded in this browser.'));
    img.src = rawDataUrl;
  });
}

export function buildDroppedTryOnProduct(params: {
  name: string;
  category: GarmentType;
  categoryLabel?: string;
  sleeveType: SleeveType;
  processedDataUrl: string;
}): Product {
  const cleanName = params.name.trim() || 'Dropped Upper-Body Garment';
  return {
    id: `dropped-${Date.now().toString(36)}`,
    name: cleanName,
    category: params.category,
    categoryLabel:
      params.categoryLabel || UPPER_BODY_CATEGORY_LABELS[params.category],
    sleeve_type: params.sleeveType,
    price: 0,
    fabric: 'External Drop / Custom Image',
    fit: 'Smart Tailor Fit',
    description: 'Temporary garment imported via Drag & Drop for live 3D AR try-on.',
    sizes: [...DEFAULT_CATALOG_SIZES],
    badge: 'Dropped',
    colors: [{ name: 'Original Print', hex: 'original' }],
    imageUrl: params.processedDataUrl,
    preserveOriginalColor: true,
    isTemporaryDrop: true,
  };
}
