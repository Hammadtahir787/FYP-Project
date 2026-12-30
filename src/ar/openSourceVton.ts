import type { GarmentType } from '../types/product';
import { getPhotographicGarmentCanvas } from './garmentPhotoAssets';

export type VtonProviderId =
  | 'auto'
  | 'colab-gpu'
  | 'fashn-vton'
  | 'idm-vton'
  | 'leffa'
  | 'nymbo-vton'
  | 'qwen-lightning'
  | 'flux-kontext';

export interface VtonGpuHealthResult {
  ok: boolean;
  model?: string;
  gpu?: string;
  latencyMs?: number;
  error?: string;
}

export async function checkVtonGpuHealth(
  gpuServerUrl: string
): Promise<VtonGpuHealthResult> {
  const resp = await fetch('/api/vton', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'health',
      gpuServerUrl: gpuServerUrl.trim(),
    }),
  });
  return (await resp.json()) as VtonGpuHealthResult;
}

export interface VtonProgress {
  stage: 'preparing' | 'connecting' | 'queued' | 'generating';
  modelLabel: string;
  message: string;
  queuePosition?: number;
  etaSeconds?: number;
}

export interface VtonRequest {
  personCanvas: HTMLCanvasElement;
  garmentType: GarmentType;
  garmentName: string;
  garmentCategoryLabel: string;
  fabric: string;
  fit: string;
  colorName: string;
  colorHex: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  provider: VtonProviderId;
  gpuServerUrl?: string;
  hfToken?: string;
  onProgress?: (progress: VtonProgress) => void;
  signal?: AbortSignal;
}

export interface VtonResult {
  imageUrl: string;
  modelUsed: string;
  elapsedSeconds: number;
}

function prepare4x3DataUrl(personCanvas: HTMLCanvasElement): string {
  // 1024x768 HD capture for crisp fabric weave, collar shadows & stitching in FASHN VTON v1.5
  const targetW = 1024;
  const targetH = 768;
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable.');

  const scale = Math.max(
    targetW / personCanvas.width,
    targetH / personCanvas.height
  );
  const drawW = personCanvas.width * scale;
  const drawH = personCanvas.height * scale;
  const offsetX = (targetW - drawW) / 2;
  const offsetY = (targetH - drawH) / 2;
  ctx.drawImage(personCanvas, offsetX, offsetY, drawW, drawH);
  return out.toDataURL('image/jpeg', 0.93);
}

function preparePadded3x4DataUrl(personCanvas: HTMLCanvasElement): {
  dataUrl: string;
  isLandscape: boolean;
  cropHeightFrac: number;
} {
  const targetW = 768;
  const targetH = 1024;
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable.');

  const aspect = personCanvas.height / Math.max(1, personCanvas.width);
  const isLandscape = personCanvas.width > personCanvas.height;

  if (aspect < 1.25) {
    // Keep exact upper-body aspect ratio without stretching torso pixels down 400px;
    // fill below-frame region cleanly with soft studio gradient backdrop.
    const topH = Math.max(
      420,
      Math.min(targetH, Math.round(targetW * aspect))
    );
    const scale = Math.max(
      targetW / personCanvas.width,
      topH / personCanvas.height
    );
    const drawW = personCanvas.width * scale;
    const drawH = personCanvas.height * scale;
    const offsetX = (targetW - drawW) / 2;
    const offsetY = (topH - drawH) / 2;

    const studioGrad = ctx.createLinearGradient(0, topH - 20, 0, targetH);
    studioGrad.addColorStop(0, '#1e293b');
    studioGrad.addColorStop(1, '#090d14');
    ctx.fillStyle = studioGrad;
    ctx.fillRect(0, 0, targetW, targetH);

    ctx.drawImage(personCanvas, offsetX, offsetY, drawW, drawH);

    return {
      dataUrl: out.toDataURL('image/jpeg', 0.94),
      isLandscape,
      cropHeightFrac: topH / targetH,
    };
  }

  const scale = Math.max(
    targetW / personCanvas.width,
    targetH / personCanvas.height
  );
  const drawW = personCanvas.width * scale;
  const drawH = personCanvas.height * scale;
  const offsetX = (targetW - drawW) / 2;
  const offsetY = (targetH - drawH) / 2;
  ctx.drawImage(personCanvas, offsetX, offsetY, drawW, drawH);
  return {
    dataUrl: out.toDataURL('image/jpeg', 0.94),
    isLandscape: false,
    cropHeightFrac: 1,
  };
}

