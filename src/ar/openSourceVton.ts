import type { GarmentType } from '../types/product';
import { getPhotographicGarmentCanvas } from './garmentPhotoAssets';

export type VtonProviderId =
  | 'auto'
  | 'idm-vton'
  | 'leffa'
  | 'qwen-lightning'
  | 'flux-kontext';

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
  const targetW = 768;
  const targetH = 576;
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
} {
  const targetW = 768;
  const targetH = 1024;
  const out = document.createElement('canvas');
  out.width = targetW;
  out.height = targetH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable.');

  const isLandscape = personCanvas.width > personCanvas.height;

  if (isLandscape) {
    // Draw clean 4:3 webcam frame into top 768x576 and extend bottom chest strip so VITON-HD keeps exact scale
    const topH = 576;
    const scale = Math.max(
      targetW / personCanvas.width,
      topH / personCanvas.height
    );
    const drawW = personCanvas.width * scale;
    const drawH = personCanvas.height * scale;
    const offsetX = (targetW - drawW) / 2;
    const offsetY = (topH - drawH) / 2;

    ctx.drawImage(personCanvas, offsetX, offsetY, drawW, drawH);

    // Extend bottom 18% chest region smoothly down to 1024px
    const stripSrcY = Math.max(0, Math.round(personCanvas.height * 0.82));
    const stripSrcH = Math.max(1, personCanvas.height - stripSrcY);
    ctx.drawImage(
      personCanvas,
      0,
      stripSrcY,
      personCanvas.width,
      stripSrcH,
      0,
      topH,
      targetW,
      targetH - topH
    );

    return {
      dataUrl: out.toDataURL('image/jpeg', 0.93),
      isLandscape: true,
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
    dataUrl: out.toDataURL('image/jpeg', 0.93),
    isLandscape: false,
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
  let garmentSpecific = '';

  switch (req.garmentType) {
    case 'hoodie':
      garmentSpecific =
        `a ${colorDesc} ${req.fabric} pullover hoodie with a soft draped hood around the neck, metal eyelets, matching drawstrings hanging naturally down the chest, and natural fleece folds`;
      break;
    case 'tshirt':
      garmentSpecific =
        `a ${colorDesc} ${req.fabric} crewneck t-shirt with a neat ribbed crew collar sitting naturally around the lower neck, short sleeves, and realistic cotton folds`;
      break;
    case 'polo':
      garmentSpecific =
        `a ${colorDesc} ${req.fabric} tailored polo shirt with a crisp folded collar, two-button placket sitting naturally on the collarbone, and fine piqué knit texture`;
      break;
    case 'jacket':
      garmentSpecific =
        `a ${colorDesc} ${req.fabric} zipped bomber jacket with a ribbed stand-up collar around the neck, metallic center-front zipper, and subtle nylon twill sheen and creases`;
      break;
  }

  return (
    `Edit this webcam photo so the person is wearing ${garmentSpecific} (${req.fit}). ` +
    `Completely remove and replace the person's existing shirt and collar so their bare neck sits naturally inside the new collar opening with realistic shadows. ` +
    `Match the exact indoor webcam lighting, soft camera focus, color temperature, and natural film grain. ` +
    `Keep the person's face, glasses, facial expression, hair, skin tone, pose, and room background 100% identical and untouched.`
  );
}

function cropTop4x3Image(dataUrl: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const targetH = Math.min(img.height, Math.round(img.width * 0.75));
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(
        img,
        0,
        0,
        img.width,
        targetH,
        0,
        0,
        img.width,
        targetH
      );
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

  const activeLabel =
    req.provider === 'qwen-lightning'
      ? 'Qwen-Image-Edit Lightning'
      : req.provider === 'flux-kontext'
        ? 'FLUX.1 Kontext [dev]'
        : req.provider === 'leffa'
          ? 'Leffa (CVPR 2025)'
          : req.provider === 'idm-vton'
            ? 'IDM-VTON (ECCV 2024)'
            : req.hfToken?.trim().startsWith('hf_')
              ? 'Qwen-Image-Edit Lightning'
              : 'IDM-VTON (ECCV 2024)';

  req.onProgress?.({
    stage: 'generating',
    modelLabel: activeLabel,
    message: `Running ${activeLabel} via IPv4 proxy (~15–25s)...`,
  });

  const response = await fetch('/api/vton', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: req.signal,
    body: JSON.stringify({
      person4x3Base64,
      personPadded3x4Base64: padded.dataUrl,
      isLandscapeWebcam: padded.isLandscape,
      garmentCatalogBase64,
      editPrompt,
      garmentDescription,
      provider: req.provider,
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

  const imageUrl = payload.cropTop4x3
    ? await cropTop4x3Image(payload.imageDataUrl)
    : await dataUrlToObjectUrl(payload.imageDataUrl);

  return {
    imageUrl,
    modelUsed: payload.modelUsed || activeLabel,
    elapsedSeconds: payload.elapsedSeconds || 1,
  };
}
