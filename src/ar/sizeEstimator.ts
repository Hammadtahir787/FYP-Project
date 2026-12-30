import type { RecommendedSize } from '../types/product';
import type { TrackedPose } from './poseTracker';

export const DEFAULT_USER_HEIGHT_CM = 172.0;

export type TailorFitMode = 'tailored' | 'regular';
export type PakistaniSizeKey = 'S' | 'M' | 'L' | 'XL' | 'XXL';

export const PAKISTANI_TAILOR_SIZES: PakistaniSizeKey[] = [
  'S',
  'M',
  'L',
  'XL',
  'XXL',
];

export interface PakistaniTailorChartEntry {
  size: PakistaniSizeKey;
  maxBodyShoulderCm: number;
  teeraMinIn: number;
  teeraMaxIn: number;
  chestMinIn: number;
  chestMaxIn: number;
  baseKameezIn: number;
  baseShalwarIn: number;
  collarIn: number;
}

export const PAKISTANI_TAILOR_CHART: readonly PakistaniTailorChartEntry[] = [
  {
    size: 'S',
    maxBodyShoulderCm: 43.0,
    teeraMinIn: 17.0,
    teeraMaxIn: 17.5,
    chestMinIn: 40,
    chestMaxIn: 42,
    baseKameezIn: 40,
    baseShalwarIn: 39,
    collarIn: 15,
  },
  {
    size: 'M',
    maxBodyShoulderCm: 45.5,
    teeraMinIn: 17.75,
    teeraMaxIn: 18.5,
    chestMinIn: 43,
    chestMaxIn: 44,
    baseKameezIn: 42,
    baseShalwarIn: 41,
    collarIn: 16,
  },
  {
    size: 'L',
    maxBodyShoulderCm: 48.0,
    teeraMinIn: 18.75,
    teeraMaxIn: 19.5,
    chestMinIn: 45,
    chestMaxIn: 47,
    baseKameezIn: 44,
    baseShalwarIn: 43,
    collarIn: 17,
  },
  {
    size: 'XL',
    maxBodyShoulderCm: 50.5,
    teeraMinIn: 19.75,
    teeraMaxIn: 20.5,
    chestMinIn: 48,
    chestMaxIn: 49,
    baseKameezIn: 45,
    baseShalwarIn: 44,
    collarIn: 18,
  },
  {
    size: 'XXL',
    maxBodyShoulderCm: Number.POSITIVE_INFINITY,
    teeraMinIn: 20.75,
    teeraMaxIn: 21.5,
    chestMinIn: 50,
    chestMaxIn: 52,
    baseKameezIn: 46.5,
    baseShalwarIn: 45,
    collarIn: 18.5,
  },
];

export interface PakistaniTailorSlip {
  size: PakistaniSizeKey;
  fitMode: TailorFitMode;
  fitLabel: 'Tailored Body Fit' | 'Regular Fit';
  teeraRange: string;
  chestRange: string;
  kameezLength: string;
  shalwarLength: string;
  collar: string;
  kameezLengthIn: number;
  shalwarLengthIn: number;
  collarIn: number;
  chestMinIn: number;
  chestMaxIn: number;
  heightAdjustmentIn: number;
}

export interface PakistaniTailorSizeResult extends PakistaniTailorSlip {
  measuredShoulderCm: number;
  effectiveShoulderCm: number;
  shoulderInches: number;
}

export interface SizeRecommendation {
  size: RecommendedSize;
  confidence: number;
  estimatedShoulderCm: number;
  explanation: string;
}

export interface CmPerPxSample {
  cmPerPx: number;
  method: 'ankle-nose' | 'head-eye-fallback';
}

export function clampHeightCm(heightCm: number): number {
  if (!Number.isFinite(heightCm) || heightCm <= 0) {
    return DEFAULT_USER_HEIGHT_CM;
  }
  return Math.max(120, Math.min(220, heightCm));
}

export function cmToInches(cm: number): number {
  return Math.round((cm / 2.54) * 10) / 10;
}

export function formatTailorInches(val: number, decimals?: number): string {
  if (typeof decimals === 'number') {
    return `${val.toFixed(decimals)}"`;
  }
  return Number.isInteger(val) ? `${val}"` : `${val}"`;
}

export function computeHeightLengthAdjustmentIn(
  heightCm: number = DEFAULT_USER_HEIGHT_CM
): number {
  const clamped = clampHeightCm(heightCm);
  // +/- 1 inch for every 5 cm difference from 172 cm baseline, rounded to nearest 0.5"
  return Math.round(((clamped - DEFAULT_USER_HEIGHT_CM) / 5) * 2) / 2;
}

