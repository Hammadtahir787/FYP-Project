import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { GarmentType, SleeveType } from '../types/product';
import {
  scanBodyContourAndLighting,
  type BodyContourProfile,
} from './bodyContour';
import {
  computeFitProfile,
  computeSleeveTargets,
  type FitProfile,
} from './garmentFitting';
import { buildArticulatedGarmentMesh } from './garmentMeshBuilder';
import {
  getBackGarmentCanvas,
  getCleanColorizedGarmentCanvas,
  getGarmentNormalSource,
} from './garmentPhotoAssets';
import { drawArticulatedGarment2D } from './garmentWarp';
import { drawPoseSkeleton } from './overlay2d';
import { getObjectCoverRect, type TrackedPose } from './poseTracker';
import {
  WebGLGarmentRenderer,
  type WebcamRoomLighting,
} from './webglGarmentRenderer';

const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';

const OUT_W = 640;
const OUT_H = 480;
const WORK_W = 192;
const WORK_H = 144;
const AMBIENT_SIZE = 16;

let videoSegmenterPromise: Promise<ImageSegmenter> | null = null;
let lastSegTimestamp = 0;

export type RenderSourceMedia =
  | HTMLVideoElement
  | HTMLCanvasElement
  | HTMLImageElement;

export async function getVideoClothSegmenter(): Promise<ImageSegmenter> {
  if (videoSegmenterPromise) return videoSegmenterPromise;

  videoSegmenterPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    for (const delegate of ['GPU', 'CPU'] as const) {
      try {
        return await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SEGMENTER_MODEL_URL,
            delegate,
          },
          runningMode: 'VIDEO',
          outputCategoryMask: false,
          outputConfidenceMasks: true,
        });
      } catch {
        // Fallback to CPU delegate
      }
    }
    throw new Error('Unable to initialize ImageSegmenter.');
  })();

  videoSegmenterPromise.catch(() => {
    videoSegmenterPromise = null;
  });

  return videoSegmenterPromise;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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
    shoulderSpan3DPx: pose.shoulderSpan3DPx * sx,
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

function getSourceDimensions(source: RenderSourceMedia): {
  w: number;
  h: number;
  ready: boolean;
} {
  if (source instanceof HTMLVideoElement) {
    return {
      w: source.videoWidth,
      h: source.videoHeight,
      ready: source.readyState >= 2 && source.videoWidth > 0,
    };
  }
  if (source instanceof HTMLImageElement) {
    const w = source.naturalWidth || source.width;
    const h = source.naturalHeight || source.height;
    return { w, h, ready: source.complete && w > 0 && h > 0 };
  }
  return {
    w: source.width,
    h: source.height,
    ready: source.width > 0 && source.height > 0,
  };
}

export interface LiveClothOptions {
  enabled: boolean;
  mirrored?: boolean;
  productId?: string;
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

  private tinyAmbientCanvas: HTMLCanvasElement;
  private tinyAmbientCtx: CanvasRenderingContext2D;

  private clothEraseSmallCanvas: HTMLCanvasElement;
  private clothEraseSmallCtx: CanvasRenderingContext2D;
  private clothEraseSmallImg: ImageData;

  private clothEraseBlurCanvas: HTMLCanvasElement;
  private clothEraseBlurCtx: CanvasRenderingContext2D;

  private neckSynthSmallCanvas: HTMLCanvasElement;
  private neckSynthSmallCtx: CanvasRenderingContext2D;
  private neckSynthSmallImg: ImageData;

  private neckSynthBlurCanvas: HTMLCanvasElement;
  private neckSynthBlurCtx: CanvasRenderingContext2D;

  private fgMaskSmallCanvas: HTMLCanvasElement;
  private fgMaskSmallCtx: CanvasRenderingContext2D;
  private fgMaskSmallImg: ImageData;

  private fgMaskBlurCanvas: HTMLCanvasElement;
  private fgMaskBlurCtx: CanvasRenderingContext2D;

  private silClipSmallCanvas: HTMLCanvasElement;
  private silClipSmallCtx: CanvasRenderingContext2D;
  private silClipSmallImg: ImageData;

  private silClipBlurCanvas: HTMLCanvasElement;
  private silClipBlurCtx: CanvasRenderingContext2D;

  private fgLayerCanvas: HTMLCanvasElement;
  private fgLayerCtx: CanvasRenderingContext2D;

  private threeAlphaCanvas: HTMLCanvasElement;
  private threeAlphaCtx: CanvasRenderingContext2D;

  private shirtLayerCanvas: HTMLCanvasElement;
  private shirtLayerCtx: CanvasRenderingContext2D;

  private smoothFgAlpha = new Float32Array(WORK_W * WORK_H);
  private smoothPersonAlpha = new Float32Array(WORK_W * WORK_H);
  private smoothEraseAlpha = new Float32Array(WORK_W * WORK_H);
  private smoothNeckAlpha = new Float32Array(WORK_W * WORK_H);

  private rowBgLeft = new Float32Array(WORK_H * 3);
  private rowBgRight = new Float32Array(WORK_H * 3);
  private colFrontRimWorkY = new Float32Array(WORK_W);
  private hasTempBuffers = false;

  private prevContour: BodyContourProfile | null = null;
  private frameCounter = 0;
  private ambientTint = { r: 255, g: 255, b: 255, needsMultiply: false };
  private roomLighting: WebcamRoomLighting = {
    leftRgb: [1, 1, 1],
    rightRgb: [1, 1, 1],
    ambientTintRgb: [1, 1, 1],
    blackFloor: 0.055,
    lightDirX: 0.25,
  };
  private webglRenderer = new WebGLGarmentRenderer(OUT_W, OUT_H);

  isWebGLActive(): boolean {
    return this.webglRenderer.isSupported();
  }

