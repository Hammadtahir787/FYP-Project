import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { GarmentType, SleeveType } from '../types/product';
import {
  computeFitProfile,
  computeSleeveTargets,
  type FitProfile,
} from './garmentFitting';
import { drawArticulatedGarment2D } from './garmentWarp';
import { drawPoseSkeleton } from './overlay2d';
import { getObjectCoverRect, type TrackedPose } from './poseTracker';

const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';

const OUT_W = 640;
const OUT_H = 480;
const WORK_W = 320;
const WORK_H = 240;

let videoSegmenterPromise: Promise<ImageSegmenter> | null = null;
let lastSegTimestamp = 0;

export async function getVideoClothSegmenter(): Promise<ImageSegmenter> {
  if (videoSegmenterPromise) return videoSegmenterPromise;

  videoSegmenterPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    try {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: SEGMENTER_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      });
    } catch {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: SEGMENTER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      });
    }
  })();

  videoSegmenterPromise.catch(() => {
    videoSegmenterPromise = null;
  });

  return videoSegmenterPromise;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 24, g: 24, b: 27 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function scalePoseToCanvas(
  pose: TrackedPose,
  sx: number,
  sy: number
): TrackedPose {
  const sp = <T extends { x: number; y: number } | null>(p: T): T => {
    if (!p) return p;
    return { ...p, x: p.x * sx, y: p.y * sy };
  };

  return {
    ...pose,
    leftShoulder: sp(pose.leftShoulder),
    rightShoulder: sp(pose.rightShoulder),
    leftElbow: sp(pose.leftElbow),
    rightElbow: sp(pose.rightElbow),
    leftWrist: sp(pose.leftWrist),
    rightWrist: sp(pose.rightWrist),
    leftHip: sp(pose.leftHip),
    rightHip: sp(pose.rightHip),
    leftKnee: sp(pose.leftKnee),
    rightKnee: sp(pose.rightKnee),
    leftAnkle: sp(pose.leftAnkle),
    rightAnkle: sp(pose.rightAnkle),
    nose: sp(pose.nose),
    leftEye: sp(pose.leftEye),
    rightEye: sp(pose.rightEye),
    leftEyeOuter: sp(pose.leftEyeOuter),
    rightEyeOuter: sp(pose.rightEyeOuter),
    leftEar: sp(pose.leftEar),
    rightEar: sp(pose.rightEar),
    chinPoint: sp(pose.chinPoint),
    shoulderCenter: sp(pose.shoulderCenter),
    neckAnchor: sp(pose.neckAnchor),
    hipCenter: sp(pose.hipCenter),
    shoulderWidth: pose.shoulderWidth * sx,
    torsoHeight: pose.torsoHeight * sy,
  };
}

function distToSegmentSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-4) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / lenSq));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

export interface LiveClothOptions {
  enabled: boolean;
  mirrored?: boolean;
  garmentType: GarmentType;
  sleeveType: SleeveType;
  colorHex: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  fitProfile?: FitProfile;
  scaleAdjust: number;
  yOffsetPx: number;
  showSkeleton: boolean;
  threeCanvas?: HTMLCanvasElement | null;
  onSampleAmbient?: (r: number, g: number, b: number) => void;
}

export class LiveClothReplacer {
  private origFrameCanvas: HTMLCanvasElement;
  private origFrameCtx: CanvasRenderingContext2D;

  private compCanvas: HTMLCanvasElement;
  private compCtx: CanvasRenderingContext2D;

  private smallFrameCanvas: HTMLCanvasElement;
  private smallFrameCtx: CanvasRenderingContext2D;

  private relitSmallCanvas: HTMLCanvasElement;
  private relitSmallCtx: CanvasRenderingContext2D;
  private relitSmallImg: ImageData;

  private relitBlurCanvas: HTMLCanvasElement;
  private relitBlurCtx: CanvasRenderingContext2D;

  private fgMaskSmallCanvas: HTMLCanvasElement;
  private fgMaskSmallCtx: CanvasRenderingContext2D;
  private fgMaskSmallImg: ImageData;

  private fgMaskBlurCanvas: HTMLCanvasElement;
  private fgMaskBlurCtx: CanvasRenderingContext2D;

