import type { GarmentType, SleeveType } from '../types/product';
import type { BakedAiGarmentLayer } from './aiGarmentExtractor';
import {
  computeFitProfile,
  computeSleeveTargets,
  type FitProfile,
} from './garmentFitting';
import { drawArticulatedGarment2D } from './garmentWarp';
import { getObjectCoverRect, type Point2D, type TrackedPose } from './poseTracker';

export interface Overlay2DOptions {
  drawGarment: boolean;
  drawSkeleton: boolean;
  drawChinOcclusion: boolean;
  videoEl: HTMLVideoElement | null;
  mirrored?: boolean;
  garmentType: GarmentType;
  sleeveType: SleeveType;
  colorHex: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  fitProfile?: FitProfile;
  scaleAdjust: number;
  yOffsetPx: number;
  bakedAiLayer?: BakedAiGarmentLayer | null;
}

function draw2DGarment(
  ctx: CanvasRenderingContext2D,
  stageW: number,
  pose: TrackedPose,
  options: Overlay2DOptions
) {
  const {
    garmentType,
    sleeveType,
    colorHex,
    imageUrl,
    preserveOriginalColor,
    scaleAdjust,
    yOffsetPx,
    bakedAiLayer,
  } = options;
  const fitProfile = options.fitProfile ?? computeFitProfile('M', null);

  if (bakedAiLayer) {
    const refSwPx = Math.max(20, bakedAiLayer.refShoulderWidthNorm * stageW);
    const ratio =
      (pose.shoulderWidth / refSwPx) *
      (fitProfile.widthScale / 1.08) *
      1.05 *
      scaleAdjust;
    const drawW = stageW * ratio;
    const drawH =
      (drawW / Math.max(0.2, bakedAiLayer.aspectRatio)) *
      fitProfile.torsoDropScale;

    ctx.save();
    ctx.translate(pose.neckAnchor.x, pose.neckAnchor.y + yOffsetPx);
    ctx.rotate(pose.rollAngle - bakedAiLayer.refRollAngle);
    ctx.drawImage(
      bakedAiLayer.canvas,
      -bakedAiLayer.uAnchor * drawW,
      -bakedAiLayer.vAnchor * drawH,
      drawW,
      drawH
    );
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.globalAlpha = 1.0;
  ctx.shadowColor = 'rgba(2, 6, 23, 0.32)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  drawArticulatedGarment2D(ctx, pose, {
    garmentType,
    sleeveType,
    colorHex,
    imageUrl,
    preserveOriginalColor,
    fitProfile,
    scaleAdjust,
    yOffsetPx,
    alpha: 1.0,
  });
  ctx.restore();
}

