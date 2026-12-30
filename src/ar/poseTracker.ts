import {
  FilesetResolver,
  PoseLandmarker,
  type PoseLandmarkerResult,
} from '@mediapipe/tasks-vision';

export interface Point2D {
  x: number;
  y: number;
  visibility: number;
}

export interface TrackedPose {
  detected: boolean;
  isFreshFrame: boolean;
  leftShoulder: Point2D;
  rightShoulder: Point2D;
  leftElbow: Point2D | null;
  rightElbow: Point2D | null;
  leftWrist: Point2D | null;
  rightWrist: Point2D | null;
  leftHip: Point2D;
  rightHip: Point2D;
  leftKnee: Point2D | null;
  rightKnee: Point2D | null;
  leftAnkle: Point2D | null;
  rightAnkle: Point2D | null;
  nose: Point2D | null;
  leftEye: Point2D | null;
  rightEye: Point2D | null;
  leftEyeOuter: Point2D | null;
  rightEyeOuter: Point2D | null;
  leftEar: Point2D | null;
  rightEar: Point2D | null;
  chinPoint: Point2D | null;
  hipsEstimated: boolean;
  shoulderCenter: { x: number; y: number };
  neckAnchor: { x: number; y: number };
  hipCenter: { x: number; y: number };
  shoulderWidth: number;
  shoulderSpan3DPx: number;
  bodyWidthPx: number;
  torsoHeight: number;
  motionPx: number;
  rollAngle: number;
  yawAngle: number;
  pitchAngle: number;
  facingBack: boolean;
  leftElbowZ: number;
  rightElbowZ: number;
  leftWristZ: number;
  rightWristZ: number;
  leftArmAngle: number | null;
  rightArmAngle: number | null;
  confidence: number;
  rawShouldersVisible: boolean;
  rawHipsVisible: boolean;
  rawKneesVisible: boolean;
  rawAnklesVisible: boolean;
  rawInFrame: boolean;
  rawShoulderWidthPx: number;
  rawTorsoLenPx: number;
  rawThighLenPx: number;
}

export interface RawLandmark {
  x: number;
  y: number;
  z?: number;
  visibility?: number;
}

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const MODEL_FALLBACK_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

let landmarkerPromise: Promise<PoseLandmarker> | null = null;
let activeDelegateMode: 'GPU' | 'CPU' = 'GPU';
let fastDetectCanvas: HTMLCanvasElement | null = null;
let lastPoseTimestamp = 0;

export function getPoseDelegateMode(): 'GPU' | 'CPU' {
  return activeDelegateMode;
}

export async function getPoseLandmarker(): Promise<PoseLandmarker> {
  if (landmarkerPromise) {
    return landmarkerPromise;
  }

  landmarkerPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    for (const modelAssetPath of [MODEL_URL, MODEL_FALLBACK_URL]) {
      for (const delegate of ['GPU', 'CPU'] as const) {
        try {
          const lm = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath,
              delegate,
            },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: 0.45,
            minPosePresenceConfidence: 0.45,
            minTrackingConfidence: 0.5,
          });
          activeDelegateMode = delegate;
          return lm;
        } catch {
          // Try CPU or fallback lite model
        }
      }
    }
    throw new Error('Failed to load MediaPipe PoseLandmarker model.');
  })();

  landmarkerPromise.catch(() => {
    landmarkerPromise = null;
  });

  return landmarkerPromise;
}

export function detectPoseFrame(
  landmarker: PoseLandmarker,
  source: HTMLVideoElement | HTMLCanvasElement,
  timestampMs: number
): PoseLandmarkerResult {
  lastPoseTimestamp = Math.max(lastPoseTimestamp + 1, Math.round(timestampMs));

  const isVideo =
    typeof HTMLVideoElement !== 'undefined' &&
    source instanceof HTMLVideoElement;
  const srcW = isVideo ? source.videoWidth : source.width;
  const srcH = isVideo ? source.videoHeight : source.height;

  if (typeof document !== 'undefined' && srcW > 0 && srcH > 0) {
    const maxDim = 384;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(64, Math.round(srcW * scale));
    const targetH = Math.max(64, Math.round(srcH * scale));
    if (!fastDetectCanvas) {
      fastDetectCanvas = document.createElement('canvas');
    }
    if (fastDetectCanvas.width !== targetW || fastDetectCanvas.height !== targetH) {
      fastDetectCanvas.width = targetW;
      fastDetectCanvas.height = targetH;
    }
    const ctx = fastDetectCanvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(source, 0, 0, targetW, targetH);
      return landmarker.detectForVideo(fastDetectCanvas, lastPoseTimestamp);
    }
  }

  return landmarker.detectForVideo(source, lastPoseTimestamp);
}

