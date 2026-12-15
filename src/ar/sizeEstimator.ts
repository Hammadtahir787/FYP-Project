import type { RecommendedSize } from '../types/product';
import type { TrackedPose } from './poseTracker';

export const DEFAULT_USER_HEIGHT_CM = 172.0;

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

export function mapShoulderCmToSize(shoulderCm: number): RecommendedSize {
  if (shoulderCm < 38.0) return 'XS';
  if (shoulderCm < 42.5) return 'S';
  if (shoulderCm < 45.5) return 'M';
  if (shoulderCm < 48.5) return 'L';
  if (shoulderCm <= 54.0) return 'XL';
  return 'XXL';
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
