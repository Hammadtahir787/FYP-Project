import {
  FilesetResolver,
  ImageSegmenter,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';

export interface FallbackNormPose {
  uAnchor: number;
  vAnchor: number;
  shoulderWidthNorm: number;
  rollAngle: number;
  yawAngle: number;
}

export interface BakedAiGarmentLayer {
  canvas: HTMLCanvasElement;
  uAnchor: number;
  vAnchor: number;
  refShoulderWidthNorm: number;
  refRollAngle: number;
  refYawAngle: number;
  aspectRatio: number;
}

const SEGMENTER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';
const POSE_FALLBACK_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

let segmenterPromise: Promise<ImageSegmenter> | null = null;
let imagePosePromise: Promise<PoseLandmarker> | null = null;

async function getClothSegmenter(): Promise<ImageSegmenter> {
  if (segmenterPromise) return segmenterPromise;

  segmenterPromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    try {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: SEGMENTER_MODEL_URL,
          delegate: 'GPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    } catch {
      return await ImageSegmenter.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: SEGMENTER_MODEL_URL,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    }
  })();

  segmenterPromise.catch(() => {
    segmenterPromise = null;
  });
  return segmenterPromise;
}

async function getImagePoseLandmarker(): Promise<PoseLandmarker> {
  if (imagePosePromise) return imagePosePromise;

  imagePosePromise = (async () => {
    const vision = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    for (const url of [POSE_MODEL_URL, POSE_FALLBACK_URL]) {
      for (const delegate of ['GPU', 'CPU'] as const) {
        try {
          return await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: url,
              delegate,
            },
            runningMode: 'IMAGE',
            numPoses: 1,
            minPoseDetectionConfidence: 0.45,
            minPosePresenceConfidence: 0.45,
          });
        } catch {
          // Try next delegate or fallback model
        }
      }
    }
    throw new Error('Unable to initialize MediaPipe PoseLandmarker.');
  })();

  imagePosePromise.catch(() => {
    imagePosePromise = null;
  });
  return imagePosePromise;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load AI output image.'));
    img.src = src;
  });
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export async function extractAiGarmentLayer(
  aiImageUrl: string,
  fallbackPose?: FallbackNormPose
): Promise<BakedAiGarmentLayer> {
  const [img, segmenter, poseLandmarker] = await Promise.all([
    loadHtmlImage(aiImageUrl),
    getClothSegmenter(),
    getImagePoseLandmarker(),
  ]);

  const w = 768;
  const h = Math.max(
    1,
    Math.round(w * (img.naturalHeight / Math.max(1, img.naturalWidth)))
  );

  const origCanvas = document.createElement('canvas');
  origCanvas.width = w;
  origCanvas.height = h;
  const origCtx = origCanvas.getContext('2d');
  if (!origCtx) throw new Error('2D canvas context unavailable.');
  origCtx.drawImage(img, 0, 0, w, h);

  const aiCanvas = document.createElement('canvas');
  aiCanvas.width = w;
  aiCanvas.height = h;
  const aiCtx = aiCanvas.getContext('2d');
  if (!aiCtx) throw new Error('2D canvas context unavailable.');
  aiCtx.drawImage(origCanvas, 0, 0, w, h);

  // Segment synthesized clothing (class 4) subtracting hair, face/body skin, and accessories
  const segResult = segmenter.segment(origCanvas);
  try {
    const masks = segResult.confidenceMasks ?? [];
    const clothesMask = masks[4];
    if (!clothesMask) {
      throw new Error('Clothes confidence mask unavailable.');
    }

    const maskW = clothesMask.width;
    const maskH = clothesMask.height;
    const clothesArr = clothesMask.getAsFloat32Array();
    const hairArr = masks[1]?.getAsFloat32Array();
    const bodySkinArr = masks[2]?.getAsFloat32Array();
    const faceSkinArr = masks[3]?.getAsFloat32Array();
    const accArr = masks[5]?.getAsFloat32Array();

    const smallMaskCanvas = document.createElement('canvas');
    smallMaskCanvas.width = maskW;
    smallMaskCanvas.height = maskH;
    const smallCtx = smallMaskCanvas.getContext('2d');
    if (!smallCtx) throw new Error('Mask 2D context unavailable.');

    const imgData = smallCtx.createImageData(maskW, maskH);
    const out = imgData.data;

    for (let i = 0; i < clothesArr.length; i++) {
      const clothesP = clothesArr[i];
      const skinPenalty =
        (bodySkinArr ? bodySkinArr[i] : 0) * 0.85 +
        (faceSkinArr ? faceSkinArr[i] : 0) * 0.95;
      const headAccPenalty =
        (hairArr ? hairArr[i] : 0) * 0.9 + (accArr ? accArr[i] : 0) * 0.8;
      const alpha = clamp(
        (clothesP - Math.max(skinPenalty, headAccPenalty) - 0.14) / 0.48,
        0,
        1
      );
      const px = i * 4;
      out[px] = 255;
      out[px + 1] = 255;
      out[px + 2] = 255;
      out[px + 3] = Math.round(alpha * 255);
    }

    smallCtx.putImageData(imgData, 0, 0);

    const fullMaskCanvas = document.createElement('canvas');
    fullMaskCanvas.width = w;
    fullMaskCanvas.height = h;
    const fullMaskCtx = fullMaskCanvas.getContext('2d');
    if (!fullMaskCtx) throw new Error('Full mask context unavailable.');

    fullMaskCtx.filter = 'blur(1.8px)';
    fullMaskCtx.drawImage(smallMaskCanvas, 0, 0, w, h);
    fullMaskCtx.filter = 'none';

    aiCtx.save();
    aiCtx.globalCompositeOperation = 'destination-in';
    aiCtx.drawImage(fullMaskCanvas, 0, 0, w, h);
    aiCtx.restore();
  } finally {
    segResult.close();
  }

  let uAnchor = fallbackPose?.uAnchor ?? 0.5;
  let vAnchor = fallbackPose?.vAnchor ?? 0.58;
  let refShoulderWidthNorm = fallbackPose?.shoulderWidthNorm ?? 0.36;
  let refRollAngle = fallbackPose?.rollAngle ?? 0;
  let refYawAngle = fallbackPose?.yawAngle ?? 0;

  const poseRes = poseLandmarker.detect(origCanvas);
  const lms = poseRes.landmarks?.[0];

  if (
    lms &&
    lms.length > 12 &&
    (lms[11].visibility ?? 0) >= 0.35 &&
    (lms[12].visibility ?? 0) >= 0.35
  ) {
    const p11 = { x: lms[11].x * w, y: lms[11].y * h };
    const p12 = { x: lms[12].x * w, y: lms[12].y * h };

    const leftIs11 = p11.x <= p12.x;
    const leftShoulder = leftIs11 ? p11 : p12;
    const rightShoulder = leftIs11 ? p12 : p11;

    const dx = Math.max(1, rightShoulder.x - leftShoulder.x);
    const dy = rightShoulder.y - leftShoulder.y;
    const shoulderWidth = Math.max(24, Math.hypot(dx, dy));
    const rollAngle = clamp(Math.atan2(dy, dx), -0.6, 0.6);

    const shoulderCenter = {
      x: (leftShoulder.x + rightShoulder.x) / 2,
      y: (leftShoulder.y + rightShoulder.y) / 2,
    };

    let chinY: number | null = null;
    if (
      lms[0] &&
      lms[9] &&
      lms[10] &&
      (lms[0].visibility ?? 0) >= 0.35 &&
      (lms[9].visibility ?? 0) >= 0.35 &&
      (lms[10].visibility ?? 0) >= 0.35
    ) {
      const noseY = lms[0].y * h;
      const mouthCenterY = ((lms[9].y + lms[10].y) / 2) * h;
      chinY = mouthCenterY + 0.48 * Math.max(0, mouthCenterY - noseY);
    }

    const lift = 0.085 * shoulderWidth;
    const anchorX = shoulderCenter.x + Math.sin(rollAngle) * lift;
    let anchorY = shoulderCenter.y - Math.cos(rollAngle) * lift;
    if (chinY !== null) {
      anchorY = Math.max(anchorY, chinY + 0.04 * shoulderWidth);
    }

    uAnchor = clamp(anchorX / w, 0.15, 0.85);
    vAnchor = clamp(anchorY / h, 0.15, 0.85);
    refShoulderWidthNorm = clamp(shoulderWidth / w, 0.15, 0.85);
    refRollAngle = rollAngle;
    refYawAngle = clamp(((lms[11].z ?? 0) - (lms[12].z ?? 0)) * 1.4, -0.45, 0.45);
  }

  return {
    canvas: aiCanvas,
    uAnchor,
    vAnchor,
    refShoulderWidthNorm,
    refRollAngle,
    refYawAngle,
    aspectRatio: w / h,
  };
}
