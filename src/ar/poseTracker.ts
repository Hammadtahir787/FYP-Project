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
  torsoHeight: number;
  rollAngle: number;
  yawAngle: number;
  pitchAngle: number;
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
    try {
      const lm = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
      activeDelegateMode = 'GPU';
      return lm;
    } catch {
      const lm = await PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.45,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });
      activeDelegateMode = 'CPU';
      return lm;
    }
  })();

  landmarkerPromise.catch(() => {
    landmarkerPromise = null;
  });

  return landmarkerPromise;
}

export function detectPoseFrame(
  landmarker: PoseLandmarker,
  videoEl: HTMLVideoElement,
  timestampMs: number
): PoseLandmarkerResult {
  lastPoseTimestamp = Math.max(lastPoseTimestamp + 1, Math.round(timestampMs));

  if (typeof document !== 'undefined') {
    if (!fastDetectCanvas) {
      fastDetectCanvas = document.createElement('canvas');
      fastDetectCanvas.width = 256;
      fastDetectCanvas.height = 192;
    }
    const ctx = fastDetectCanvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(videoEl, 0, 0, 256, 192);
      return landmarker.detectForVideo(fastDetectCanvas, lastPoseTimestamp);
    }
  }

  return landmarker.detectForVideo(videoEl, lastPoseTimestamp);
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

function computeNeckAnchor(
  shoulderCenter: { x: number; y: number },
  shoulderWidth: number,
  rollAngle: number,
  chinPoint: Point2D | null
): { x: number; y: number } {
  const lift = 0.13 * shoulderWidth;
  const anchorX = shoulderCenter.x + Math.sin(rollAngle) * lift;
  let anchorY = shoulderCenter.y - Math.cos(rollAngle) * lift;

  if (chinPoint) {
    anchorY = Math.max(anchorY, chinPoint.y + 0.02 * shoulderWidth);
  }
  return { x: anchorX, y: anchorY };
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
    torsoHeight: lerp(current.torsoHeight, target.torsoHeight, factor),
    rollAngle,
    yawAngle: lerp(current.yawAngle, target.yawAngle, factor),
    pitchAngle: lerp(current.pitchAngle, target.pitchAngle, factor),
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

  constructor(baseAlpha = 0.32, maxMissedBeforeReset = 12) {
    this.baseAlpha = baseAlpha;
    this.maxMissedBeforeReset = maxMissedBeforeReset;
  }

  reset() {
    this.prev = null;
    this.missedFrames = 0;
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

    // True 3D torso orientation (yaw, pitch) & arm depth from worldLandmarks (with normalized fallback)
    const wSrc = worldLandmarks && worldLandmarks.length >= 25 ? worldLandmarks : landmarks;
    const w11 = wSrc[11];
    const w12 = wSrc[12];
    const wScreenL = leftIs11 ? w11 : w12;
    const wScreenR = leftIs11 ? w12 : w11;

    const dxWorld = Math.max(
      worldLandmarks ? 0.08 : 0.04,
      Math.hypot(
        (wScreenR?.x ?? 0) - (wScreenL?.x ?? 0),
        (wScreenR?.y ?? 0) - (wScreenL?.y ?? 0)
      )
    );
    const dzWorld = (wScreenR?.z ?? 0) - (wScreenL?.z ?? 0);
    const yawScale = worldLandmarks ? 1.05 : 1.15;
    const yawAngle = clamp(Math.atan2(dzWorld * yawScale, dxWorld), -1.15, 1.15);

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
      torsoHeight,
      rollAngle,
      yawAngle,
      pitchAngle,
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
      this.prev = current;
      return current;
    }

    // Velocity-adaptive smoothing: steady when still, instant when swaying
    const moveDist = Math.hypot(
      current.shoulderCenter.x - this.prev.shoulderCenter.x,
      current.shoulderCenter.y - this.prev.shoulderCenter.y
    );
    const widthDelta = Math.abs(current.shoulderWidth - this.prev.shoulderWidth);
    const velocity = Math.max(moveDist, widthDelta);
    const adaptiveAlpha = clamp(
      this.baseAlpha + ((Math.max(0, velocity - 2)) / 16) * (0.88 - this.baseAlpha),
      this.baseAlpha,
      0.88
    );

    const smoothed = lerpTrackedPose(this.prev, current, adaptiveAlpha);
    this.prev = smoothed;
    return smoothed;
  }
}
