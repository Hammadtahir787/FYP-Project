import type { RecommendedSize, SleeveType } from '../types/product';
import type { Point2D, TrackedPose } from './poseTracker';

export type FitStatus = 'recommended' | 'loose' | 'tight';

export interface FitProfile {
  status: FitStatus;
  selectedSize: string;
  recommendedSize: RecommendedSize | null;
  widthScale: number;
  torsoDropScale: number;
  badgeText: string;
  isTooTight: boolean;
}

export interface SleeveTargets {
  sleeveType: SleeveType;
  leftShoulder: Point2D;
  rightShoulder: Point2D;
  leftElbow: Point2D;
  rightElbow: Point2D;
  leftSleeveEnd: Point2D;
  rightSleeveEnd: Point2D;
}

const SIZE_ORDER: Record<string, number> = {
  XS: 0,
  S: 1,
  M: 2,
  L: 3,
  XL: 4,
  XXL: 5,
};

export function computeFitProfile(
  selectedSize: string,
  recommendedSize: RecommendedSize | null
): FitProfile {
  if (!recommendedSize) {
    return {
      status: 'recommended',
      selectedSize,
      recommendedSize: null,
      widthScale: 1.08,
      torsoDropScale: 1.0,
      badgeText: 'Tailored Fit',
      isTooTight: false,
    };
  }

  const selRank = SIZE_ORDER[selectedSize.toUpperCase()] ?? 2;
  const recRank = SIZE_ORDER[recommendedSize] ?? 2;
  const diff = selRank - recRank;

  if (diff === 0) {
    return {
      status: 'recommended',
      selectedSize,
      recommendedSize,
      widthScale: 1.08,
      torsoDropScale: 1.0,
      badgeText: 'Recommended Fit',
      isTooTight: false,
    };
  }

  if (diff > 0) {
    const extraStep = Math.min(2, diff - 1);
    return {
      status: 'loose',
      selectedSize,
      recommendedSize,
      widthScale: 1.18 + extraStep * 0.05,
      torsoDropScale: 1.07 + extraStep * 0.04,
      badgeText: 'Loose Fit',
      isTooTight: false,
    };
  }

  const tightStep = Math.min(2, -diff - 1);
  return {
    status: 'tight',
    selectedSize,
    recommendedSize,
    widthScale: Math.max(0.9, 0.98 - tightStep * 0.04),
    torsoDropScale: Math.max(0.84, 0.92 - tightStep * 0.04),
    badgeText: `Too Tight — Recommended: ${recommendedSize}`,
    isTooTight: true,
  };
}

function synthesizeArmPoint(
  origin: { x: number; y: number },
  angle: number,
  length: number
): Point2D {
  return {
    x: origin.x + Math.cos(angle) * length,
    y: origin.y + Math.sin(angle) * length,
    visibility: 0.5,
  };
}

export function computeSleeveTargets(
  pose: TrackedPose,
  sleeveType: SleeveType
): SleeveTargets {
  const upperArmFallbackLen = pose.shoulderWidth * 0.88;
  const forearmFallbackLen = pose.shoulderWidth * 0.82;

  const defaultLeftAngle =
    Math.PI / 2 + (sleeveType === 'half' ? 0.55 : 0.34) + pose.rollAngle;
  const defaultRightAngle =
    Math.PI / 2 - (sleeveType === 'half' ? 0.55 : 0.34) + pose.rollAngle;

  const leftElbow =
    pose.leftElbow ??
    synthesizeArmPoint(pose.leftShoulder, defaultLeftAngle, upperArmFallbackLen);
  const rightElbow =
    pose.rightElbow ??
    synthesizeArmPoint(
      pose.rightShoulder,
      defaultRightAngle,
      upperArmFallbackLen
    );

  if (sleeveType === 'half') {
    // Half-sleeve termination strictly at 72% along shoulder -> elbow vector; wrists (15, 16) are never used.
    const leftSleeveEnd: Point2D = {
      x: pose.leftShoulder.x + 0.72 * (leftElbow.x - pose.leftShoulder.x),
      y: pose.leftShoulder.y + 0.72 * (leftElbow.y - pose.leftShoulder.y),
      visibility: Math.min(pose.leftShoulder.visibility, leftElbow.visibility),
    };
    const rightSleeveEnd: Point2D = {
      x: pose.rightShoulder.x + 0.72 * (rightElbow.x - pose.rightShoulder.x),
      y: pose.rightShoulder.y + 0.72 * (rightElbow.y - pose.rightShoulder.y),
      visibility: Math.min(
        pose.rightShoulder.visibility,
        rightElbow.visibility
      ),
    };

    return {
      sleeveType,
      leftShoulder: pose.leftShoulder,
      rightShoulder: pose.rightShoulder,
      leftElbow,
      rightElbow,
      leftSleeveEnd,
      rightSleeveEnd,
    };
  }

  // Full-sleeve two-segment articulated endpoints: shoulder -> elbow -> wrist
  const leftUpperAngle = Math.atan2(
    leftElbow.y - pose.leftShoulder.y,
    leftElbow.x - pose.leftShoulder.x
  );
  const rightUpperAngle = Math.atan2(
    rightElbow.y - pose.rightShoulder.y,
    rightElbow.x - pose.rightShoulder.x
  );

  const leftSleeveEnd =
    pose.leftWrist ??
    synthesizeArmPoint(leftElbow, leftUpperAngle, forearmFallbackLen);
  const rightSleeveEnd =
    pose.rightWrist ??
    synthesizeArmPoint(rightElbow, rightUpperAngle, forearmFallbackLen);

  return {
    sleeveType,
    leftShoulder: pose.leftShoulder,
    rightShoulder: pose.rightShoulder,
    leftElbow,
    rightElbow,
    leftSleeveEnd,
    rightSleeveEnd,
  };
}