  private fgLayerCanvas: HTMLCanvasElement;
  private fgLayerCtx: CanvasRenderingContext2D;

  private smoothedRefLuma = 185;

  constructor() {
    this.origFrameCanvas = document.createElement('canvas');
    this.origFrameCanvas.width = OUT_W;
    this.origFrameCanvas.height = OUT_H;
    this.origFrameCtx = this.origFrameCanvas.getContext('2d')!;

    this.compCanvas = document.createElement('canvas');
    this.compCanvas.width = OUT_W;
    this.compCanvas.height = OUT_H;
    this.compCtx = this.compCanvas.getContext('2d')!;

    this.smallFrameCanvas = document.createElement('canvas');
    this.smallFrameCanvas.width = WORK_W;
    this.smallFrameCanvas.height = WORK_H;
    this.smallFrameCtx = this.smallFrameCanvas.getContext('2d', {
      willReadFrequently: true,
    })!;

    this.relitSmallCanvas = document.createElement('canvas');
    this.relitSmallCanvas.width = WORK_W;
    this.relitSmallCanvas.height = WORK_H;
    this.relitSmallCtx = this.relitSmallCanvas.getContext('2d')!;
    this.relitSmallImg = this.relitSmallCtx.createImageData(WORK_W, WORK_H);

    this.relitBlurCanvas = document.createElement('canvas');
    this.relitBlurCanvas.width = WORK_W;
    this.relitBlurCanvas.height = WORK_H;
    this.relitBlurCtx = this.relitBlurCanvas.getContext('2d')!;

    this.fgMaskSmallCanvas = document.createElement('canvas');
    this.fgMaskSmallCanvas.width = WORK_W;
    this.fgMaskSmallCanvas.height = WORK_H;
    this.fgMaskSmallCtx = this.fgMaskSmallCanvas.getContext('2d')!;
    this.fgMaskSmallImg = this.fgMaskSmallCtx.createImageData(WORK_W, WORK_H);

    this.fgMaskBlurCanvas = document.createElement('canvas');
    this.fgMaskBlurCanvas.width = WORK_W;
    this.fgMaskBlurCanvas.height = WORK_H;
    this.fgMaskBlurCtx = this.fgMaskBlurCanvas.getContext('2d')!;

    this.fgLayerCanvas = document.createElement('canvas');
    this.fgLayerCanvas.width = OUT_W;
    this.fgLayerCanvas.height = OUT_H;
    this.fgLayerCtx = this.fgLayerCanvas.getContext('2d')!;
  }

  processAndRender(
    targetCtx: CanvasRenderingContext2D,
    dstW: number,
    dstH: number,
    videoEl: HTMLVideoElement,
    pose: TrackedPose | null,
    segmenter: ImageSegmenter | null,
    nowMs: number,
    opts: LiveClothOptions
  ): void {
    if (videoEl.readyState < 2 || videoEl.videoWidth <= 0) return;

    // 1. Capture frame-locked video frame (mirrored for front selfie cam) into 640x480
    const mirrored = opts.mirrored !== false;
    const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
      videoEl.videoWidth,
      videoEl.videoHeight,
      OUT_W,
      OUT_H
    );

    this.origFrameCtx.save();
    this.origFrameCtx.clearRect(0, 0, OUT_W, OUT_H);
    if (mirrored) {
      this.origFrameCtx.translate(OUT_W, 0);
      this.origFrameCtx.scale(-1, 1);
    }
    this.origFrameCtx.drawImage(videoEl, offsetX, offsetY, drawW, drawH);
    this.origFrameCtx.restore();

    if (!opts.enabled || !pose || !pose.detected || dstW <= 0 || dstH <= 0) {
      targetCtx.clearRect(0, 0, dstW, dstH);
      targetCtx.drawImage(this.origFrameCanvas, 0, 0, dstW, dstH);
      if (opts.showSkeleton && pose?.detected) {
        drawPoseSkeleton(targetCtx, pose, opts.sleeveType);
      }
      return;
    }

    const sx = OUT_W / dstW;
    const sy = OUT_H / dstH;
    const scaledPose = scalePoseToCanvas(pose, sx, sy);
    const fitProfile = opts.fitProfile ?? computeFitProfile('M', null);
    const sleeveTargets = computeSleeveTargets(scaledPose, opts.sleeveType);