export function getObjectCoverRect(
  videoW: number,
  videoH: number,
  stageW: number,
  stageH: number
) {
  const scale = Math.max(stageW / videoW, stageH / videoH);
  const drawW = videoW * scale;
  const drawH = videoH * scale;
  const offsetX = (stageW - drawW) / 2;
  const offsetY = (stageH - drawH) / 2;
  return { drawW, drawH, offsetX, offsetY };
}

export function mapLandmarkToStage(
  lm: RawLandmark,
  videoW: number,
  videoH: number,
  stageW: number,
  stageH: number,
  mirrored = true
): Point2D {
  const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
    videoW,
    videoH,
    stageW,
    stageH
  );
  const normX = mirrored ? 1 - lm.x : lm.x;
  return {
    x: offsetX + normX * drawW,
    y: offsetY + lm.y * drawH,
    visibility: lm.visibility ?? 1,
  };
}

function lerp(a: number, b: number, alpha: number): number {
  return a + (b - a) * alpha;
}

function lerpPoint(prev: Point2D, next: Point2D, alpha: number): Point2D {
  return {
    x: lerp(prev.x, next.x, alpha),
    y: lerp(prev.y, next.y, alpha),
    visibility: lerp(prev.visibility, next.visibility, alpha),
  };
}

function lerpNullableNumber(
  prev: number | null,
  next: number | null,
  alpha: number
): number | null {
  if (prev === null || next === null) return next;
  return lerp(prev, next, alpha);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function lerpAngle(prev: number, next: number, alpha: number): number {
  let diff = ((next - prev + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return prev + diff * alpha;
}

function computeNeckAnchor(
  shoulderCenter: { x: number; y: number },
  shoulderWidth: number,
  rollAngle: number,
  chinPoint: Point2D | null
): { x: number; y: number } {
  // Anatomical collar base lifted ~14% of shoulder width perpendicular to shoulder tilt
  const lift = 0.14 * shoulderWidth;
  const anchorX = shoulderCenter.x + Math.sin(rollAngle) * lift;
  let anchorY = shoulderCenter.y - Math.cos(rollAngle) * lift;

  if (chinPoint) {
    anchorY = Math.max(anchorY, chinPoint.y + 0.02 * shoulderWidth);
  }
  return { x: anchorX, y: anchorY };
}

class OneEuroFilter1D {
  private prevX: number | null = null;
  private prevDx = 0;
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  constructor(minCutoff = 1.4, beta = 0.12, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(): void {
    this.prevX = null;
    this.prevDx = 0;
  }

  private alphaFor(cutoff: number, dtSec: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(1e-3, dtSec));
  }

  filter(x: number, dtSec: number): number {
    if (this.prevX === null) {
      this.prevX = x;
      this.prevDx = 0;
      return x;
    }
    const rawDx = (x - this.prevX) / Math.max(1e-3, dtSec);
    const aD = this.alphaFor(this.dCutoff, dtSec);
    const dx = this.prevDx + aD * (rawDx - this.prevDx);
    this.prevDx = dx;

    const cutoff = this.minCutoff + this.beta * Math.abs(dx);
    const a = this.alphaFor(cutoff, dtSec);
    const next = this.prevX + a * (x - this.prevX);
    this.prevX = next;
    return next;
  }
}

class OneEuroPointFilter {
  private fx: OneEuroFilter1D;
  private fy: OneEuroFilter1D;

  constructor(minCutoff = 1.4, beta = 0.12) {
    this.fx = new OneEuroFilter1D(minCutoff, beta, 1.0);
    this.fy = new OneEuroFilter1D(minCutoff, beta, 1.0);
  }

  reset(): void {
    this.fx.reset();
    this.fy.reset();
  }

  filter(pt: Point2D, dtSec: number): Point2D {
    return {
      x: this.fx.filter(pt.x, dtSec),
      y: this.fy.filter(pt.y, dtSec),
      visibility: pt.visibility,
    };
  }
}

function lerpNullablePoint(
  prev: Point2D | null,
  next: Point2D | null,
  factor: number
): Point2D | null {
  if (prev && next) return lerpPoint(prev, next, factor);
  return next;
}

export function lerpTrackedPose(
  current: TrackedPose | null,
  target: TrackedPose | null,
  factor: number
): TrackedPose | null {
  if (!target || !target.detected) return null;
  if (!current || !current.detected) return target;

  const leftShoulder = lerpPoint(current.leftShoulder, target.leftShoulder, factor);
  const rightShoulder = lerpPoint(current.rightShoulder, target.rightShoulder, factor);
  const leftHip = lerpPoint(current.leftHip, target.leftHip, factor);
  const rightHip = lerpPoint(current.rightHip, target.rightHip, factor);

  const dx = Math.max(1, rightShoulder.x - leftShoulder.x);
  const dy = rightShoulder.y - leftShoulder.y;
  const shoulderWidth = Math.max(24, Math.hypot(dx, dy));
  const rollAngle = clamp(Math.atan2(dy, dx), -0.6, 0.6);

  const shoulderCenter = {
    x: (leftShoulder.x + rightShoulder.x) / 2,
    y: (leftShoulder.y + rightShoulder.y) / 2,
  };

  return {
    detected: true,
    isFreshFrame: target.isFreshFrame,
    leftShoulder,
    rightShoulder,
    leftElbow: lerpNullablePoint(current.leftElbow, target.leftElbow, factor),
    rightElbow: lerpNullablePoint(current.rightElbow, target.rightElbow, factor),
    leftWrist: lerpNullablePoint(current.leftWrist, target.leftWrist, factor),
    rightWrist: lerpNullablePoint(current.rightWrist, target.rightWrist, factor),
    leftHip,
    rightHip,
    leftKnee: lerpNullablePoint(current.leftKnee, target.leftKnee, factor),
    rightKnee: lerpNullablePoint(current.rightKnee, target.rightKnee, factor),
    leftAnkle: lerpNullablePoint(current.leftAnkle, target.leftAnkle, factor),
    rightAnkle: lerpNullablePoint(current.rightAnkle, target.rightAnkle, factor),
    nose: lerpNullablePoint(current.nose, target.nose, factor),
    leftEye: lerpNullablePoint(current.leftEye, target.leftEye, factor),
    rightEye: lerpNullablePoint(current.rightEye, target.rightEye, factor),
    leftEyeOuter: lerpNullablePoint(current.leftEyeOuter, target.leftEyeOuter, factor),
    rightEyeOuter: lerpNullablePoint(current.rightEyeOuter, target.rightEyeOuter, factor),
    leftEar: lerpNullablePoint(current.leftEar, target.leftEar, factor),
    rightEar: lerpNullablePoint(current.rightEar, target.rightEar, factor),
    chinPoint: lerpNullablePoint(current.chinPoint, target.chinPoint, factor),
    hipsEstimated: target.hipsEstimated,
    shoulderCenter,
    neckAnchor: {
      x: lerp(current.neckAnchor.x, target.neckAnchor.x, factor),
      y: lerp(current.neckAnchor.y, target.neckAnchor.y, factor),
    },
    hipCenter: {
      x: (leftHip.x + rightHip.x) / 2,
      y: (leftHip.y + rightHip.y) / 2,
    },
    shoulderWidth,
    shoulderSpan3DPx: lerp(current.shoulderSpan3DPx, target.shoulderSpan3DPx, factor),
    bodyWidthPx: lerp(current.bodyWidthPx, target.bodyWidthPx, factor),
    torsoHeight: lerp(current.torsoHeight, target.torsoHeight, factor),
    motionPx: target.motionPx,
    rollAngle,
    yawAngle: lerpAngle(current.yawAngle, target.yawAngle, factor),
    pitchAngle: lerp(current.pitchAngle, target.pitchAngle, factor),
    facingBack: target.facingBack,
    leftElbowZ: lerp(current.leftElbowZ, target.leftElbowZ, factor),
    rightElbowZ: lerp(current.rightElbowZ, target.rightElbowZ, factor),
    leftWristZ: lerp(current.leftWristZ, target.leftWristZ, factor),
    rightWristZ: lerp(current.rightWristZ, target.rightWristZ, factor),
    leftArmAngle: lerpNullableNumber(current.leftArmAngle, target.leftArmAngle, factor),
    rightArmAngle: lerpNullableNumber(current.rightArmAngle, target.rightArmAngle, factor),
    confidence: lerp(current.confidence, target.confidence, factor),
    rawShouldersVisible: target.rawShouldersVisible,
    rawHipsVisible: target.rawHipsVisible,
    rawKneesVisible: target.rawKneesVisible,
    rawAnklesVisible: target.rawAnklesVisible,
    rawInFrame: target.rawInFrame,
    rawShoulderWidthPx: target.rawShoulderWidthPx,
    rawTorsoLenPx: target.rawTorsoLenPx,
    rawThighLenPx: target.rawThighLenPx,
  };
}

export class PoseSmoother {
  private prev: TrackedPose | null = null;
  private missedFrames = 0;
  private readonly baseAlpha: number;
  private readonly maxMissedBeforeReset: number;
  private lastTimestampMs: number | null = null;
  private pointFilters = new Map<string, OneEuroPointFilter>();
  private yawFilter = new OneEuroFilter1D(1.4, 0.1, 1.0);
  private pitchFilter = new OneEuroFilter1D(1.4, 0.1, 1.0);
  private spanFilter = new OneEuroFilter1D(1.4, 0.1, 1.0);

  constructor(baseAlpha = 0.34, maxMissedBeforeReset = 12) {
    this.baseAlpha = baseAlpha;
    this.maxMissedBeforeReset = maxMissedBeforeReset;
  }

  reset() {
    this.prev = null;
    this.missedFrames = 0;
    this.lastTimestampMs = null;
    for (const f of this.pointFilters.values()) {
      f.reset();
    }
    this.yawFilter.reset();
    this.pitchFilter.reset();
    this.spanFilter.reset();
  }

  private filterPoint(
    key: string,
    pt: Point2D | null,
    dtSec: number,
    minCutoff = 1.4,
    beta = 0.12
  ): Point2D | null {
    let f = this.pointFilters.get(key);
    if (!pt) {
      f?.reset();
      return null;
    }
    if (!f) {
      f = new OneEuroPointFilter(minCutoff, beta);
      this.pointFilters.set(key, f);
    }
    return f.filter(pt, dtSec);
  }

  private staleFallback(): TrackedPose | null {
    if (this.missedFrames <= 4 && this.prev) {
      return {
        ...this.prev,
        isFreshFrame: false,
        rawShouldersVisible: false,
        rawHipsVisible: false,
        rawKneesVisible: false,
        rawAnklesVisible: false,
        rawInFrame: false,
      };
    }
    return null;
  }

  update(
    landmarks: RawLandmark[] | undefined,
    videoW: number,
    videoH: number,
    stageW: number,
    stageH: number,
    worldLandmarks?: RawLandmark[],
    mirrored = true
  ): TrackedPose | null {
    if (!landmarks || landmarks.length < 25 || videoW <= 0 || videoH <= 0) {
      this.missedFrames += 1;
      if (this.missedFrames > this.maxMissedBeforeReset) {
        this.prev = null;
      }
      return this.staleFallback();
    }

    const lm11 = landmarks[11];
    const lm12 = landmarks[12];
    const vis11 = lm11.visibility ?? 0;
    const vis12 = lm12.visibility ?? 0;

    if (vis11 < 0.4 || vis12 < 0.4) {
      this.missedFrames += 1;
      if (this.missedFrames > this.maxMissedBeforeReset) {
        this.prev = null;
      }
      return this.staleFallback();
    }

    this.missedFrames = 0;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dtSec =
      this.lastTimestampMs !== null
        ? clamp((now - this.lastTimestampMs) / 1000, 0.008, 0.12)
        : 1 / 30;
    this.lastTimestampMs = now;
    void this.baseAlpha;

    const mapOpt = (
      idx: number,
      minVis = 0.35
    ): Point2D | null => {
      const lm = landmarks[idx];
      if (!lm || (lm.visibility ?? 0) < minVis) return null;
      return mapLandmarkToStage(lm, videoW, videoH, stageW, stageH, mirrored);
    };

    const isLandmarkInFrame = (lm: RawLandmark | undefined, pt: Point2D): boolean => {
      if (!lm) return false;
      return (
        lm.x >= -0.02 &&
        lm.x <= 1.02 &&
        lm.y >= -0.02 &&
        lm.y <= 1.02 &&
        pt.x >= -8 &&
        pt.x <= stageW + 8 &&
        pt.y >= -8 &&
        pt.y <= stageH + 8
      );
    };

    const mapped11 = mapLandmarkToStage(
      lm11,
      videoW,
      videoH,
      stageW,
      stageH,
      mirrored
    );
    const mapped12 = mapLandmarkToStage(
      lm12,
      videoW,
      videoH,
      stageW,
      stageH,
      mirrored
    );

    const leftIs11 = mapped11.x <= mapped12.x;
    const leftShoulder = leftIs11 ? mapped11 : mapped12;
    const rightShoulder = leftIs11 ? mapped12 : mapped11;

    const dx = Math.max(1, rightShoulder.x - leftShoulder.x);
    const dy = rightShoulder.y - leftShoulder.y;
    const rawShoulderWidthPx = Math.hypot(dx, dy);
    const shoulderWidth = Math.max(24, rawShoulderWidthPx);
    const rollAngle = clamp(Math.atan2(dy, dx), -0.6, 0.6);

    const shoulderCenter = {
      x: (leftShoulder.x + rightShoulder.x) / 2,
      y: (leftShoulder.y + rightShoulder.y) / 2,
    };

    const lm0 = landmarks[0];
    const lm9 = landmarks[9];
    const lm10 = landmarks[10];
    const nose = mapOpt(0, 0.4);
    const leftEye = leftIs11 ? mapOpt(2, 0.4) : mapOpt(5, 0.4);
    const rightEye = leftIs11 ? mapOpt(5, 0.4) : mapOpt(2, 0.4);
    const leftEyeOuter = leftIs11 ? mapOpt(3, 0.4) : mapOpt(6, 0.4);
    const rightEyeOuter = leftIs11 ? mapOpt(6, 0.4) : mapOpt(3, 0.4);
    const leftEar = leftIs11 ? mapOpt(7, 0.4) : mapOpt(8, 0.4);
    const rightEar = leftIs11 ? mapOpt(8, 0.4) : mapOpt(7, 0.4);

    let chinPoint: Point2D | null = null;
    if (
      nose &&
      lm9 &&
      lm10 &&
      (lm0.visibility ?? 0) >= 0.4 &&
      (lm9.visibility ?? 0) >= 0.4 &&
      (lm10.visibility ?? 0) >= 0.4
    ) {
      const mouthL = mapLandmarkToStage(
        lm9,
        videoW,
        videoH,
        stageW,
        stageH,
        mirrored
      );
      const mouthR = mapLandmarkToStage(
        lm10,
        videoW,
        videoH,
        stageW,
        stageH,
        mirrored
      );
      const mouthCenterY = (mouthL.y + mouthR.y) / 2;
      const chinY = mouthCenterY + 0.48 * Math.max(0, mouthCenterY - nose.y);
      chinPoint = {
        x: (mouthL.x + mouthR.x) / 2,
        y: chinY,
        visibility: Math.min(nose.visibility, mouthL.visibility, mouthR.visibility),
      };
    }

    const neckAnchor = computeNeckAnchor(
      shoulderCenter,
      shoulderWidth,
      rollAngle,
      chinPoint
    );

    const mapped13 = mapOpt(13, 0.35);
    const mapped14 = mapOpt(14, 0.35);
    const leftElbow = leftIs11 ? mapped13 : mapped14;
    const rightElbow = leftIs11 ? mapped14 : mapped13;

    const mapped15 = mapOpt(15, 0.35);
    const mapped16 = mapOpt(16, 0.35);
    const leftWrist = leftIs11 ? mapped15 : mapped16;
    const rightWrist = leftIs11 ? mapped16 : mapped15;

    const leftArmAngle = leftElbow
      ? Math.atan2(leftElbow.y - leftShoulder.y, leftElbow.x - leftShoulder.x)
      : null;
    const rightArmAngle = rightElbow
      ? Math.atan2(rightElbow.y - rightShoulder.y, rightElbow.x - rightShoulder.x)
      : null;

    const lm23 = landmarks[23];
    const lm24 = landmarks[24];
    const vis23 = lm23?.visibility ?? 0;
    const vis24 = lm24?.visibility ?? 0;
    const hipsVisible = Boolean(lm23 && lm24 && vis23 >= 0.4 && vis24 >= 0.4);

    let leftHip: Point2D;
    let rightHip: Point2D;
    let hipsEstimated = false;

    if (hipsVisible) {
      const mapped23 = mapLandmarkToStage(
        lm23,
        videoW,
        videoH,
        stageW,
        stageH,
        mirrored
      );
      const mapped24 = mapLandmarkToStage(
        lm24,
        videoW,
        videoH,
        stageW,
        stageH,
        mirrored
      );
      leftHip = leftIs11 ? mapped23 : mapped24;
      rightHip = leftIs11 ? mapped24 : mapped23;
    } else {
      hipsEstimated = true;
      const estTorso = shoulderWidth * 1.44;
      const downX = -Math.sin(rollAngle) * estTorso;
      const downY = Math.cos(rollAngle) * estTorso;
      const hipHalfW = shoulderWidth * 0.42;
      const hipCenterEstX = shoulderCenter.x + downX;
      const hipCenterEstY = shoulderCenter.y + downY;
      leftHip = {
        x: hipCenterEstX - Math.cos(rollAngle) * hipHalfW,
        y: hipCenterEstY - Math.sin(rollAngle) * hipHalfW,
        visibility: 0.35,
      };
      rightHip = {
        x: hipCenterEstX + Math.cos(rollAngle) * hipHalfW,
        y: hipCenterEstY + Math.sin(rollAngle) * hipHalfW,
        visibility: 0.35,
      };
    }

    const lm25 = landmarks[25];
    const lm26 = landmarks[26];
    const vis25 = lm25?.visibility ?? 0;
    const vis26 = lm26?.visibility ?? 0;
    const mapped25 = mapOpt(25, 0.35);
    const mapped26 = mapOpt(26, 0.35);
    const leftKnee = leftIs11 ? mapped25 : mapped26;
    const rightKnee = leftIs11 ? mapped26 : mapped25;

    const lm27 = landmarks[27];
    const lm28 = landmarks[28];
    const vis27 = lm27?.visibility ?? 0;
    const vis28 = lm28?.visibility ?? 0;
    const mapped27 = mapOpt(27, 0.35);
    const mapped28 = mapOpt(28, 0.35);
    const leftAnkle = leftIs11 ? mapped27 : mapped28;
    const rightAnkle = leftIs11 ? mapped28 : mapped27;

    // Waist-level upper-body posture gate visibility & frame checks
    const rawShouldersVisible = vis11 >= 0.55 && vis12 >= 0.55;
    const rawHipsVisible = vis23 >= 0.45 && vis24 >= 0.45;
    const rawKneesVisible = vis25 >= 0.55 && vis26 >= 0.55;
    const rawAnklesVisible =
      (vis27 >= 0.55 && Boolean(mapped27) && isLandmarkInFrame(lm27, mapped27!)) ||
      (vis28 >= 0.55 && Boolean(mapped28) && isLandmarkInFrame(lm28, mapped28!));

    const mapped23ForGate = lm23
      ? mapLandmarkToStage(lm23, videoW, videoH, stageW, stageH, mirrored)
      : null;
    const mapped24ForGate = lm24
      ? mapLandmarkToStage(lm24, videoW, videoH, stageW, stageH, mirrored)
      : null;
    const mapped25ForGate = lm25
      ? mapLandmarkToStage(lm25, videoW, videoH, stageW, stageH, mirrored)
      : null;
    const mapped26ForGate = lm26
      ? mapLandmarkToStage(lm26, videoW, videoH, stageW, stageH, mirrored)
      : null;

    const rawInFrame = Boolean(
      isLandmarkInFrame(lm11, mapped11) &&
        isLandmarkInFrame(lm12, mapped12) &&
        mapped23ForGate &&
        isLandmarkInFrame(lm23, mapped23ForGate) &&
        mapped24ForGate &&
        isLandmarkInFrame(lm24, mapped24ForGate)
    );

    const rawShoulderY = (mapped11.y + mapped12.y) / 2;
    const rawHipY =
      mapped23ForGate && mapped24ForGate
        ? (mapped23ForGate.y + mapped24ForGate.y) / 2
        : rawShoulderY;
    const rawKneeY =
      mapped25ForGate && mapped26ForGate
        ? (mapped25ForGate.y + mapped26ForGate.y) / 2
        : rawHipY;

    const rawTorsoLenPx =
      rawShouldersVisible && rawHipsVisible
        ? Math.abs(rawHipY - rawShoulderY)
        : 0;
    const rawThighLenPx =
      rawHipsVisible && rawKneesVisible ? Math.abs(rawKneeY - rawHipY) : 0;

    const hipCenter = {
      x: (leftHip.x + rightHip.x) / 2,
      y: (leftHip.y + rightHip.y) / 2,
    };

    const rawTorsoHeight = Math.hypot(
      hipCenter.x - shoulderCenter.x,
      hipCenter.y - shoulderCenter.y
    );
    const torsoHeight = Math.max(shoulderWidth * 1.15, rawTorsoHeight);

    // True 3D torso orientation (full 360-deg yaw, pitch) & arm depth from worldLandmarks
    const wSrc = worldLandmarks && worldLandmarks.length >= 25 ? worldLandmarks : landmarks;
    const w11 = wSrc[11];
    const w12 = wSrc[12];
    const wScreenL = leftIs11 ? w11 : w12;
    const wScreenR = leftIs11 ? w12 : w11;

    const dxWorld = Math.max(
      worldLandmarks ? 0.045 : 0.025,
      Math.hypot(
        (wScreenR?.x ?? 0) - (wScreenL?.x ?? 0),
        (wScreenR?.y ?? 0) - (wScreenL?.y ?? 0)
      )
    );
    const dzWorld = (wScreenR?.z ?? 0) - (wScreenL?.z ?? 0);

    // Front vs back detection: anatomical left shoulder crosses raw X when rotating past 90 deg,
    // reinforced by facial landmark visibility so side turns don't flip spuriously.
    const lm2 = landmarks[2];
    const lm5 = landmarks[5];
    const anatomicalFront = lm11.x >= lm12.x;
    const rawShoulderSpanNorm = Math.abs(lm11.x - lm12.x);
    const faceVisible =
      (lm0?.visibility ?? 0) >= 0.45 &&
      ((lm2?.visibility ?? 0) >= 0.38 || (lm5?.visibility ?? 0) >= 0.38);

    let facingBack = this.prev?.facingBack ?? false;
    if (!anatomicalFront && !faceVisible && rawShoulderSpanNorm > 0.03) {
      facingBack = true;
    } else if (anatomicalFront && (faceVisible || rawShoulderSpanNorm > 0.055)) {
      facingBack = false;
    }

    const frontHalfYaw = Math.atan2(dzWorld * 1.15, dxWorld);
    let yawAngle = frontHalfYaw;
    if (facingBack) {
      const prevYawSign = (this.prev?.yawAngle ?? 0) >= 0 ? 1 : -1;
      const turnDir = dzWorld === 0 ? prevYawSign : dzWorld < 0 ? 1 : -1;
      yawAngle = turnDir > 0 ? Math.PI + frontHalfYaw : -Math.PI + frontHalfYaw;
    }

    const w23 = wSrc[23];
    const w24 = wSrc[24];
    const wShoulderZ = ((w11?.z ?? 0) + (w12?.z ?? 0)) / 2;
    const wHipZ = ((w23?.z ?? 0) + (w24?.z ?? 0)) / 2;
    const wShoulderY = ((w11?.y ?? 0) + (w12?.y ?? 0)) / 2;
    const wHipY = ((w23?.y ?? 0) + (w24?.y ?? 0)) / 2;
    const wTorsoY = Math.max(worldLandmarks ? 0.15 : 0.08, Math.abs(wHipY - wShoulderY));
    const pitchAngle =
      w23 && w24 && (w23.visibility ?? 0) >= 0.4 && (w24.visibility ?? 0) >= 0.4
        ? clamp(Math.atan2((wHipZ - wShoulderZ) * 0.65, wTorsoY), -0.35, 0.35)
        : 0;

    const shoulderSpan3D = Math.max(
      worldLandmarks ? 0.15 : 0.08,
      Math.hypot(
        (wScreenR?.x ?? 0) - (wScreenL?.x ?? 0),
        (wScreenR?.y ?? 0) - (wScreenL?.y ?? 0),
        dzWorld
      )
    );
    const estWidthFromTorso = (shoulderSpan3D / wTorsoY) * torsoHeight;
    const cosYawAbs = Math.max(0.18, Math.abs(Math.cos(yawAngle)));
    const deprojectedPx = shoulderWidth / cosYawAbs;
    const shoulderSpan3DPx = clamp(
      worldLandmarks
        ? cosYawAbs * deprojectedPx + (1 - cosYawAbs) * estWidthFromTorso
        : deprojectedPx,
      Math.max(40, torsoHeight * 0.48),
      Math.max(120, torsoHeight * 1.15)
    );
    const bodyWidthPx = Math.max(shoulderWidth, shoulderSpan3DPx);
    const wLeftElbow = wSrc[leftIs11 ? 13 : 14];
    const wRightElbow = wSrc[leftIs11 ? 14 : 13];
    const wLeftWrist = wSrc[leftIs11 ? 15 : 16];
    const wRightWrist = wSrc[leftIs11 ? 16 : 15];

    const leftElbowZ = wLeftElbow
      ? clamp((wShoulderZ - (wLeftElbow.z ?? wShoulderZ)) / shoulderSpan3D, -1.2, 1.2)
      : 0;
    const rightElbowZ = wRightElbow
      ? clamp((wShoulderZ - (wRightElbow.z ?? wShoulderZ)) / shoulderSpan3D, -1.2, 1.2)
      : 0;
    const leftWristZ = wLeftWrist
      ? clamp((wShoulderZ - (wLeftWrist.z ?? wShoulderZ)) / shoulderSpan3D, -1.6, 1.6)
      : 0;
    const rightWristZ = wRightWrist
      ? clamp((wShoulderZ - (wRightWrist.z ?? wShoulderZ)) / shoulderSpan3D, -1.6, 1.6)
      : 0;

    const confidence = Math.min(1, (vis11 + vis12) / 2);

    const current: TrackedPose = {
      detected: true,
      isFreshFrame: true,
      leftShoulder,
      rightShoulder,
      leftElbow,
      rightElbow,
      leftWrist,
      rightWrist,
      leftHip,
      rightHip,
      leftKnee,
      rightKnee,
      leftAnkle,
      rightAnkle,
      nose,
      leftEye,
      rightEye,
      leftEyeOuter,
      rightEyeOuter,
      leftEar,
      rightEar,
      chinPoint,
      hipsEstimated,
      shoulderCenter,
      neckAnchor,
      hipCenter,
      shoulderWidth,
      shoulderSpan3DPx,
      bodyWidthPx,
      torsoHeight,
      motionPx: 0,
      rollAngle,
      yawAngle,
      pitchAngle,
      facingBack,
      leftElbowZ,
      rightElbowZ,
      leftWristZ,
      rightWristZ,
      leftArmAngle,
      rightArmAngle,
      confidence,
      rawShouldersVisible,
      rawHipsVisible,
      rawKneesVisible,
      rawAnklesVisible,
      rawInFrame,
      rawShoulderWidthPx,
      rawTorsoLenPx,
      rawThighLenPx,
    };

    if (!this.prev) {
      this.filterPoint('ls', current.leftShoulder, dtSec, 1.5, 0.12);
      this.filterPoint('rs', current.rightShoulder, dtSec, 1.5, 0.12);
      this.filterPoint('le', current.leftElbow, dtSec, 1.5, 0.14);
      this.filterPoint('re', current.rightElbow, dtSec, 1.5, 0.14);
      this.filterPoint('lw', current.leftWrist, dtSec, 1.5, 0.15);
      this.filterPoint('rw', current.rightWrist, dtSec, 1.5, 0.15);
      this.filterPoint('lh', current.leftHip, dtSec, 1.5, 0.1);
      this.filterPoint('rh', current.rightHip, dtSec, 1.5, 0.1);
      this.filterPoint('nose', current.nose, dtSec, 1.5, 0.12);
      this.filterPoint('chin', current.chinPoint, dtSec, 1.5, 0.12);
      this.yawFilter.filter(current.yawAngle, dtSec);
      this.pitchFilter.filter(current.pitchAngle, dtSec);
      this.spanFilter.filter(current.shoulderSpan3DPx, dtSec);
      this.prev = current;
      return current;
    }

    // One-Euro Filter (minCutoff=1.5, beta=0.12-0.15): rock-steady when still, instant snap when moving
    const ls = this.filterPoint('ls', current.leftShoulder, dtSec, 1.5, 0.12)!;
    const rs = this.filterPoint('rs', current.rightShoulder, dtSec, 1.5, 0.12)!;
    const le = this.filterPoint('le', current.leftElbow, dtSec, 1.5, 0.14);
    const re = this.filterPoint('re', current.rightElbow, dtSec, 1.5, 0.14);
    const lw = this.filterPoint('lw', current.leftWrist, dtSec, 1.5, 0.15);
    const rw = this.filterPoint('rw', current.rightWrist, dtSec, 1.5, 0.15);
    const lh = this.filterPoint('lh', current.leftHip, dtSec, 1.5, 0.1)!;
    const rh = this.filterPoint('rh', current.rightHip, dtSec, 1.5, 0.1)!;
    const filteredNose = this.filterPoint('nose', current.nose, dtSec, 1.5, 0.12);
    const filteredChin = this.filterPoint('chin', current.chinPoint, dtSec, 1.5, 0.12);

    const sDx = Math.max(1, rs.x - ls.x);
    const sDy = rs.y - ls.y;
    const filteredShoulderW = Math.max(24, Math.hypot(sDx, sDy));
    const filteredRoll = clamp(Math.atan2(sDy, sDx), -0.6, 0.6);
    const filteredShoulderCenter = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
    const filteredHipCenter = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
    const filteredTorsoH = Math.max(
      48,
      Math.hypot(
        filteredHipCenter.x - filteredShoulderCenter.x,
        filteredHipCenter.y - filteredShoulderCenter.y
      )
    );
    const filteredNeck = computeNeckAnchor(
      filteredShoulderCenter,
      filteredShoulderW,
      filteredRoll,
      filteredChin
    );

    const filteredSpan = this.spanFilter.filter(current.shoulderSpan3DPx, dtSec);
    const filteredYaw = this.yawFilter.filter(current.yawAngle, dtSec);
    const moveDist = Math.hypot(
      filteredShoulderCenter.x - this.prev.shoulderCenter.x,
      filteredShoulderCenter.y - this.prev.shoulderCenter.y
    );
    const widthDelta = Math.abs(filteredShoulderW - this.prev.shoulderWidth);
    let yawDiff =
      ((filteredYaw - this.prev.yawAngle + Math.PI * 3) % (Math.PI * 2)) -
      Math.PI;
    if (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    const motionPx = Math.max(
      moveDist,
      widthDelta,
      Math.abs(yawDiff) * 140,
      Math.abs(filteredRoll - this.prev.rollAngle) * 120
    );

    const smoothed: TrackedPose = {
      ...current,
      leftShoulder: ls,
      rightShoulder: rs,
      leftElbow: le,
      rightElbow: re,
      leftWrist: lw,
      rightWrist: rw,
      leftHip: lh,
      rightHip: rh,
      nose: filteredNose,
      chinPoint: filteredChin,
      shoulderCenter: filteredShoulderCenter,
      hipCenter: filteredHipCenter,
      neckAnchor: filteredNeck,
      shoulderWidth: filteredShoulderW,
      torsoHeight: filteredTorsoH,
      rollAngle: filteredRoll,
      shoulderSpan3DPx: filteredSpan,
      bodyWidthPx: Math.max(filteredShoulderW, filteredSpan),
      motionPx,
      yawAngle: filteredYaw,
      pitchAngle: this.pitchFilter.filter(current.pitchAngle, dtSec),
      leftArmAngle: le ? Math.atan2(le.y - ls.y, le.x - ls.x) : null,
      rightArmAngle: re ? Math.atan2(re.y - rs.y, re.x - rs.x) : null,
    };
    this.prev = smoothed;
    return smoothed;
  }
}