export function getPakistaniTailorSlipForSize(
  sizeInput: string,
  heightCm: number = DEFAULT_USER_HEIGHT_CM,
  fitMode: TailorFitMode = 'tailored'
): PakistaniTailorSlip {
  const upper = sizeInput.toUpperCase() as PakistaniSizeKey;
  const entry =
    PAKISTANI_TAILOR_CHART.find((item) => item.size === upper) ??
    PAKISTANI_TAILOR_CHART[1];

  const chestEaseIn = fitMode === 'regular' ? 2 : 0;
  const chestMinIn = entry.chestMinIn + chestEaseIn;
  const chestMaxIn = entry.chestMaxIn + chestEaseIn;

  const heightAdjustmentIn = computeHeightLengthAdjustmentIn(heightCm);
  const kameezLengthIn = Math.max(30, entry.baseKameezIn + heightAdjustmentIn);
  const shalwarLengthIn = Math.max(28, entry.baseShalwarIn + heightAdjustmentIn);

  const teeraMinStr =
    entry.teeraMinIn % 1 === 0
      ? entry.teeraMinIn.toFixed(1)
      : String(entry.teeraMinIn);
  const teeraMaxStr =
    entry.teeraMaxIn % 1 === 0
      ? entry.teeraMaxIn.toFixed(1)
      : String(entry.teeraMaxIn);

  return {
    size: entry.size,
    fitMode,
    fitLabel: fitMode === 'regular' ? 'Regular Fit' : 'Tailored Body Fit',
    teeraRange: `${teeraMinStr} - ${teeraMaxStr}"`,
    chestRange: `${chestMinIn} - ${chestMaxIn}"`,
    kameezLength: formatTailorInches(kameezLengthIn),
    shalwarLength: formatTailorInches(shalwarLengthIn),
    collar: formatTailorInches(entry.collarIn),
    kameezLengthIn,
    shalwarLengthIn,
    collarIn: entry.collarIn,
    chestMinIn,
    chestMaxIn,
    heightAdjustmentIn,
  };
}

export function getPakistaniTailorSize(
  shoulderWidthCm: number,
  heightCm: number = DEFAULT_USER_HEIGHT_CM,
  fitMode: TailorFitMode = 'tailored'
): PakistaniTailorSizeResult {
  const easeCm = fitMode === 'regular' ? 1.2 : 0;
  const effectiveShoulderCm = Math.round((shoulderWidthCm + easeCm) * 10) / 10;

  let matchedSize: PakistaniSizeKey = 'XXL';
  if (effectiveShoulderCm <= 43.0) matchedSize = 'S';
  else if (effectiveShoulderCm <= 45.5) matchedSize = 'M';
  else if (effectiveShoulderCm <= 48.0) matchedSize = 'L';
  else if (effectiveShoulderCm <= 50.5) matchedSize = 'XL';

  const slip = getPakistaniTailorSlipForSize(matchedSize, heightCm, fitMode);
  return {
    ...slip,
    measuredShoulderCm: Math.round(shoulderWidthCm * 10) / 10,
    effectiveShoulderCm,
    shoulderInches: cmToInches(shoulderWidthCm),
  };
}

export function mapShoulderCmToSize(
  shoulderCm: number,
  fitMode: TailorFitMode = 'tailored'
): RecommendedSize {
  return getPakistaniTailorSize(shoulderCm, DEFAULT_USER_HEIGHT_CM, fitMode).size;
}

export function toAvailableCatalogSize(
  recommended: RecommendedSize,
  availableSizes: string[]
): string {
  if (availableSizes.includes(recommended)) {
    return recommended;
  }
  if (recommended === 'XS') {
    return availableSizes[0] ?? 'S';
  }
  if (recommended === 'XXL') {
    return availableSizes[availableSizes.length - 1] ?? 'XL';
  }
  return availableSizes.includes('M') ? 'M' : (availableSizes[0] ?? 'M');
}

