import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import type { GarmentType, SleeveType } from '../types/product';
import { computeFitProfile, type FitProfile } from './garmentFitting';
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

export interface LiveClothOptions {
  enabled: boolean;
  garmentType: GarmentType;
  sleeveType: SleeveType;
  colorHex: string;
  fitProfile?: FitProfile;
  scaleAdjust: number;
  yOffsetPx: number;
  showSkeleton: boolean;
}

export class LiveClothReplacer {
  private origFrameCanvas: HTMLCanvasElement;
  private origFrameCtx: CanvasRenderingContext2D;

  private compCanvas: HTMLCanvasElement;
  private compCtx: CanvasRenderingContext2D;

  private smallFrameCanvas: HTMLCanvasElement;
  private smallFrameCtx: CanvasRenderingContext2D;

  private fgMaskSmallCanvas: HTMLCanvasElement;
  private fgMaskSmallCtx: CanvasRenderingContext2D;
  private fgMaskSmallImg: ImageData;

  private fgMaskBlurCanvas: HTMLCanvasElement;
  private fgMaskBlurCtx: CanvasRenderingContext2D;

  private fgLayerCanvas: HTMLCanvasElement;
  private fgLayerCtx: CanvasRenderingContext2D;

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

    // 1. Capture frame-locked mirrored video frame into 640x480
    const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
      videoEl.videoWidth,
      videoEl.videoHeight,
      OUT_W,
      OUT_H
    );

    this.origFrameCtx.save();
    this.origFrameCtx.clearRect(0, 0, OUT_W, OUT_H);
    this.origFrameCtx.translate(OUT_W, 0);
    this.origFrameCtx.scale(-1, 1);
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

    // 2. Render clean background -> sleeve-aware & size-proportional warped garment
    this.compCtx.clearRect(0, 0, OUT_W, OUT_H);
    this.compCtx.drawImage(this.origFrameCanvas, 0, 0);

    this.compCtx.save();
    this.compCtx.shadowColor = 'rgba(2, 6, 23, 0.34)';
    this.compCtx.shadowBlur = 12;
    this.compCtx.shadowOffsetY = 5;
    drawArticulatedGarment2D(this.compCtx, scaledPose, {
      garmentType: opts.garmentType,
      sleeveType: opts.sleeveType,
      colorHex: opts.colorHex,
      fitProfile,
      scaleAdjust: opts.scaleAdjust,
      yOffsetPx: opts.yOffsetPx * sy,
    });
    this.compCtx.restore();

    // 3. Foreground occlusion via ImageSegmenter (hair, face, chin/neck, accessories, forearms/hands)
    if (segmenter) {
      this.smallFrameCtx.drawImage(this.origFrameCanvas, 0, 0, WORK_W, WORK_H);
      lastSegTimestamp = Math.max(lastSegTimestamp + 1, Math.round(nowMs));
      const segRes = segmenter.segmentForVideo(
        this.smallFrameCanvas,
        lastSegTimestamp
      );

      try {
        const catMask = segRes.categoryMask;
        if (catMask) {
          const maskW = catMask.width;
          const maskH = catMask.height;
          const catArr = catMask.getAsUint8Array();
          const fgOut = this.fgMaskSmallImg.data;

          // Region in 320x240 where chest/upper-torso skin (e.g. deep collar/tank) stays behind the shirt
          const wxScale = WORK_W / OUT_W;
          const wyScale = WORK_H / OUT_H;
          const neckX = scaledPose.neckAnchor.x * wxScale;
          const neckY =
            (scaledPose.neckAnchor.y + opts.yOffsetPx * sy) * wyScale;
          const swWork = scaledPose.shoulderWidth * wxScale;
          const chestBlockTop = neckY + swWork * 0.08;
          const chestBlockBot = neckY + swWork * 0.65;
          const chestBlockHalfW = swWork * 0.36;

          for (let y = 0; y < WORK_H; y++) {
            const my = Math.min(maskH - 1, Math.floor((y / WORK_H) * maskH));
            const rowOff = my * maskW;
            for (let x = 0; x < WORK_W; x++) {
              const mx = Math.min(maskW - 1, Math.floor((x / WORK_W) * maskW));
              const cls = catArr[rowOff + mx];
              const p = (y * WORK_W + x) * 4;

              const isChestSkinHole =
                cls === 2 &&
                y >= chestBlockTop &&
                y <= chestBlockBot &&
                Math.abs(x - neckX) <= chestBlockHalfW;

              // 1=Hair, 2=Body-skin (neck/hands/forearms), 3=Face-skin, 5=Accessories
              if (
                cls === 1 ||
                cls === 3 ||
                cls === 5 ||
                (cls === 2 && !isChestSkinHole)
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
      } finally {
        segRes.close();
      }
    }

    // 4. Present synchronized frame to stage canvas
    targetCtx.clearRect(0, 0, dstW, dstH);
    targetCtx.drawImage(this.compCanvas, 0, 0, dstW, dstH);

    if (opts.showSkeleton) {
      drawPoseSkeleton(targetCtx, pose, opts.sleeveType);
    }
  }
}