function drawChinOcclusion(
  ctx: CanvasRenderingContext2D,
  videoEl: HTMLVideoElement,
  stageW: number,
  stageH: number,
  pose: TrackedPose,
  mirrored = true
) {
  if (!pose.chinPoint || videoEl.videoWidth <= 0 || videoEl.readyState < 2) {
    return;
  }

  const jawRadiusX = pose.shoulderWidth * 0.21;
  const jawRadiusY = pose.shoulderWidth * 0.16;
  const jawCenterX = pose.chinPoint.x;
  const jawCenterY = pose.chinPoint.y - jawRadiusY * 0.52;

  const { drawW, drawH, offsetX, offsetY } = getObjectCoverRect(
    videoEl.videoWidth,
    videoEl.videoHeight,
    stageW,
    stageH
  );

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(
    jawCenterX,
    jawCenterY,
    jawRadiusX,
    jawRadiusY,
    pose.rollAngle,
    0,
    Math.PI * 2
  );
  ctx.clip();

  ctx.filter = 'blur(1px)';
  if (mirrored) {
    ctx.translate(stageW, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(videoEl, offsetX, offsetY, drawW, drawH);
  ctx.restore();
}

function drawBone(
  ctx: CanvasRenderingContext2D,
  a: Point2D,
  b: Point2D,
  dashed = false,
  color = '#2DD4BF'
) {
  ctx.save();
  ctx.beginPath();
  if (dashed) {
    ctx.setLineDash([5, 4]);
  }
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.restore();
}

export function drawPoseSkeleton(
  ctx: CanvasRenderingContext2D,
  pose: TrackedPose,
  sleeveType?: SleeveType
): void {
  const targets = computeSleeveTargets(pose, sleeveType ?? 'half');
  const collarCenter = {
    x: pose.shoulderCenter.x,
    y: pose.shoulderCenter.y + pose.shoulderWidth * 0.08,
    visibility: 1,
  };
  const collarLeft = {
    x: pose.shoulderCenter.x + (pose.leftShoulder.x - pose.shoulderCenter.x) * 0.42,
    y: pose.shoulderCenter.y + (pose.leftShoulder.y - pose.shoulderCenter.y) * 0.42 - pose.shoulderWidth * 0.04,
    visibility: 1,
  };
  const collarRight = {
    x: pose.shoulderCenter.x + (pose.rightShoulder.x - pose.shoulderCenter.x) * 0.42,
    y: pose.shoulderCenter.y + (pose.rightShoulder.y - pose.shoulderCenter.y) * 0.42 - pose.shoulderWidth * 0.04,
    visibility: 1,
  };

  // Subtle torso reference lines when hips are visible
  if (!pose.hipsEstimated) {
    drawBone(ctx, pose.leftShoulder, pose.leftHip, true, 'rgba(56, 189, 248, 0.28)');
    drawBone(ctx, pose.rightShoulder, pose.rightHip, true, 'rgba(56, 189, 248, 0.28)');
    drawBone(ctx, pose.leftHip, pose.rightHip, true, 'rgba(56, 189, 248, 0.28)');
  }

  // Sleek glowing cyan shoulder-collar-arm tracking curve (matches reference AR HUD)
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
  ctx.lineWidth = 2.4;
  ctx.shadowColor = 'rgba(14, 165, 233, 0.75)';
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.moveTo(targets.leftSleeveEnd.x, targets.leftSleeveEnd.y);
  ctx.lineTo(pose.leftShoulder.x, pose.leftShoulder.y);
  ctx.lineTo(collarLeft.x, collarLeft.y);
  ctx.lineTo(collarCenter.x, collarCenter.y);
  ctx.lineTo(collarRight.x, collarRight.y);
  ctx.lineTo(pose.rightShoulder.x, pose.rightShoulder.y);
  ctx.lineTo(targets.rightSleeveEnd.x, targets.rightSleeveEnd.y);
  ctx.stroke();
  ctx.restore();

  // Glowing cyan anchor dots
  const nodes: Point2D[] = [
    targets.leftSleeveEnd,
    pose.leftShoulder,
    collarLeft,
    collarCenter,
    collarRight,
    pose.rightShoulder,
    targets.rightSleeveEnd,
  ];
  for (const pt of nodes) {
    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.9)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#E0F2FE';
    ctx.stroke();
    ctx.restore();
  }

  // Floating frosted confidence pill near upper-right shoulder
  const confPct = Math.min(99.9, Math.max(50.0, pose.confidence * 100)).toFixed(1);
  const badgeW = 152;
  const badgeH = 38;
  const bx = Math.min(
    Math.max(12, pose.rightShoulder.x - badgeW * 0.25),
    ctx.canvas.clientWidth ? ctx.canvas.clientWidth - badgeW - 12 : 480
  );
  const by = Math.max(56, pose.rightShoulder.y - 68);

  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.80)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(bx, by, badgeW, badgeH, 10);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#22D3EE';
  ctx.beginPath();
  ctx.arc(bx + 13, by + 13, 3.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 11px system-ui, -apple-system, sans-serif';
  ctx.fillText('AR Tracking: Active', bx + 22, by + 16.5);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 10px system-ui, -apple-system, sans-serif';
  ctx.fillText(`(${confPct}% Confidence)`, bx + 22, by + 30);
  ctx.restore();
}

export function render2DOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  pose: TrackedPose | null,
  options: Overlay2DOptions
): void {
  ctx.clearRect(0, 0, width, height);
  if (!pose || !pose.detected) {
    return;
  }

  if (options.drawGarment) {
    draw2DGarment(ctx, width, pose, options);
  }
  if (options.drawChinOcclusion && options.videoEl) {
    drawChinOcclusion(
      ctx,
      options.videoEl,
      width,
      height,
      pose,
      options.mirrored !== false
    );
  }
  if (options.drawSkeleton) {
    drawPoseSkeleton(ctx, pose, options.sleeveType);
  }
}