function prepareGarmentCatalogDataUrl(
  garmentType: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): string {
  const src = getPhotographicGarmentCanvas(
    garmentType,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  const out = document.createElement('canvas');
  out.width = 768;
  out.height = 1024;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable.');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);

  const pad = 48;
  const availW = out.width - pad * 2;
  const availH = out.height - pad * 2;
  const fit = Math.min(availW / src.width, availH / src.height);
  const drawW = src.width * fit;
  const drawH = src.height * fit;
  const dx = (out.width - drawW) / 2;
  const dy = (out.height - drawH) / 2;
  ctx.drawImage(src, dx, dy, drawW, drawH);

  return out.toDataURL('image/png');
}

function buildEditPrompt(req: VtonRequest): string {
  const colorDesc = `${req.colorName} (hex ${req.colorHex})`;
  let detailClause = '';

  switch (req.garmentType) {
    case 'hoodie':
      detailClause =
        'soft draped hood around the neck, metal eyelets, matching drawstrings hanging naturally, full sleeves, and plush fleece folds';
      break;
    case 'tshirt':
      detailClause =
        'neat ribbed crew collar sitting cleanly around the lower collarbone, short mid-bicep sleeves leaving forearms exposed, and realistic cotton jersey folds';
      break;
    case 'shirt':
      detailClause =
        'structured shirt collar sitting neatly around the base of the neck, clean front button placket, and natural woven drape';
      break;
    case 'polo':
      detailClause =
        'crisp folded polo collar, two-button placket resting on the collarbone, mid-bicep sleeves, and fine piqué knit texture';
      break;
    case 'jacket':
      detailClause =
        'structured stand collar around the neck, clean center-front closure, full sleeves, and subtle twill fabric sheen and creases';
      break;
  }

  return (
    `Seamless, photorealistic Virtual Try-On of a ${colorDesc} ${req.garmentName} (${req.fit}, ${req.fabric}, ${detailClause}). ` +
    `Completely replace the person's existing upper-body clothing and old collar with 100% opaque fabric so no underlying shirt shows through, keeping the bare neck natural inside the collar with realistic contact shadows. ` +
    `Match the webcam's ambient lighting, shadows, color temperature, and focus while keeping face, hair, forearms/hands, pose, and background untouched.`
  );
}

function cropTop4x3Image(
  dataUrl: string,
  cropHeightFrac = 0.75
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const safeFrac = Math.max(0.4, Math.min(1, cropHeightFrac));
      const targetH = Math.min(img.height, Math.round(img.height * safeFrac));
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, img.width, targetH, 0, 0, img.width, targetH);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(URL.createObjectURL(blob));
          else resolve(canvas.toDataURL('image/png'));
        },
        'image/png'
      );
    };
    img.onerror = () => reject(new Error('Failed to decode generated image.'));
    img.src = dataUrl;
  });
}

function dataUrlToObjectUrl(dataUrl: string): Promise<string> {
  return fetch(dataUrl)
    .then((r) => r.blob())
    .then((blob) => URL.createObjectURL(blob))
    .catch(() => dataUrl);
}

export async function runOpenSourceVton(
  req: VtonRequest
): Promise<VtonResult> {
  if (req.signal?.aborted) {
    throw new DOMException('AI Try-On request cancelled.', 'AbortError');
  }

  req.onProgress?.({
    stage: 'preparing',
    modelLabel: 'Open-Source AI Try-On',
    message: 'Preparing webcam frame & garment asset...',
  });

  const person4x3Base64 = prepare4x3DataUrl(req.personCanvas);
  const padded = preparePadded3x4DataUrl(req.personCanvas);
  const garmentCatalogBase64 = prepareGarmentCatalogDataUrl(
    req.garmentType,
    req.colorHex,
    req.imageUrl,
    Boolean(req.preserveOriginalColor)
  );
  const editPrompt = buildEditPrompt(req);
  const garmentDescription = `${req.colorName} ${req.fabric} ${req.garmentName}, ${req.fit}, upper body clothing`;

  const trimmedGpuUrl = req.gpuServerUrl?.trim() || undefined;
  const isColabActive =
    req.provider === 'colab-gpu' ||
    (req.provider === 'auto' && Boolean(trimmedGpuUrl));

  const activeLabel = isColabActive
    ? 'Colab T4 GPU (FASHN v1.5)'
    : req.provider === 'fashn-vton' || req.provider === 'auto'
      ? 'FASHN VTON v1.5 (Apache-2.0)'
      : req.provider === 'nymbo-vton'
        ? 'IDM-VTON Mirror (ZeroGPU)'
        : req.provider === 'qwen-lightning'
          ? 'Qwen-Image-Edit Lightning'
          : req.provider === 'flux-kontext'
            ? 'FLUX.1 Kontext [dev]'
            : req.provider === 'leffa'
              ? 'Leffa (CVPR 2025)'
              : 'IDM-VTON (ECCV 2024)';

  req.onProgress?.({
    stage: 'generating',
    modelLabel: activeLabel,
    message: isColabActive
      ? 'Generating 1024×768 photorealistic try-on on your Colab T4 GPU (~4–8s)...'
      : `Running ${activeLabel} via IPv4 proxy (~15–25s)...`,
  });

  const response = await fetch('/api/vton', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: req.signal,
    body: JSON.stringify({
      action: 'tryon',
      person4x3Base64,
      personPadded3x4Base64: padded.dataUrl,
      isLandscapeWebcam: padded.isLandscape,
      garmentCatalogBase64,
      editPrompt,
      garmentDescription,
      provider: req.provider,
      gpuServerUrl: trimmedGpuUrl,
      hfToken: req.hfToken?.trim() || undefined,
    }),
  });

  const payload = (await response.json()) as {
    ok: boolean;
    imageDataUrl?: string;
    modelUsed?: string;
    cropTop4x3?: boolean;
    elapsedSeconds?: number;
    error?: string;
  };

  if (!response.ok || !payload.ok || !payload.imageDataUrl) {
    throw new Error(
      payload.error || `Open-Source AI request failed (HTTP ${response.status}).`
    );
  }

  const imageUrl =
    payload.cropTop4x3 && padded.cropHeightFrac < 0.98
      ? await cropTop4x3Image(payload.imageDataUrl, padded.cropHeightFrac)
      : await dataUrlToObjectUrl(payload.imageDataUrl);

  return {
    imageUrl,
    modelUsed: payload.modelUsed || activeLabel,
    elapsedSeconds: payload.elapsedSeconds || 1,
  };
}