  constructor() {
    const makeCtx = (canvas: HTMLCanvasElement, freq = false) => {
      const ctx = canvas.getContext('2d', freq ? { willReadFrequently: true } : undefined)!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      return ctx;
    };

    this.origFrameCanvas = document.createElement('canvas');
    this.origFrameCanvas.width = OUT_W;
    this.origFrameCanvas.height = OUT_H;
    this.origFrameCtx = makeCtx(this.origFrameCanvas);

    this.compCanvas = document.createElement('canvas');
    this.compCanvas.width = OUT_W;
    this.compCanvas.height = OUT_H;
    this.compCtx = makeCtx(this.compCanvas);

    this.smallFrameCanvas = document.createElement('canvas');
    this.smallFrameCanvas.width = WORK_W;
    this.smallFrameCanvas.height = WORK_H;
    this.smallFrameCtx = makeCtx(this.smallFrameCanvas, true);

    this.tinyAmbientCanvas = document.createElement('canvas');
    this.tinyAmbientCanvas.width = AMBIENT_SIZE;
    this.tinyAmbientCanvas.height = AMBIENT_SIZE;
    this.tinyAmbientCtx = makeCtx(this.tinyAmbientCanvas, true);

    this.clothEraseSmallCanvas = document.createElement('canvas');
    this.clothEraseSmallCanvas.width = WORK_W;
    this.clothEraseSmallCanvas.height = WORK_H;
    this.clothEraseSmallCtx = makeCtx(this.clothEraseSmallCanvas);
    this.clothEraseSmallImg = this.clothEraseSmallCtx.createImageData(WORK_W, WORK_H);

    this.clothEraseBlurCanvas = document.createElement('canvas');
    this.clothEraseBlurCanvas.width = WORK_W;
    this.clothEraseBlurCanvas.height = WORK_H;
    this.clothEraseBlurCtx = makeCtx(this.clothEraseBlurCanvas);

    this.neckSynthSmallCanvas = document.createElement('canvas');
    this.neckSynthSmallCanvas.width = WORK_W;
    this.neckSynthSmallCanvas.height = WORK_H;
    this.neckSynthSmallCtx = makeCtx(this.neckSynthSmallCanvas);
    this.neckSynthSmallImg = this.neckSynthSmallCtx.createImageData(WORK_W, WORK_H);

    this.neckSynthBlurCanvas = document.createElement('canvas');
    this.neckSynthBlurCanvas.width = WORK_W;
    this.neckSynthBlurCanvas.height = WORK_H;
    this.neckSynthBlurCtx = makeCtx(this.neckSynthBlurCanvas);

    this.fgMaskSmallCanvas = document.createElement('canvas');
    this.fgMaskSmallCanvas.width = WORK_W;
    this.fgMaskSmallCanvas.height = WORK_H;
    this.fgMaskSmallCtx = makeCtx(this.fgMaskSmallCanvas);
    this.fgMaskSmallImg = this.fgMaskSmallCtx.createImageData(WORK_W, WORK_H);

    this.fgMaskBlurCanvas = document.createElement('canvas');
    this.fgMaskBlurCanvas.width = WORK_W;
    this.fgMaskBlurCanvas.height = WORK_H;
    this.fgMaskBlurCtx = makeCtx(this.fgMaskBlurCanvas);

    this.silClipSmallCanvas = document.createElement('canvas');
    this.silClipSmallCanvas.width = WORK_W;
    this.silClipSmallCanvas.height = WORK_H;
    this.silClipSmallCtx = makeCtx(this.silClipSmallCanvas);
    this.silClipSmallImg = this.silClipSmallCtx.createImageData(WORK_W, WORK_H);

    this.silClipBlurCanvas = document.createElement('canvas');
    this.silClipBlurCanvas.width = WORK_W;
    this.silClipBlurCanvas.height = WORK_H;
    this.silClipBlurCtx = makeCtx(this.silClipBlurCanvas);

    this.fgLayerCanvas = document.createElement('canvas');
    this.fgLayerCanvas.width = OUT_W;
    this.fgLayerCanvas.height = OUT_H;
    this.fgLayerCtx = makeCtx(this.fgLayerCanvas);

    this.threeAlphaCanvas = document.createElement('canvas');
    this.threeAlphaCanvas.width = WORK_W;
    this.threeAlphaCanvas.height = WORK_H;
    this.threeAlphaCtx = makeCtx(this.threeAlphaCanvas, true);

    this.shirtLayerCanvas = document.createElement('canvas');
    this.shirtLayerCanvas.width = OUT_W;
    this.shirtLayerCanvas.height = OUT_H;
    this.shirtLayerCtx = makeCtx(this.shirtLayerCanvas);
  }

  private sampleAmbientLightingThrottled(onSampleAmbient?: (r: number, g: number, b: number) => void): void {
    // Throttle ambient webcam sampling to once every 15 frames via 16x16 downscaled canvas
    if (this.frameCounter % 15 !== 0) return;

    this.tinyAmbientCtx.drawImage(this.origFrameCanvas, 0, 0, AMBIENT_SIZE, AMBIENT_SIZE);
    const px = this.tinyAmbientCtx.getImageData(0, 0, AMBIENT_SIZE, AMBIENT_SIZE).data;
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let lr = 0;
    let lg = 0;
    let lb = 0;
    let lCount = 0;
    let rr = 0;
    let rg = 0;
    let rb = 0;
    let rCount = 0;
    const lumas: number[] = [];
    const total = AMBIENT_SIZE * AMBIENT_SIZE;

    for (let y = 0; y < AMBIENT_SIZE; y++) {
      for (let x = 0; x < AMBIENT_SIZE; x++) {
        const i = (y * AMBIENT_SIZE + x) * 4;
        const rPx = px[i];
        const gPx = px[i + 1];
        const bPx = px[i + 2];
        sr += rPx;
        sg += gPx;
        sb += bPx;
        lumas.push((0.299 * rPx + 0.587 * gPx + 0.114 * bPx) / 255);
        if (x < AMBIENT_SIZE / 2) {
          lr += rPx;
          lg += gPx;
          lb += bPx;
          lCount += 1;
        } else {
          rr += rPx;
          rg += gPx;
          rb += bPx;
          rCount += 1;
        }
      }
    }

    const r = sr / total;
    const g = sg / total;
    const b = sb / total;
    if (onSampleAmbient) {
      onSampleAmbient(r, g, b);
    }

    lumas.sort((a, c) => a - c);
    const dark5Pct = lumas[Math.max(0, Math.floor(lumas.length * 0.05))] ?? 0.06;
    const blackFloor = clamp(dark5Pct * 0.85, 0.04, 0.125);

    const avgLuma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const maxC = Math.max(1, r, g, b);
    const expGain = clamp(0.84 + avgLuma * 0.22, 0.84, 1.04);
    const tr = Math.round(clamp((0.86 + (r / maxC) * 0.14) * expGain * 255, 200, 255));
    const tg = Math.round(clamp((0.86 + (g / maxC) * 0.14) * expGain * 255, 200, 255));
    const tb = Math.round(clamp((0.86 + (b / maxC) * 0.14) * expGain * 255, 200, 255));

    const lMax = Math.max(1, lr / lCount, lg / lCount, lb / lCount);
    const rMax = Math.max(1, rr / rCount, rg / rCount, rb / rCount);
    const leftLuma = (0.299 * lr + 0.587 * lg + 0.114 * lb) / (Math.max(1, lCount) * 255);
    const rightLuma = (0.299 * rr + 0.587 * rg + 0.114 * rb) / (Math.max(1, rCount) * 255);
    const lightDirX = clamp((rightLuma - leftLuma) * 3.2, -1, 1);

    this.ambientTint = {
      r: tr,
      g: tg,
      b: tb,
      needsMultiply: tr < 252 || tg < 252 || tb < 252,
    };

    const lExp = clamp(0.84 + leftLuma * 0.22, 0.8, 1.06);
    const rExp = clamp(0.84 + rightLuma * 0.22, 0.8, 1.06);
    this.roomLighting = {
      leftRgb: [
        clamp((0.86 + (lr / lCount / lMax) * 0.14) * lExp, 0.72, 1.05),
        clamp((0.86 + (lg / lCount / lMax) * 0.14) * lExp, 0.72, 1.05),
        clamp((0.86 + (lb / lCount / lMax) * 0.14) * lExp, 0.72, 1.05),
      ],
      rightRgb: [
        clamp((0.86 + (rr / rCount / rMax) * 0.14) * rExp, 0.72, 1.05),
        clamp((0.86 + (rg / rCount / rMax) * 0.14) * rExp, 0.72, 1.05),
        clamp((0.86 + (rb / rCount / rMax) * 0.14) * rExp, 0.72, 1.05),
      ],
      ambientTintRgb: [tr / 255, tg / 255, tb / 255],
      blackFloor,
      lightDirX,
    };
  }

  processAndRender(
    targetCtx: CanvasRenderingContext2D,
    dstW: number,
    dstH: number,
    source: RenderSourceMedia,
    pose: TrackedPose | null,
    segmenter: ImageSegmenter | null,
    nowMs: number,
    opts: LiveClothOptions
  ): void {
    const dim = getSourceDimensions(source);
    if (!dim.ready || dstW <= 0 || dstH <= 0) return;

    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';

    // 1. Capture frame-locked video frame into 640x480
    const mirrored = opts.mirrored !== false;
    const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
      dim.w,
      dim.h,
      OUT_W,
      OUT_H
    );