    // Sample ambient webcam color/brightness for 3D scene relighting
    this.smallFrameCtx.drawImage(this.origFrameCanvas, 0, 0, WORK_W, WORK_H);
    const framePixels = this.smallFrameCtx.getImageData(
      0,
      0,
      WORK_W,
      WORK_H
    ).data;

    if (opts.onSampleAmbient) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let i = 0; i < framePixels.length; i += 64) {
        sumR += framePixels[i];
        sumG += framePixels[i + 1];
        sumB += framePixels[i + 2];
        count += 1;
      }
      if (count > 0) {
        opts.onSampleAmbient(sumR / count, sumG / count, sumB / count);
      }
    }

    // 2. Run ImageSegmenter to replace exposed old-shirt pixels (cls===4) inside active garment bounds
    //    AND build foreground occlusion mask (hair, face, neck, forearms, hands)
    let hasSegMasks = false;
    if (segmenter) {
      lastSegTimestamp = Math.max(lastSegTimestamp + 1, Math.round(nowMs));
      const segRes = segmenter.segmentForVideo(
        this.smallFrameCanvas,
        lastSegTimestamp
      );

      try {
        const catMask = segRes.categoryMask;
        if (catMask) {
          hasSegMasks = true;
          const maskW = catMask.width;
          const maskH = catMask.height;
          const catArr = catMask.getAsUint8Array();

          // Compute old-shirt reference luminance
          let clothSum = 0;
          let clothCount = 0;
          for (let y = 0; y < WORK_H; y += 2) {
            const my = Math.min(maskH - 1, Math.floor((y / WORK_H) * maskH));
            const rowOff = my * maskW;
            for (let x = 0; x < WORK_W; x += 2) {
              const mx = Math.min(maskW - 1, Math.floor((x / WORK_W) * maskW));
              if (catArr[rowOff + mx] === 4) {
                const p = (y * WORK_W + x) * 4;
                clothSum +=
                  0.299 * framePixels[p] +
                  0.587 * framePixels[p + 1] +
                  0.114 * framePixels[p + 2];
                clothCount += 1;
              }
            }
          }
          if (clothCount > 30) {
            const targetRef = clamp((clothSum / clothCount) * 1.15, 65, 240);
            this.smoothedRefLuma =
              this.smoothedRefLuma * 0.88 + targetRef * 0.12;
          }

          const isOriginalColor =
            Boolean(opts.preserveOriginalColor) ||
            opts.colorHex.toLowerCase() === 'original';
          const rgb = isOriginalColor
            ? { r: 100, g: 116, b: 139 }
            : hexToRgb(opts.colorHex);
          const targetLuma =
            (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
          const lift = targetLuma < 0.2 ? 20 : targetLuma < 0.35 ? 10 : 0;
          const tr = Math.min(255, rgb.r + lift);
          const tg = Math.min(255, rgb.g + lift);
          const tb = Math.min(255, rgb.b + lift);
          const refLuma = this.smoothedRefLuma;

          const relitOut = this.relitSmallImg.data;
          const fgOut = this.fgMaskSmallImg.data;

          const wxScale = WORK_W / OUT_W;
          const wyScale = WORK_H / OUT_H;
          const neckX = scaledPose.neckAnchor.x * wxScale;
          const neckY =
            (scaledPose.neckAnchor.y + opts.yOffsetPx * sy) * wyScale;
          const swWork = scaledPose.shoulderWidth * wxScale;
          const hipYWork = scaledPose.hipCenter.y * wyScale;

          // Active garment zone for old-shirt suppression (prevents old patterned collar/shoulders peeking out)
          const torsoTopY = neckY - swWork * 0.12;
          const torsoBotY = hipYWork + swWork * 0.18;
          const torsoHalfW = swWork * 0.72 * (fitProfile.widthScale / 1.08);

          const chestBlockTop = neckY + swWork * 0.03;
          const chestBlockBot = neckY + swWork * 0.68;
          const chestBlockHalfW = swWork * 0.38;

          // Sleeve reach check in work coords (for half sleeves, NEVER suppress past 72% upper arm)
          const lShX = sleeveTargets.leftShoulder.x * wxScale;
          const lShY = sleeveTargets.leftShoulder.y * wyScale;
          const lEndX = sleeveTargets.leftSleeveEnd.x * wxScale;
          const lEndY = sleeveTargets.leftSleeveEnd.y * wyScale;
          const rShX = sleeveTargets.rightShoulder.x * wxScale;
          const rShY = sleeveTargets.rightShoulder.y * wxScale;
          const rEndX = sleeveTargets.rightSleeveEnd.x * wxScale;
          const rEndY = sleeveTargets.rightSleeveEnd.y * wyScale;
          const sleeveMaskRadSq = Math.pow(Math.max(10, swWork * 0.24), 2);

          // Forward arm check (hand/forearm reaching across chest)
          const leftArmForward =
            pose.leftWristZ > 0.22 &&
            Boolean(scaledPose.leftElbow) &&
            Boolean(scaledPose.leftWrist);
          const rightArmForward =
            pose.rightWristZ > 0.22 &&
            Boolean(scaledPose.rightElbow) &&
            Boolean(scaledPose.rightWrist);
          const armRadiusSq = Math.pow(Math.max(8, swWork * 0.16), 2);

          const lElbX = (scaledPose.leftElbow?.x ?? 0) * wxScale;
          const lElbY = (scaledPose.leftElbow?.y ?? 0) * wyScale;
          const lWriX = (scaledPose.leftWrist?.x ?? 0) * wxScale;
          const lWriY = (scaledPose.leftWrist?.y ?? 0) * wyScale;

          const rElbX = (scaledPose.rightElbow?.x ?? 0) * wxScale;
          const rElbY = (scaledPose.rightElbow?.y ?? 0) * wyScale;
          const rWriX = (scaledPose.rightWrist?.x ?? 0) * wxScale;
          const rWriY = (scaledPose.rightWrist?.y ?? 0) * wyScale;

          for (let y = 0; y < WORK_H; y++) {
            const my = Math.min(maskH - 1, Math.floor((y / WORK_H) * maskH));
            const rowOff = my * maskW;
            for (let x = 0; x < WORK_W; x++) {
              const mx = Math.min(maskW - 1, Math.floor((x / WORK_W) * maskW));
              const cls = catArr[rowOff + mx];
              const p = (y * WORK_W + x) * 4;

              // Check if pixel is inside torso OR active sleeve segment
              const inTorsoZone =
                y >= torsoTopY &&
                y <= torsoBotY &&
                Math.abs(x - neckX) <= torsoHalfW;
              const inActiveSleeve =
                distToSegmentSq(x, y, lShX, lShY, lEndX, lEndY) <=
                  sleeveMaskRadSq ||
                distToSegmentSq(x, y, rShX, rShY, rEndX, rEndY) <=
                  sleeveMaskRadSq;

              if (cls === 4 && (inTorsoZone || inActiveSleeve)) {
                const r = framePixels[p];
                const g = framePixels[p + 1];
                const b = framePixels[p + 2];
                const yLuma = 0.299 * r + 0.587 * g + 0.114 * b;
                const ratio = clamp(yLuma / refLuma, 0.1, 1.4);
                const shade = clamp(0.24 + 0.8 * Math.pow(ratio, 0.84), 0.2, 1.2);
                relitOut[p] = clamp(tr * shade, 0, 255);
                relitOut[p + 1] = clamp(tg * shade, 0, 255);
                relitOut[p + 2] = clamp(tb * shade, 0, 255);
                relitOut[p + 3] = 255;
              } else {
                relitOut[p] = 0;
                relitOut[p + 1] = 0;
                relitOut[p + 2] = 0;
                relitOut[p + 3] = 0;
              }

              const isChestSkinHole =
                cls === 2 &&
                y >= chestBlockTop &&
                y <= chestBlockBot &&
                Math.abs(x - neckX) <= chestBlockHalfW;

              let isForwardArmCloth = false;
              if (cls === 4 && (leftArmForward || rightArmForward)) {
                if (
                  leftArmForward &&
                  distToSegmentSq(x, y, lElbX, lElbY, lWriX, lWriY) <=
                    armRadiusSq
                ) {
                  isForwardArmCloth = true;
                } else if (
                  rightArmForward &&
                  distToSegmentSq(x, y, rElbX, rElbY, rWriX, rWriY) <=
                    armRadiusSq
                ) {
                  isForwardArmCloth = true;
                }
              }

              // 1=Hair, 2=Body-skin (neck/hands/forearms), 3=Face-skin, 5=Accessories
              if (
                cls === 1 ||
                cls === 3 ||
                cls === 5 ||
                (cls === 2 && !isChestSkinHole) ||
                isForwardArmCloth
              ) {
                fgOut[p] = 255;
                fgOut[p + 1] = 255;
                fgOut[p + 2] = 255;
                fgOut[p + 3] = 255;
              } else {
                fgOut[p] = 0;
                fgOut[p + 1] = 0;
                fgOut[p + 2] = 0;
                fgOut[p + 3] = 0;
              }
            }
          }
        }
      } finally {
        segRes.close();
      }
    }

    // 3. Composite: Original Frame -> Relit Old-Shirt Underlay -> 3D Volumetric WebGL Garment -> Foreground Skin/Hair/Hands
    this.compCtx.clearRect(0, 0, OUT_W, OUT_H);
    this.compCtx.drawImage(this.origFrameCanvas, 0, 0);

    if (hasSegMasks) {
      this.relitSmallCtx.putImageData(this.relitSmallImg, 0, 0);
      this.relitBlurCtx.clearRect(0, 0, WORK_W, WORK_H);
      this.relitBlurCtx.filter = 'blur(1.2px)';
      this.relitBlurCtx.drawImage(this.relitSmallCanvas, 0, 0);
      this.relitBlurCtx.filter = 'none';
      this.compCtx.drawImage(this.relitBlurCanvas, 0, 0, OUT_W, OUT_H);
    }

    this.compCtx.save();
    this.compCtx.shadowColor = 'rgba(2, 6, 23, 0.30)';
    this.compCtx.shadowBlur = 12;
    this.compCtx.shadowOffsetY = 5;
    if (
      opts.threeCanvas &&
      opts.threeCanvas.width > 0 &&
      opts.threeCanvas.height > 0
    ) {
      this.compCtx.filter = 'blur(0.35px)';
      this.compCtx.drawImage(opts.threeCanvas, 0, 0, OUT_W, OUT_H);
      this.compCtx.filter = 'none';
    } else {
      drawArticulatedGarment2D(this.compCtx, scaledPose, {
        garmentType: opts.garmentType,
        sleeveType: opts.sleeveType,
        colorHex: opts.colorHex,
        imageUrl: opts.imageUrl,
        preserveOriginalColor: opts.preserveOriginalColor,
        fitProfile,
        scaleAdjust: opts.scaleAdjust,
        yOffsetPx: opts.yOffsetPx * sy,
      });
    }
    this.compCtx.restore();

    if (hasSegMasks) {
      this.fgMaskSmallCtx.putImageData(this.fgMaskSmallImg, 0, 0);
      this.fgMaskBlurCtx.clearRect(0, 0, WORK_W, WORK_H);
      this.fgMaskBlurCtx.filter = 'blur(1.1px)';
      this.fgMaskBlurCtx.drawImage(this.fgMaskSmallCanvas, 0, 0);
      this.fgMaskBlurCtx.filter = 'none';

      this.fgLayerCtx.save();
      this.fgLayerCtx.globalCompositeOperation = 'source-over';
      this.fgLayerCtx.clearRect(0, 0, OUT_W, OUT_H);
      this.fgLayerCtx.drawImage(this.origFrameCanvas, 0, 0);
      this.fgLayerCtx.globalCompositeOperation = 'destination-in';
      this.fgLayerCtx.drawImage(this.fgMaskBlurCanvas, 0, 0, OUT_W, OUT_H);
      this.fgLayerCtx.restore();

      this.compCtx.drawImage(this.fgLayerCanvas, 0, 0);
    }

    // 4. Present synchronized frame to stage canvas
    targetCtx.clearRect(0, 0, dstW, dstH);
    targetCtx.drawImage(this.compCanvas, 0, 0, dstW, dstH);

    if (opts.showSkeleton) {
      drawPoseSkeleton(targetCtx, pose, opts.sleeveType);
    }
  }
}
