import type { RecommendedSize } from '../types/product';
import type { TrackedPose } from './poseTracker';
import {
  calculateShoulderCm,
  clampHeightCm,
  computeCmPerPx,
  DEFAULT_USER_HEIGHT_CM,
  mapShoulderCmToSize,
} from './sizeEstimator';

export type TailorStage = 'POSTURE_CHECK' | 'BODY_MEASUREMENT' | 'TRY_ON';

export const POSTURE_PROMPT_MESSAGE =
  'Please stand straight in full camera view to take your measurements.';

export const SCAN_TARGET_DURATION_MS = 3000;
export const SCAN_TARGET_FRAMES = 30;
export const CONFIRMATION_HOLD_MS = 1800;

export interface PostureEvaluation {
  passed: boolean;
  reason: 'no_pose' | 'out_of_frame' | 'low_visibility' | 'sitting' | 'ok';
  shouldersOk: boolean;
  hipsOk: boolean;
  kneesOk: boolean;
  inFrameOk: boolean;
  uprightOk: boolean;
  torsoLenPx: number;
  thighLenPx: number;
  thighTorsoRatio: number;
  prompt: string;
}

export interface LockedTailorMeasurement {
  avgShoulderPx: number;
  avgTorsoHeightPx: number;
  avgCmPerPx: number;
  shoulderCm: number;
  recommendedSize: RecommendedSize;
  userHeightCm: number;
  sampleCount: number;
  scaleMethod: 'ankle-nose' | 'head-eye-fallback';
}

export interface TailorMachineSnapshot {
  stage: TailorStage;
  posture: PostureEvaluation;
  scanProgress: number;
  scanSamples: number;
  scanTargetSamples: number;
  scanElapsedMs: number;
  awaitingConfirmation: boolean;
  measurement: LockedTailorMeasurement | null;
  poseLostDuringTryOn: boolean;
}

export function evaluateStandingPosture(
  pose: TrackedPose | null
): PostureEvaluation {
  if (!pose || !pose.detected || !pose.isFreshFrame) {
    return {
      passed: false,
      reason: 'no_pose',
      shouldersOk: false,
      hipsOk: false,
      kneesOk: false,
      inFrameOk: false,
      uprightOk: false,
      torsoLenPx: 0,
      thighLenPx: 0,
      thighTorsoRatio: 0,
      prompt: POSTURE_PROMPT_MESSAGE,
    };
  }

  const shouldersOk = pose.rawShouldersVisible;
  const hipsOk = pose.rawHipsVisible;
  const kneesOk = pose.rawKneesVisible;
  const inFrameOk = pose.rawInFrame;
  const torsoLenPx = pose.rawTorsoLenPx;
  const thighLenPx = pose.rawThighLenPx;
  const thighTorsoRatio =
    torsoLenPx > 0 ? thighLenPx / torsoLenPx : 0;
  const uprightOk = torsoLenPx > 0 && thighTorsoRatio >= 0.7;

  if (!shouldersOk || !hipsOk || !kneesOk) {
    return {
      passed: false,
      reason: 'low_visibility',
      shouldersOk,
      hipsOk,
      kneesOk,
      inFrameOk,
      uprightOk,
      torsoLenPx,
      thighLenPx,
      thighTorsoRatio,
      prompt: POSTURE_PROMPT_MESSAGE,
    };
  }

  if (!inFrameOk) {
    return {
      passed: false,
      reason: 'out_of_frame',
      shouldersOk,
      hipsOk,
      kneesOk,
      inFrameOk,
      uprightOk,
      torsoLenPx,
      thighLenPx,
      thighTorsoRatio,
      prompt: POSTURE_PROMPT_MESSAGE,
    };
  }

  if (!uprightOk) {
    return {
      passed: false,
      reason: 'sitting',
      shouldersOk,
      hipsOk,
      kneesOk,
      inFrameOk,
      uprightOk,
      torsoLenPx,
      thighLenPx,
      thighTorsoRatio,
      prompt: POSTURE_PROMPT_MESSAGE,
    };
  }

  return {
    passed: true,
    reason: 'ok',
    shouldersOk,
    hipsOk,
    kneesOk,
    inFrameOk,
    uprightOk,
    torsoLenPx,
    thighLenPx,
    thighTorsoRatio,
    prompt: 'Standing posture verified.',
  };
}

function average(nums: number[]): number {
  if (nums.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < nums.length; i++) {
    sum += nums[i];
  }
  return sum / nums.length;
}

export class SmartTailorStateMachine {
  private stage: TailorStage = 'POSTURE_CHECK';
  private consecutivePostureFrames = 0;
  private scanStartMs: number | null = null;
  private scanLastValidMs: number | null = null;
  private shoulderSamples: number[] = [];
  private torsoSamples: number[] = [];
  private cmPerPxSamples: number[] = [];
  private ankleMethodCount = 0;
  private headFallbackCount = 0;
  private awaitingConfirmation = false;
  private confirmationStartMs: number | null = null;
  private measurement: LockedTailorMeasurement | null = null;

  reset(): void {
    this.stage = 'POSTURE_CHECK';
    this.clearScanBuffers();
    this.awaitingConfirmation = false;
    this.confirmationStartMs = null;
    this.measurement = null;
  }

  private clearScanBuffers(): void {
    this.consecutivePostureFrames = 0;
    this.scanStartMs = null;
    this.scanLastValidMs = null;
    this.shoulderSamples = [];
    this.torsoSamples = [];
    this.cmPerPxSamples = [];
    this.ankleMethodCount = 0;
    this.headFallbackCount = 0;
  }