    this.origFrameCtx.save();
    this.origFrameCtx.clearRect(0, 0, OUT_W, OUT_H);
    if (mirrored) {
      this.origFrameCtx.translate(OUT_W, 0);
      this.origFrameCtx.scale(-1, 1);
    }
    this.origFrameCtx.drawImage(source, offsetX, offsetY, drawW, drawH);
    this.origFrameCtx.restore();

    if (!opts.enabled || !pose || !pose.detected) {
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

    // 2. Throttled 16x16 ambient sampling (every 15 frames) + lightweight 192x144 work buffer
    this.sampleAmbientLightingThrottled(opts.onSampleAmbient);
    this.frameCounter += 1;

    this.smallFrameCtx.drawImage(this.origFrameCanvas, 0, 0, WORK_W, WORK_H);
    const framePixels = this.smallFrameCtx.getImageData(
      0,
      0,
      WORK_W,
      WORK_H
    ).data;

    // 3. Multi-class human parsing at 192x144 -> contour + separated neck/erase/foreground masks
    let hasSegMasks = false;
    let activeContour: BodyContourProfile | null = this.prevContour;

    if (segmenter) {
      lastSegTimestamp = Math.max(lastSegTimestamp + 1, Math.round(nowMs));
      const segRes = segmenter.segmentForVideo(
        this.smallFrameCanvas,
        lastSegTimestamp
      );

      try {
        const confMasks = segRes.confidenceMasks ?? [];
        const clothesMask = confMasks[4];
        if (clothesMask) {
          hasSegMasks = true;
          const maskW = clothesMask.width;
          const maskH = clothesMask.height;
          const bgArr = confMasks[0]?.getAsFloat32Array();
          const hairArr = confMasks[1]?.getAsFloat32Array();
          const bodySkinArr = confMasks[2]?.getAsFloat32Array();
          const faceSkinArr = confMasks[3]?.getAsFloat32Array();
          const clothesArr = clothesMask.getAsFloat32Array();
          const accArr = confMasks[5]?.getAsFloat32Array();

          activeContour = scanBodyContourAndLighting({
            workW: WORK_W,
            workH: WORK_H,
            outW: OUT_W,
            outH: OUT_H,
            maskW,
            maskH,
            bgArr,
            bodySkinArr,
            faceSkinArr,
            clothesArr,
            framePixels,
            poseOut: scaledPose,
            yOffsetOutPx: opts.yOffsetPx * sy,
            prev: this.prevContour,
          });
          this.prevContour = activeContour;

          // 4. Draw cached pre-lit garment parts (torso, leftSleeve, rightSleeve) at 100% opacity + GPU multiply ambient tint
          this.renderShirtLayerWithAmbient(
            scaledPose,
            opts,
            fitProfile,
            sy,
            activeContour
          );

          // Downscale rendered shirt alpha cleanly to WORK_W x WORK_H for collar/erase/forearm masks
          this.threeAlphaCtx.clearRect(0, 0, WORK_W, WORK_H);
          this.threeAlphaCtx.drawImage(
            this.shirtLayerCanvas,
            0,
            0,
            WORK_W,
            WORK_H
          );
          const shirtAlphaPixels = this.threeAlphaCtx.getImageData(
            0,
            0,
            WORK_W,
            WORK_H
          ).data;

          const wxScale = WORK_W / OUT_W;
          const wyScale = WORK_H / OUT_H;
          const neckX =
            (activeContour.neckLeftX + activeContour.neckRightX) * 0.5 * wxScale;
          const shCenterY =
            (scaledPose.shoulderCenter.y + opts.yOffsetPx * sy) * wyScale;
          const spanPx = Math.max(
            scaledPose.shoulderWidth,
            scaledPose.shoulderSpan3DPx * 0.55
          );
          const swWork = spanPx * wxScale;

          const chinGuardY = scaledPose.chinPoint
            ? scaledPose.chinPoint.y * wyScale + swWork * 0.03
            : shCenterY - swWork * 0.25;
          const neckLeftWork = activeContour.neckLeftX * wxScale;
          const neckRightWork = activeContour.neckRightX * wxScale;
          const collarCenterY = activeContour.collarBaseY * wyScale;
          const neckHalfTop = Math.max(6, (neckRightWork - neckLeftWork) * 0.52);

          // Sample per-row clean room background near body left/right margins (O(W*H/2) at 192x144)
          let lastLeftR = 215,
            lastLeftG = 195,
            lastLeftB = 180;
          let lastRightR = 225,
            lastRightG = 225,
            lastRightB = 225;

          const approxTorsoCx = clamp(Math.round(neckX), 0, WORK_W - 1);
          const scanOffsetX = Math.round(swWork * 0.4);
          for (let y = 0; y < WORK_H; y++) {
            const my = Math.min(maskH - 1, Math.floor((y / WORK_H) * maskH));
            const rowOff = my * maskW;
            const outRow = y * WORK_W;

            let lR = 0,
              lG = 0,
              lB = 0,
              lC = 0;
            for (let x = Math.max(1, approxTorsoCx - scanOffsetX); x >= 1; x -= 2) {
              const mx = Math.min(maskW - 1, Math.floor((x / WORK_W) * maskW));
              const bgP = bgArr ? bgArr[rowOff + mx] : 1 - clothesArr[rowOff + mx];
              if (bgP > 0.78) {
                const p = (outRow + x) * 4;
                lR += framePixels[p];
                lG += framePixels[p + 1];
                lB += framePixels[p + 2];
                lC += 1;
                if (lC >= 3) break;
              }
            }
            if (lC > 0) {
              lastLeftR = lR / lC;
              lastLeftG = lG / lC;
              lastLeftB = lB / lC;
            }
            this.rowBgLeft[y * 3] = lastLeftR;
            this.rowBgLeft[y * 3 + 1] = lastLeftG;
            this.rowBgLeft[y * 3 + 2] = lastLeftB;

            let rR = 0,
              rG = 0,
              rB = 0,
              rC = 0;
            for (
              let x = Math.min(WORK_W - 2, approxTorsoCx + scanOffsetX);
              x < WORK_W - 1;
              x += 2
            ) {
              const mx = Math.min(maskW - 1, Math.floor((x / WORK_W) * maskW));
              const bgP = bgArr ? bgArr[rowOff + mx] : 1 - clothesArr[rowOff + mx];
              if (bgP > 0.78) {
                const p = (outRow + x) * 4;
                rR += framePixels[p];
                rG += framePixels[p + 1];
                rB += framePixels[p + 2];
                rC += 1;
                if (rC >= 3) break;
              }
            }
            if (rC > 0) {
              lastRightR = rR / rC;
              lastRightG = rG / rC;
              lastRightB = rB / rC;
            }
            this.rowBgRight[y * 3] = lastRightR;
            this.rowBgRight[y * 3 + 1] = lastRightG;
            this.rowBgRight[y * 3 + 2] = lastRightB;
          }

          // Column-scan front collar rim curve on WORK_W x WORK_H
          const neckScanL = Math.max(0, Math.floor(neckX - swWork * 0.26));
          const neckScanR = Math.min(WORK_W - 1, Math.ceil(neckX + swWork * 0.26));
          const holeTopSearchY = Math.max(0, Math.round(chinGuardY));
          const holeBotSearchY = Math.min(
            WORK_H - 1,
            Math.round(shCenterY + swWork * 0.34)
          );

          for (let x = neckScanL; x <= neckScanR; x++) {
            const normDx = clamp(
              Math.abs(x - neckX) / Math.max(5, swWork * 0.22),
              0,
              1
            );
            const fallbackRimY = collarCenterY - normDx * normDx * swWork * 0.085;
            let detectedRimY = fallbackRimY;
            let prevSolid = false;
            let lastSolidStart = -1;
            let sawAnyHole = false;
            for (let y = holeTopSearchY; y <= holeBotSearchY; y++) {
              const solid = shirtAlphaPixels[(y * WORK_W + x) * 4 + 3] >= 145;
              if (!solid) {
                sawAnyHole = true;
              } else if (!prevSolid && sawAnyHole) {
                lastSolidStart = y;
              }
              prevSolid = solid;
            }
            if (lastSolidStart > holeTopSearchY + 1) {
              detectedRimY = lastSolidStart;
            }
            this.colFrontRimWorkY[x] = detectedRimY;
          }

          const eraseOut = this.clothEraseSmallImg.data;
          const neckOut = this.neckSynthSmallImg.data;
          const fgOut = this.fgMaskSmallImg.data;
          const silOut = this.silClipSmallImg.data;

          const lElbX = (scaledPose.leftElbow?.x ?? 0) * wxScale;
          const lElbY = (scaledPose.leftElbow?.y ?? 0) * wyScale;
          const lWriX = (scaledPose.leftWrist?.x ?? 0) * wxScale;
          const lWriY = (scaledPose.leftWrist?.y ?? 0) * wyScale;
          const rElbX = (scaledPose.rightElbow?.x ?? 0) * wxScale;
          const rElbY = (scaledPose.rightElbow?.y ?? 0) * wyScale;
          const rWriX = (scaledPose.rightWrist?.x ?? 0) * wxScale;
          const rWriY = (scaledPose.rightWrist?.y ?? 0) * wyScale;
          const hasLeftForearmPts =
            Boolean(scaledPose.leftElbow) && Boolean(scaledPose.leftWrist);
          const hasRightForearmPts =
            Boolean(scaledPose.rightElbow) && Boolean(scaledPose.rightWrist);
          // Extend wrist point slightly past palm/fingers so foreground hand over chest never clips fingers
          const lHandTipX = hasLeftForearmPts ? lWriX + (lWriX - lElbX) * 0.22 : lWriX;
          const lHandTipY = hasLeftForearmPts ? lWriY + (lWriY - lElbY) * 0.22 : lWriY;
          const rHandTipX = hasRightForearmPts ? rWriX + (rWriX - rElbX) * 0.22 : rWriX;
          const rHandTipY = hasRightForearmPts ? rWriY + (rWriY - rElbY) * 0.22 : rWriY;

          const handOccRadSq = Math.pow(Math.max(8, swWork * 0.22), 2);
          const wristHandRadSq = Math.pow(Math.max(7, swWork * 0.17), 2);
          const isFullSleeve = opts.sleeveType === 'full';
          // Positive Z offset in poseTracker indicates arm/wrist closer to camera than shoulder plane
          const leftHandOverChest =
            hasLeftForearmPts &&
            Math.abs(lWriX - neckX) < swWork * 0.48 &&
            lWriY >= shCenterY - swWork * 0.1 &&
            lWriY <= shCenterY + swWork * 1.15;
          const rightHandOverChest =
            hasRightForearmPts &&
            Math.abs(rWriX - neckX) < swWork * 0.48 &&
            rWriY >= shCenterY - swWork * 0.1 &&
            rWriY <= shCenterY + swWork * 1.15;
          const leftArmCrossing = scaledPose.leftWristZ > 0.18 && leftHandOverChest;
          const rightArmCrossing = scaledPose.rightWristZ > 0.18 && rightHandOverChest;

          const chestBlockBot = shCenterY + swWork * 0.64;
          const chestBlockHalfW = swWork * 0.36;
          const eraseMaxY = Math.max(
            scaledPose.hipCenter.y * wyScale + swWork * 0.14,
            shCenterY + scaledPose.torsoHeight * wyScale * 1.08
          );
          const eraseMaxHalfW = swWork * 0.85;

          const lit = activeContour.lighting;
          const jawCenterX = scaledPose.chinPoint
            ? scaledPose.chinPoint.x * wxScale
            : neckX;
          const throatCx = lerp(jawCenterX, neckX, 0.5);
          // Responsive temporal EMA (0.88) keeps masks locked without lag trails during fast motion
          const maskEma = this.hasTempBuffers ? 0.88 : 1.0;

          for (let y = 0; y < WORK_H; y++) {
            const my = Math.min(maskH - 1, Math.floor((y / WORK_H) * maskH));
            const rowOff = my * maskW;
            const bgL_R = this.rowBgLeft[y * 3];
            const bgL_G = this.rowBgLeft[y * 3 + 1];
            const bgL_B = this.rowBgLeft[y * 3 + 2];
            const bgR_R = this.rowBgRight[y * 3];
            const bgR_G = this.rowBgRight[y * 3 + 1];
            const bgR_B = this.rowBgRight[y * 3 + 2];

            for (let x = 0; x < WORK_W; x++) {
              const mx = Math.min(maskW - 1, Math.floor((x / WORK_W) * maskW));
              const mIdx = rowOff + mx;
              const p = (y * WORK_W + x) * 4;
              const flatIdx = y * WORK_W + x;

              const bgP = bgArr ? bgArr[mIdx] : 0;
              const hairP = hairArr ? hairArr[mIdx] : 0;
              const bodySkinP = bodySkinArr ? bodySkinArr[mIdx] : 0;
              const faceSkinP = faceSkinArr ? faceSkinArr[mIdx] : 0;
              const clothP = clothesArr[mIdx];
              const accP = accArr ? accArr[mIdx] : 0;

              const rawPersonP = bgArr
                ? clamp(1 - bgP, 0, 1)
                : clamp(hairP + bodySkinP + faceSkinP + clothP + accP, 0, 1);
              const smoothedPerson =
                this.smoothPersonAlpha[flatIdx] * (1 - maskEma) +
                rawPersonP * maskEma;
              this.smoothPersonAlpha[flatIdx] = smoothedPerson;

              // Expanded 1px silhouette mask for smooth outer anti-aliased edge while keeping interior 100% solid
              const silAlpha = smoothstep(0.08, 0.28, smoothedPerson);
              silOut[p] = 255;
              silOut[p + 1] = 255;
              silOut[p + 2] = 255;
              silOut[p + 3] = Math.round(silAlpha * 255);

              const renderedShirtAlpha = shirtAlphaPixels[p + 3] / 255;

              const nearLeftForearm =
                hasLeftForearmPts &&
                (isFullSleeve && !leftArmCrossing
                  ? Math.hypot(x - lWriX, y - lWriY) *
                      Math.hypot(x - lWriX, y - lWriY) <=
                    wristHandRadSq
                  : distToSegmentSq(x, y, lElbX, lElbY, lHandTipX, lHandTipY) <=
                    handOccRadSq);
              const nearRightForearm =
                hasRightForearmPts &&
                (isFullSleeve && !rightArmCrossing
                  ? Math.hypot(x - rWriX, y - rWriY) *
                      Math.hypot(x - rWriX, y - rWriY) <=
                    wristHandRadSq
                  : distToSegmentSq(x, y, rElbX, rElbY, rHandTipX, rHandTipY) <=
                    handOccRadSq);
              const fgCrossingArmCloth =
                (leftArmCrossing && nearLeftForearm) ||
                (rightArmCrossing && nearRightForearm)
                  ? clothP
                  : 0;

              // A. Neckline skin reconstruction (removes turtleneck/double-collar inside neck hole)
              const pxLuma =
                0.299 * framePixels[p] +
                0.587 * framePixels[p + 1] +
                0.114 * framePixels[p + 2];
              const isWarmBareSkinPixel =
                !activeContour.hasHighNeckCloth &&
                bodySkinP > 0.65 &&
                clothP < 0.14 &&
                pxLuma > 92 &&
                framePixels[p] > framePixels[p + 2] + 5;

              let inThroatColumn = false;
              let targetNeckAlpha = 0;
              if (
                !scaledPose.facingBack &&
                x >= neckScanL &&
                x <= neckScanR &&
                y <= this.colFrontRimWorkY[x] + 1
              ) {
                const rimY = this.colFrontRimWorkY[x];
                const neckSpanY = Math.max(5, rimY - chinGuardY);
                const tY = clamp((y - chinGuardY) / neckSpanY, 0, 1);
                const maxNeckHalfX = lerp(
                  clamp(swWork * 0.135, neckHalfTop * 0.62, swWork * 0.16),
                  clamp(swWork * 0.175, neckHalfTop * 0.78, swWork * 0.21),
                  tY
                );
                const nx = Math.abs(x - throatCx) / Math.max(4, maxNeckHalfX);
                const chinCurveY = chinGuardY - 2 - Math.pow(nx, 2) * neckSpanY * 0.24;

                if (
                  nx <= 1.0 &&
                  y >= chinCurveY &&
                  hairP < 0.5 &&
                  smoothedPerson > 0.35
                ) {
                  inThroatColumn = true;
                  const realSkinOpen = isWarmBareSkinPixel
                    ? clamp((bodySkinP - 0.55) / 0.25, 0, 1)
                    : 0;
                  if (realSkinOpen < 0.9) {
                    const edgeFade = 1 - smoothstep(0.72, 1.0, nx);
                    const topFade = smoothstep(chinCurveY, chinCurveY + 3, y);
                    const botFade =
                      y <= rimY - 0.4 ? 1 : 1 - smoothstep(rimY - 0.4, rimY + 1, y);
                    targetNeckAlpha =
                      edgeFade * topFade * botFade * (1 - realSkinOpen);
                  }
                }
              }

              const smoothedNeck =
                this.smoothNeckAlpha[flatIdx] * (1 - maskEma) +
                targetNeckAlpha * maskEma;
              this.smoothNeckAlpha[flatIdx] = smoothedNeck;

              if (smoothedNeck > 0.02) {
                const rimY =
                  x >= neckScanL && x <= neckScanR
                    ? this.colFrontRimWorkY[x]
                    : collarCenterY;
                const nxSigned = clamp(
                  (x - throatCx) / Math.max(5, swWork * 0.165),
                  -1,
                  1
                );
                const cyl = 0.84 + 0.18 * Math.sqrt(Math.max(0.1, 1 - nxSigned * nxSigned * 0.88));
                const dir = lerp(lit.leftLumaRatio, lit.rightLumaRatio, nxSigned * 0.5 + 0.5);
                const chinDropSh =
                  0.84 +
                  0.16 *
                    smoothstep(
                      chinGuardY - 1,
                      chinGuardY + Math.max(5, (rimY - chinGuardY) * 0.52),
                      y
                    );
                const shade = clamp(cyl * (0.68 + 0.32 * dir) * chinDropSh, 0.56, 1.12);

                neckOut[p] = clamp(lit.neckSkinR * shade, 0, 255);
                neckOut[p + 1] = clamp(lit.neckSkinG * shade, 0, 255);
                neckOut[p + 2] = clamp(lit.neckSkinB * shade, 0, 255);
                neckOut[p + 3] = Math.round(smoothedNeck * 255);
              } else {
                neckOut[p] = 0;
                neckOut[p + 1] = 0;
                neckOut[p + 2] = 0;
                neckOut[p + 3] = 0;
              }

              // B. Protruding old-shirt wall background inpaint
              let targetEraseAlpha = 0;
              const isDarkNeckSideWing =
                !inThroatColumn &&
                y >= chinGuardY + 1 &&
                y <= collarCenterY + 5 &&
                Math.abs(x - throatCx) <= swWork * 0.3 &&
                hairP < 0.65 &&
                (clothP > 0.12 ||
                  (pxLuma < 88 && faceSkinP < 0.74 && smoothedPerson > 0.24));

              if (
                renderedShirtAlpha < 0.78 &&
                !nearLeftForearm &&
                !nearRightForearm &&
                !inThroatColumn &&
                hairP < 0.65 &&
                (isDarkNeckSideWing ||
                  (faceSkinP < 0.5 &&
                    y >= chinGuardY + 1 &&
                    y <= eraseMaxY &&
                    Math.abs(x - neckX) <= eraseMaxHalfW &&
                    clothP > 0.22))
              ) {
                const rawClothStrength = isDarkNeckSideWing
                  ? Math.max(smoothstep(0.12, 0.35, clothP), smoothstep(90, 52, pxLuma))
                  : smoothstep(0.2, 0.5, clothP);
                targetEraseAlpha =
                  rawClothStrength * smoothstep(0.84, 0.22, renderedShirtAlpha);
              }

              const smoothedErase =
                this.smoothEraseAlpha[flatIdx] * (1 - maskEma) +
                targetEraseAlpha * maskEma;
              this.smoothEraseAlpha[flatIdx] = smoothedErase;

              if (smoothedErase > 0.02) {
                const isLeftSide = x < neckX;
                eraseOut[p] = clamp(Math.round(isLeftSide ? bgL_R : bgR_R), 0, 255);
                eraseOut[p + 1] = clamp(Math.round(isLeftSide ? bgL_G : bgR_G), 0, 255);
                eraseOut[p + 2] = clamp(Math.round(isLeftSide ? bgL_B : bgR_B), 0, 255);
                eraseOut[p + 3] = Math.round(smoothedErase * 255);
              } else {
                eraseOut[p] = 0;
                eraseOut[p + 1] = 0;
                eraseOut[p + 2] = 0;
                eraseOut[p + 3] = 0;
              }

              // C. Foreground face, hair, bare lower-arms/hands occlusion mask
              const rimForCol =
                x >= neckScanL && x <= neckScanR
                  ? this.colFrontRimWorkY[x]
                  : collarCenterY;
              const isAboveNeckline = y <= rimForCol;

              const isCoveredChestSkin =
                !isAboveNeckline &&
                !nearLeftForearm &&
                !nearRightForearm &&
                y <= chestBlockBot &&
                Math.abs(x - neckX) <= chestBlockHalfW;

              const localizedAccP =
                isAboveNeckline || nearLeftForearm || nearRightForearm ? accP : 0;
              const skinMaskedByFullSleeve =
                isFullSleeve &&
                !isAboveNeckline &&
                !nearLeftForearm &&
                !nearRightForearm &&
                renderedShirtAlpha > 0.35;
              const exposedBodySkin =
                isCoveredChestSkin || skinMaskedByFullSleeve ? 0 : bodySkinP;

              const isWarmJawEdge = faceSkinP > 0.62 && clothP < 0.2 && pxLuma > 88;
              const suppressThroatFg =
                (inThroatColumn && !isWarmBareSkinPixel && !isWarmJawEdge) ||
                (isDarkNeckSideWing && hairP < 0.65);
              const rawFgScore = suppressThroatFg
                ? hairP < 0.65
                  ? 0
                  : hairP
                : Math.max(
                    hairP,
                    faceSkinP,
                    localizedAccP,
                    exposedBodySkin,
                    fgCrossingArmCloth
                  );

              const targetFgAlpha = clamp((rawFgScore - 0.38) / 0.34, 0, 1);
              const smoothedFg =
                this.smoothFgAlpha[flatIdx] * (1 - maskEma) +
                targetFgAlpha * maskEma;
              this.smoothFgAlpha[flatIdx] = smoothedFg;

              fgOut[p] = 255;
              fgOut[p + 1] = 255;
              fgOut[p + 2] = 255;
              fgOut[p + 3] = Math.round(smoothedFg * 255);
            }
          }
          this.hasTempBuffers = true;

          // Dilate body segmentation silhouette by ~4–5px in 640x480 space (1px 3x3 max at 192x144)
          // for natural draped garment thickness while blocking background bleed onto empty walls
          for (let y = 0; y < WORK_H; y++) {
            const yMin = y > 0 ? y - 1 : 0;
            const yMax = y < WORK_H - 1 ? y + 1 : WORK_H - 1;
            for (let x = 0; x < WORK_W; x++) {
              const xMin = x > 0 ? x - 1 : 0;
              const xMax = x < WORK_W - 1 ? x + 1 : WORK_W - 1;
              let maxP = this.smoothPersonAlpha[y * WORK_W + x];
              for (let yy = yMin; yy <= yMax; yy++) {
                const rowOffD = yy * WORK_W;
                for (let xx = xMin; xx <= xMax; xx++) {
                  const val = this.smoothPersonAlpha[rowOffD + xx];
                  if (val > maxP) maxP = val;
                }
              }
              const silAlpha = smoothstep(0.08, 0.28, maxP);
              const p = (y * WORK_W + x) * 4;
              silOut[p + 3] = Math.round(silAlpha * 255);
            }
          }

          // Smooth outer silhouette clip (~1.6px anti-aliased edge at 640x480; interior stays 100% solid)
          this.silClipSmallCtx.putImageData(this.silClipSmallImg, 0, 0);
          this.silClipBlurCtx.clearRect(0, 0, WORK_W, WORK_H);
          this.silClipBlurCtx.filter = 'blur(0.5px)';
          this.silClipBlurCtx.drawImage(this.silClipSmallCanvas, 0, 0);
          this.silClipBlurCtx.filter = 'none';

          this.shirtLayerCtx.save();
          this.shirtLayerCtx.globalCompositeOperation = 'destination-in';
          this.shirtLayerCtx.drawImage(this.silClipBlurCanvas, 0, 0, OUT_W, OUT_H);
          this.shirtLayerCtx.restore();
        }
      } finally {
        segRes.close();
      }
    }

    if (!hasSegMasks) {
      this.renderShirtLayerWithAmbient(
        scaledPose,
        opts,
        fitProfile,
        sy,
        activeContour
      );
    }

    // 5. Fast GPU-composited layering:
    //    Orig Frame -> Old Cloth Erase -> 100%-Opaque Pre-Shaded Shirt ->
    //    Neck Skin Cutout -> Collar Contact Shadow -> Foreground Face/Hair/Arms
    this.compCtx.clearRect(0, 0, OUT_W, OUT_H);
    this.compCtx.drawImage(this.origFrameCanvas, 0, 0);

    if (hasSegMasks) {
      this.clothEraseSmallCtx.putImageData(this.clothEraseSmallImg, 0, 0);
      this.clothEraseBlurCtx.clearRect(0, 0, WORK_W, WORK_H);
      this.clothEraseBlurCtx.filter = 'blur(0.8px)';
      this.clothEraseBlurCtx.drawImage(this.clothEraseSmallCanvas, 0, 0);
      this.clothEraseBlurCtx.filter = 'none';
      this.compCtx.drawImage(this.clothEraseBlurCanvas, 0, 0, OUT_W, OUT_H);
    }

    this.compCtx.globalCompositeOperation = 'source-over';
    this.compCtx.globalAlpha = 1.0;
    this.compCtx.drawImage(this.shirtLayerCanvas, 0, 0, OUT_W, OUT_H);

    if (hasSegMasks) {
      this.neckSynthSmallCtx.putImageData(this.neckSynthSmallImg, 0, 0);
      this.neckSynthBlurCtx.clearRect(0, 0, WORK_W, WORK_H);
      this.neckSynthBlurCtx.filter = 'blur(0.75px)';
      this.neckSynthBlurCtx.drawImage(this.neckSynthSmallCanvas, 0, 0);
      this.neckSynthBlurCtx.filter = 'none';
      this.compCtx.drawImage(this.neckSynthBlurCanvas, 0, 0, OUT_W, OUT_H);

      if (activeContour && !scaledPose.facingBack) {
        this.drawSeamContactShadows(
          this.compCtx,
          scaledPose,
          activeContour,
          opts.sleeveType,
          opts.yOffsetPx * sy
        );
      }

      this.fgMaskSmallCtx.putImageData(this.fgMaskSmallImg, 0, 0);
      this.fgMaskBlurCtx.clearRect(0, 0, WORK_W, WORK_H);
      this.fgMaskBlurCtx.filter = 'blur(0.95px)';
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

    // 6. Present frame to full display canvas resolution
    targetCtx.clearRect(0, 0, dstW, dstH);
    targetCtx.drawImage(this.compCanvas, 0, 0, dstW, dstH);

    if (opts.showSkeleton) {
      drawPoseSkeleton(targetCtx, pose, opts.sleeveType);
    }
  }

  private renderShirtLayerWithAmbient(
    scaledPose: TrackedPose,
    opts: LiveClothOptions,
    fitProfile: FitProfile,
    sy: number,
    activeContour: BodyContourProfile | null
  ): void {
    this.shirtLayerCtx.clearRect(0, 0, OUT_W, OUT_H);
    this.shirtLayerCtx.globalAlpha = 1.0;

    if (
      opts.threeCanvas &&
      opts.threeCanvas.width > 0 &&
      opts.threeCanvas.height > 0
    ) {
      this.shirtLayerCtx.drawImage(opts.threeCanvas, 0, 0, OUT_W, OUT_H);
      this.applyCanvasMultiplyAmbient();
      return;
    }

    // Primary high-FPS path: WebGL2 shared-vertex 8x8 mesh shader with optical softening,
    // directional room relighting, black-floor lift, and temporal camera grain.
    if (this.webglRenderer.isSupported()) {
      const texCanvas = scaledPose.facingBack
        ? getBackGarmentCanvas(
            opts.garmentType,
            opts.colorHex,
            opts.imageUrl,
            Boolean(opts.preserveOriginalColor)
          )
        : getCleanColorizedGarmentCanvas(
            opts.garmentType,
            opts.colorHex,
            opts.imageUrl,
            Boolean(opts.preserveOriginalColor)
          );
      const normalCanvas = getGarmentNormalSource(opts.garmentType, opts.imageUrl);
      const mesh = buildArticulatedGarmentMesh(scaledPose, texCanvas, {
        garmentType: opts.garmentType,
        sleeveType: opts.sleeveType,
        productId: opts.productId,
        imageUrl: opts.imageUrl,
        fitProfile,
        scaleAdjust: opts.scaleAdjust,
        yOffsetPx: opts.yOffsetPx * sy,
        bodyContour: activeContour,
      });

      const glCanvas = this.webglRenderer.render(
        OUT_W,
        OUT_H,
        mesh,
        texCanvas,
        normalCanvas,
        this.roomLighting,
        scaledPose.yawAngle,
        scaledPose.facingBack,
        this.frameCounter
      );
      if (glCanvas) {
        this.shirtLayerCtx.drawImage(glCanvas, 0, 0, OUT_W, OUT_H);
        return;
      }
    }

    // Canvas 2D fallback (uses identical 8x8 articulated mesh geometry)
    drawArticulatedGarment2D(this.shirtLayerCtx, scaledPose, {
      productId: opts.productId,
      garmentType: opts.garmentType,
      sleeveType: opts.sleeveType,
      colorHex: opts.colorHex,
      imageUrl: opts.imageUrl,
      preserveOriginalColor: opts.preserveOriginalColor,
      fitProfile,
      scaleAdjust: opts.scaleAdjust,
      yOffsetPx: opts.yOffsetPx * sy,
      bodyContour: activeContour,
      alpha: 1.0,
    });
    this.applyCanvasMultiplyAmbient();
  }

  private applyCanvasMultiplyAmbient(): void {
    // GPU-accelerated multiplicative ambient tint strictly on opaque garment pixels
    if (!this.ambientTint.needsMultiply) return;

    this.fgLayerCtx.save();
    this.fgLayerCtx.globalCompositeOperation = 'source-over';
    this.fgLayerCtx.clearRect(0, 0, OUT_W, OUT_H);
    this.fgLayerCtx.fillStyle = `rgb(${this.ambientTint.r}, ${this.ambientTint.g}, ${this.ambientTint.b})`;
    this.fgLayerCtx.fillRect(0, 0, OUT_W, OUT_H);
    this.fgLayerCtx.globalCompositeOperation = 'destination-in';
    this.fgLayerCtx.drawImage(this.shirtLayerCanvas, 0, 0);
    this.fgLayerCtx.restore();

    this.shirtLayerCtx.save();
    this.shirtLayerCtx.globalCompositeOperation = 'multiply';
    this.shirtLayerCtx.drawImage(this.fgLayerCanvas, 0, 0);
    this.shirtLayerCtx.restore();
  }

  private drawSeamContactShadows(
    ctx: CanvasRenderingContext2D,
    poseOut: TrackedPose,
    contour: BodyContourProfile,
    sleeveType: SleeveType,
    yOffsetOutPx: number
  ): void {
    const neckCx = (contour.neckLeftX + contour.neckRightX) / 2;
    const xStartW = Math.max(
      1,
      Math.round(((contour.neckLeftX + neckCx) * 0.5) * (WORK_W / OUT_W))
    );
    const xEndW = Math.min(
      WORK_W - 2,
      Math.round(((contour.neckRightX + neckCx) * 0.5) * (WORK_W / OUT_W))
    );

    const toOutX = OUT_W / WORK_W;
    const toOutY = OUT_H / WORK_H;

    // 1. Soft contact shadow tucked under front collar rim onto neck skin
    if (xEndW > xStartW + 4) {
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
      ctx.lineWidth = Math.max(2, poseOut.shoulderWidth * 0.012);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.filter = 'blur(1.5px)';
      ctx.beginPath();
      let started = false;
      for (let wx = xStartW; wx <= xEndW; wx += 1) {
        const yOut = this.colFrontRimWorkY[wx] * toOutY - 1;
        if (yOut > 4 && yOut < OUT_H - 4) {
          if (!started) {
            ctx.moveTo(wx * toOutX, yOut);
            started = true;
          } else {
            ctx.lineTo(wx * toOutX, yOut);
          }
        }
      }
      if (started) {
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Soft cuff contact shadow directly over visible arm skin (never stamped onto empty background)
    if (sleeveType === 'half') {
      const sleeveTargets = computeSleeveTargets(poseOut, sleeveType);
      const drawArmCuffShadow = (
        endPt: { x: number; y: number },
        originPt: { x: number; y: number }
      ) => {
        const dx = endPt.x - originPt.x;
        const dy = endPt.y - originPt.y;
        const len = Math.hypot(dx, dy) || 1;
        const cx = endPt.x + (dx / len) * 2.5;
        const cy = endPt.y + yOffsetOutPx + (dy / len) * 2.5;
        const wx = clamp(Math.round(cx * (WORK_W / OUT_W)), 0, WORK_W - 1);
        const wy = clamp(Math.round(cy * (WORK_H / OUT_H)), 0, WORK_H - 1);
        if (this.smoothPersonAlpha[wy * WORK_W + wx] < 0.55) return;

        const perpX = -dy / len;
        const perpY = dx / len;
        const halfCuff = poseOut.shoulderWidth * 0.085;
        ctx.save();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        ctx.filter = 'blur(2px)';
        ctx.beginPath();
        ctx.moveTo(cx - perpX * halfCuff, cy - perpY * halfCuff);
        ctx.lineTo(cx + perpX * halfCuff, cy + perpY * halfCuff);
        ctx.stroke();
        ctx.restore();
      };
      drawArmCuffShadow(sleeveTargets.leftSleeveEnd, sleeveTargets.leftShoulder);
      drawArmCuffShadow(sleeveTargets.rightSleeveEnd, sleeveTargets.rightShoulder);
    }
  }
}

const SEG_W = 256;
const SEG_H = 192;
const TELEM_W = 32;
const TELEM_H = 24;

export interface CameraOpticalTelemetry {
  camBlackFloor: number;
  camWhiteCeil: number;
  camAmbientTint: [number, number, number];
  refClothLuma: number;
  ambientRgb: [number, number, number];
  neckSkinRgb: [number, number, number];
}

export interface ConfidenceMaskFrame {
  data: Uint8Array;
  width: number;
  height: number;
  updated: boolean;
  telemetry: CameraOpticalTelemetry;
}

/**
 * Companion confidence-mask tracker for the Photometric WebGL Cloth Blender
 * and 3D Rigged (360°) engine. Shares the same MediaPipe ImageSegmenter instance.
 */
export class VideoConfidenceMaskTracker {
  private segInputCanvas: HTMLCanvasElement;
  private segInputCtx: CanvasRenderingContext2D;

  private telemCanvas: HTMLCanvasElement;
  private telemCtx: CanvasRenderingContext2D;

  private maskWidth = SEG_W;
  private maskHeight = SEG_H;
  private packedMask: Uint8Array | null = null;
  private hasMaskData = false;
  private frameCounter = 0;

  private lumaScratch = new Float32Array(TELEM_W * TELEM_H);

  private telemetry: CameraOpticalTelemetry = {
    camBlackFloor: 0.04,
    camWhiteCeil: 0.96,
    camAmbientTint: [1.0, 1.0, 1.0],
    refClothLuma: 0.45,
    ambientRgb: [190, 190, 190],
    neckSkinRgb: [0.76, 0.64, 0.56],
  };

  constructor() {
    this.segInputCanvas = document.createElement('canvas');
    this.segInputCanvas.width = SEG_W;
    this.segInputCanvas.height = SEG_H;
    this.segInputCtx = this.segInputCanvas.getContext('2d')!;

    this.telemCanvas = document.createElement('canvas');
    this.telemCanvas.width = TELEM_W;
    this.telemCanvas.height = TELEM_H;
    this.telemCtx = this.telemCanvas.getContext('2d', {
      willReadFrequently: true,
    })!;
  }

  getTelemetry(): CameraOpticalTelemetry {
    return this.telemetry;
  }

  reset(): void {
    this.hasMaskData = false;
    this.frameCounter = 0;
  }

  update(
    source: HTMLVideoElement | HTMLCanvasElement,
    segmenter: ImageSegmenter | null,
    nowMs: number,
    mirrored: boolean,
    motionPx = 0,
    forceRun = false
  ): ConfidenceMaskFrame | null {
    const isVideo =
      typeof HTMLVideoElement !== 'undefined' &&
      source instanceof HTMLVideoElement;
    const srcW = isVideo ? source.videoWidth : source.width;
    const srcH = isVideo ? source.videoHeight : source.height;
    if ((isVideo && source.readyState < 2) || srcW <= 0 || srcH <= 0) {
      return null;
    }

    const idx = this.frameCounter++;
    const shouldRunTelem = forceRun || idx % 6 === 0;
    const shouldRunSeg = Boolean(segmenter);

    if (shouldRunSeg || shouldRunTelem) {
      const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
        srcW,
        srcH,
        SEG_W,
        SEG_H
      );
      this.segInputCtx.save();
      this.segInputCtx.clearRect(0, 0, SEG_W, SEG_H);
      if (mirrored) {
        this.segInputCtx.translate(SEG_W, 0);
        this.segInputCtx.scale(-1, 1);
      }
      this.segInputCtx.drawImage(source, offsetX, offsetY, drawW, drawH);
      this.segInputCtx.restore();
    }

    let maskUpdated = false;
    if (shouldRunSeg && segmenter) {
      lastSegTimestamp = Math.max(lastSegTimestamp + 1, Math.round(nowMs));
      const segRes = segmenter.segmentForVideo(
        this.segInputCanvas,
        lastSegTimestamp
      );

      try {
        const masks = segRes.confidenceMasks;
        if (masks && masks.length >= 5) {
          const bgMask = masks[0];
          const hairMask = masks[1];
          const bodySkinMask = masks[2];
          const faceSkinMask = masks[3];
          const clothesMask = masks[4];
          const accMask = masks[5];

          const mw = clothesMask.width;
          const mh = clothesMask.height;
          const count = mw * mh;

          if (
            !this.packedMask ||
            this.maskWidth !== mw ||
            this.maskHeight !== mh
          ) {
            this.maskWidth = mw;
            this.maskHeight = mh;
            this.packedMask = new Uint8Array(count * 4);
            this.hasMaskData = false;
          }

          const bgArr = bgMask.getAsFloat32Array();
          const hairArr = hairMask.getAsFloat32Array();
          const bodyArr = bodySkinMask.getAsFloat32Array();
          const faceArr = faceSkinMask.getAsFloat32Array();
          const clothesArr = clothesMask.getAsFloat32Array();
          const accArr = accMask ? accMask.getAsFloat32Array() : null;

          const out = this.packedMask;
          const emaNew = !this.hasMaskData ? 1.0 : motionPx > 3.5 ? 1.0 : 0.72;
          const emaOld = 1.0 - emaNew;

          for (let i = 0; i < count; i++) {
            const p = i * 4;
            const clothesP = clamp(clothesArr[i], 0, 1);
            const bodySkinP = clamp(bodyArr[i], 0, 1);
            const headFgP = clamp(
              hairArr[i] + faceArr[i] + (accArr ? accArr[i] : 0),
              0,
              1
            );
            const personP = clamp(1.0 - bgArr[i], 0, 1);

            const rNew = clothesP * 255;
            const gNew = bodySkinP * 255;
            const bNew = headFgP * 255;
            const aNew = personP * 255;

            if (this.hasMaskData) {
              out[p] = Math.round(rNew * emaNew + out[p] * emaOld);
              out[p + 1] = Math.round(gNew * emaNew + out[p + 1] * emaOld);
              out[p + 2] = Math.round(bNew * emaNew + out[p + 2] * emaOld);
              out[p + 3] = Math.round(aNew * emaNew + out[p + 3] * emaOld);
            } else {
              out[p] = Math.round(rNew);
              out[p + 1] = Math.round(gNew);
              out[p + 2] = Math.round(bNew);
              out[p + 3] = Math.round(aNew);
            }
          }

          this.hasMaskData = true;
          maskUpdated = true;
        }
      } finally {
        segRes.close();
      }
    }

    if (shouldRunTelem) {
      this.updateOpticalTelemetry();
    }

    if (!this.packedMask || !this.hasMaskData) {
      return null;
    }

    return {
      data: this.packedMask,
      width: this.maskWidth,
      height: this.maskHeight,
      updated: maskUpdated,
      telemetry: this.telemetry,
    };
  }

  private updateOpticalTelemetry(): void {
    this.telemCtx.drawImage(this.segInputCanvas, 0, 0, TELEM_W, TELEM_H);
    const px = this.telemCtx.getImageData(0, 0, TELEM_W, TELEM_H).data;
    const total = TELEM_W * TELEM_H;

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let clothLumaSum = 0;
    let clothWeightSum = 0;
    let skinRSum = 0;
    let skinGSum = 0;
    let skinBSum = 0;
    let skinWeightSum = 0;

    const mask = this.packedMask;
    const mw = this.maskWidth;
    const mh = this.maskHeight;
    const neckCutoffY = Math.floor(TELEM_H * 0.6);

    for (let y = 0; y < TELEM_H; y++) {
      const my = Math.min(mh - 1, Math.floor((y / TELEM_H) * mh));
      for (let x = 0; x < TELEM_W; x++) {
        const i = y * TELEM_W + x;
        const p = i * 4;
        const r = px[p] / 255;
        const g = px[p + 1] / 255;
        const b = px[p + 2] / 255;
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        this.lumaScratch[i] = luma;
        sumR += r;
        sumG += g;
        sumB += b;

        if (mask && this.hasMaskData) {
          const mx = Math.min(mw - 1, Math.floor((x / TELEM_W) * mw));
          const mp = (my * mw + mx) * 4;
          const clothesP = mask[mp] / 255;
          const bodySkinP = mask[mp + 1] / 255;
          if (clothesP > 0.45) {
            clothLumaSum += luma * clothesP;
            clothWeightSum += clothesP;
          }
          if (y < neckCutoffY && bodySkinP > 0.55) {
            skinRSum += r * bodySkinP;
            skinGSum += g * bodySkinP;
            skinBSum += b * bodySkinP;
            skinWeightSum += bodySkinP;
          }
        }
      }
    }

    const sorted = this.lumaScratch.slice(0, total);
    sorted.sort();
    const rawBlack = clamp(sorted[Math.floor(total * 0.05)], 0.0, 0.22);
    const rawWhite = clamp(sorted[Math.floor(total * 0.97)], 0.78, 1.0);

    const meanR = sumR / total;
    const meanG = sumG / total;
    const meanB = sumB / total;
    const meanGray = Math.max(0.08, (meanR + meanG + meanB) / 3);
    const tintR = clamp(meanR / meanGray, 0.86, 1.16);
    const tintG = clamp(meanG / meanGray, 0.86, 1.16);
    const tintB = clamp(meanB / meanGray, 0.86, 1.16);

    const smooth = 0.2;
    const t = this.telemetry;
    t.camBlackFloor = t.camBlackFloor * (1 - smooth) + rawBlack * smooth;
    t.camWhiteCeil = t.camWhiteCeil * (1 - smooth) + rawWhite * smooth;
    t.camAmbientTint = [
      t.camAmbientTint[0] * (1 - smooth) + tintR * smooth,
      t.camAmbientTint[1] * (1 - smooth) + tintG * smooth,
      t.camAmbientTint[2] * (1 - smooth) + tintB * smooth,
    ];
    t.ambientRgb = [
      Math.round(meanR * 255),
      Math.round(meanG * 255),
      Math.round(meanB * 255),
    ];

    if (clothWeightSum > 3.0) {
      const targetCloth = clamp(clothLumaSum / clothWeightSum, 0.12, 0.85);
      t.refClothLuma = t.refClothLuma * 0.88 + targetCloth * 0.12;
    }

    if (skinWeightSum > 2.0) {
      const sr = clamp(skinRSum / skinWeightSum, 0.25, 0.96);
      const sg = clamp(skinGSum / skinWeightSum, 0.18, 0.92);
      const sb = clamp(skinBSum / skinWeightSum, 0.14, 0.88);
      t.neckSkinRgb = [
        t.neckSkinRgb[0] * 0.85 + sr * 0.15,
        t.neckSkinRgb[1] * 0.85 + sg * 0.15,
        t.neckSkinRgb[2] * 0.85 + sb * 0.15,
      ];
    }
  }
}