export function computeCmPerPx(
  pose: TrackedPose,
  userHeightCm: number = DEFAULT_USER_HEIGHT_CM
): CmPerPxSample {
  const clampedHeight = clampHeightCm(userHeightCm);

  // Primary calibration: nose (0) to ankle(s) (27, 28)
  const leftAnkleVis =
    pose.leftAnkle && pose.leftAnkle.visibility >= 0.55 ? pose.leftAnkle : null;
  const rightAnkleVis =
    pose.rightAnkle && pose.rightAnkle.visibility >= 0.55 ? pose.rightAnkle : null;

  if (
    pose.nose &&
    pose.nose.visibility >= 0.5 &&
    pose.rawAnklesVisible &&
    (leftAnkleVis || rightAnkleVis)
  ) {
    const ankleY =
      leftAnkleVis && rightAnkleVis
        ? (leftAnkleVis.y + rightAnkleVis.y) / 2
        : (leftAnkleVis ?? rightAnkleVis)!.y;
    const visibleHeightPx = Math.abs(ankleY - pose.nose.y);
    if (visibleHeightPx > 20) {
      return {
        cmPerPx: (clampedHeight * 0.93) / Math.max(visibleHeightPx, 1.0),
        method: 'ankle-nose',
      };
    }
  }

  // Fallback calibration when ankles are temporarily occluded: head / eye-width ratio
  const torsoPx = Math.max(
    pose.rawTorsoLenPx > 0 ? pose.rawTorsoLenPx : pose.torsoHeight,
    1.0
  );
  const torsoRefCmPerPx = (clampedHeight * 0.295) / torsoPx;

  let headBasedCmPerPx: number | null = null;

  if (
    pose.leftEar &&
    pose.rightEar &&
    pose.leftEar.visibility >= 0.5 &&
    pose.rightEar.visibility >= 0.5
  ) {
    const earWidthPx = Math.hypot(
      pose.rightEar.x - pose.leftEar.x,
      pose.rightEar.y - pose.leftEar.y
    );
    if (earWidthPx >= 8) {
      // Average adult bi-auricular head breadth ~ 0.088 * height (~15.1 cm at 172 cm)
      headBasedCmPerPx = (clampedHeight * 0.088) / earWidthPx;
    }
  }

  if (
    headBasedCmPerPx === null &&
    pose.leftEyeOuter &&
    pose.rightEyeOuter &&
    pose.leftEyeOuter.visibility >= 0.5 &&
    pose.rightEyeOuter.visibility >= 0.5
  ) {
    const outerEyePx = Math.hypot(
      pose.rightEyeOuter.x - pose.leftEyeOuter.x,
      pose.rightEyeOuter.y - pose.leftEyeOuter.y
    );
    if (outerEyePx >= 6) {
      // Average outer-eye span ~ 0.055 * height (~9.5 cm at 172 cm)
      headBasedCmPerPx = (clampedHeight * 0.055) / outerEyePx;
    }
  }

  if (
    headBasedCmPerPx === null &&
    pose.leftEye &&
    pose.rightEye &&
    pose.leftEye.visibility >= 0.5 &&
    pose.rightEye.visibility >= 0.5
  ) {
    const eyeWidthPx = Math.hypot(
      pose.rightEye.x - pose.leftEye.x,
      pose.rightEye.y - pose.leftEye.y
    );
    if (eyeWidthPx >= 5) {
      // Average inter-pupillary distance ~ 0.037 * height (~6.36 cm at 172 cm)
      headBasedCmPerPx = (clampedHeight * 0.037) / eyeWidthPx;
    }
  }

  const cmPerPx =
    headBasedCmPerPx !== null
      ? Math.max(
          torsoRefCmPerPx * 0.72,
          Math.min(torsoRefCmPerPx * 1.38, headBasedCmPerPx)
        )
      : torsoRefCmPerPx;

  return {
    cmPerPx,
    method: 'head-eye-fallback',
  };
}

export function calculateShoulderCm(
  avgShoulderPx: number,
  cmPerPx: number
): number {
  return Math.round(avgShoulderPx * cmPerPx * 1.12 * 10) / 10;
}

export function estimateSizeFromPose(
  pose: TrackedPose | null,
  heightCm: number = DEFAULT_USER_HEIGHT_CM
): SizeRecommendation | null {
  if (!pose || !pose.detected) {
    return null;
  }

  const clampedHeight = clampHeightCm(heightCm);
  const { cmPerPx, method } = computeCmPerPx(pose, clampedHeight);
  const shoulderPx =
    pose.rawShoulderWidthPx > 0 ? pose.rawShoulderWidthPx : pose.shoulderWidth;
  const estimatedShoulderCm = calculateShoulderCm(shoulderPx, cmPerPx);
  const size = mapShoulderCmToSize(estimatedShoulderCm);

  const methodLabel =
    method === 'ankle-nose'
      ? 'full-body nose-to-ankle scale'
      : 'head/eye-width fallback scale';

  return {
    size,
    confidence: Math.round(Math.max(76, Math.min(97, pose.confidence * 96))),
    estimatedShoulderCm,
    explanation: `Shoulder span ${estimatedShoulderCm.toFixed(1)} cm (${methodLabel}, ${clampedHeight.toFixed(0)} cm height) maps to Size ${size}.`,
  };
}