  proceedToTryOn(): void {
    if (this.measurement) {
      this.awaitingConfirmation = false;
      this.confirmationStartMs = null;
      this.stage = 'TRY_ON';
    }
  }

  getStage(): TailorStage {
    return this.stage;
  }

  getMeasurement(): LockedTailorMeasurement | null {
    return this.measurement;
  }

  update(
    pose: TrackedPose | null,
    userHeightCm: number = DEFAULT_USER_HEIGHT_CM,
    nowMs: number = performance.now()
  ): TailorMachineSnapshot {
    const posture = evaluateStandingPosture(pose);
    const heightCm = clampHeightCm(userHeightCm);

    if (this.stage === 'POSTURE_CHECK') {
      if (posture.passed && pose) {
        this.consecutivePostureFrames += 1;
        if (this.consecutivePostureFrames >= 3) {
          this.stage = 'BODY_MEASUREMENT';
          this.scanStartMs = nowMs;
          this.scanLastValidMs = nowMs;
          this.recordScanSample(pose, heightCm);
        }
      } else {
        this.consecutivePostureFrames = 0;
      }

      return this.snapshot(posture, nowMs, false);
    }

    if (this.stage === 'BODY_MEASUREMENT') {
      if (this.awaitingConfirmation) {
        if (
          this.confirmationStartMs !== null &&
          nowMs - this.confirmationStartMs >= CONFIRMATION_HOLD_MS
        ) {
          this.awaitingConfirmation = false;
          this.confirmationStartMs = null;
          this.stage = 'TRY_ON';
        }
        return this.snapshot(posture, nowMs, false);
      }

      if (posture.passed && pose) {
        this.scanLastValidMs = nowMs;
        this.recordScanSample(pose, heightCm);

        const elapsed =
          this.scanStartMs !== null ? nowMs - this.scanStartMs : 0;
        if (
          elapsed >= SCAN_TARGET_DURATION_MS &&
          this.shoulderSamples.length >= SCAN_TARGET_FRAMES
        ) {
          const avgShoulderPx = average(this.shoulderSamples);
          const avgTorsoHeightPx = average(this.torsoSamples);
          const avgCmPerPx = average(this.cmPerPxSamples);
          const shoulderCm = calculateShoulderCm(avgShoulderPx, avgCmPerPx);
          const recommendedSize = mapShoulderCmToSize(shoulderCm);

          this.measurement = {
            avgShoulderPx,
            avgTorsoHeightPx,
            avgCmPerPx,
            shoulderCm,
            recommendedSize,
            userHeightCm: heightCm,
            sampleCount: this.shoulderSamples.length,
            scaleMethod:
              this.ankleMethodCount >= this.headFallbackCount
                ? 'ankle-nose'
                : 'head-eye-fallback',
          };
          this.awaitingConfirmation = true;
          this.confirmationStartMs = nowMs;
        }
      } else {
        // Resilient 650ms grace window against single-frame tracking dips
        const missedMs =
          this.scanLastValidMs !== null ? nowMs - this.scanLastValidMs : 9999;
        if (missedMs > 650) {
          this.stage = 'POSTURE_CHECK';
          this.clearScanBuffers();
        }
      }

      return this.snapshot(posture, nowMs, false);
    }

    // TRY_ON state: keep locked measurement resiliently if user briefly leaves frame
    const poseLostDuringTryOn = !pose || !pose.detected;
    return this.snapshot(posture, nowMs, poseLostDuringTryOn);
  }

  private recordScanSample(pose: TrackedPose, heightCm: number): void {
    const shoulderPx =
      pose.rawShoulderWidthPx > 0
        ? pose.rawShoulderWidthPx
        : pose.shoulderWidth;
    const torsoPx =
      pose.rawTorsoLenPx > 0 ? pose.rawTorsoLenPx : pose.torsoHeight;
    const { cmPerPx, method } = computeCmPerPx(pose, heightCm);

    this.shoulderSamples.push(shoulderPx);
    this.torsoSamples.push(torsoPx);
    this.cmPerPxSamples.push(cmPerPx);

    if (method === 'ankle-nose') {
      this.ankleMethodCount += 1;
    } else {
      this.headFallbackCount += 1;
    }
  }

  private snapshot(
    posture: PostureEvaluation,
    nowMs: number,
    poseLostDuringTryOn: boolean
  ): TailorMachineSnapshot {
    const scanElapsedMs =
      this.stage === 'BODY_MEASUREMENT' && this.scanStartMs !== null
        ? this.awaitingConfirmation
          ? SCAN_TARGET_DURATION_MS
          : Math.max(0, nowMs - this.scanStartMs)
        : 0;
    const timeProgress = Math.min(1, scanElapsedMs / SCAN_TARGET_DURATION_MS);
    const frameProgress = Math.min(
      1,
      this.shoulderSamples.length / SCAN_TARGET_FRAMES
    );
    const scanProgress =
      this.stage === 'BODY_MEASUREMENT'
        ? this.awaitingConfirmation
          ? 1
          : Math.min(timeProgress, frameProgress)
        : this.stage === 'TRY_ON'
          ? 1
          : 0;

    return {
      stage: this.stage,
      posture,
      scanProgress,
      scanSamples: this.shoulderSamples.length,
      scanTargetSamples: SCAN_TARGET_FRAMES,
      scanElapsedMs,
      awaitingConfirmation: this.awaitingConfirmation,
      measurement: this.measurement,
      poseLostDuringTryOn,
    };
  }
}
