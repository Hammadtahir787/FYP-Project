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

function drawJoint(
  ctx: CanvasRenderingContext2D,
  p: Point2D,
  color = '#14B8A6',
  radius = 5.5
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();
  ctx.restore();
}

export function drawPoseSkeleton(
  ctx: CanvasRenderingContext2D,
  pose: TrackedPose,
  sleeveType?: SleeveType
): void {
  drawBone(ctx, pose.leftShoulder, pose.rightShoulder);
  drawBone(ctx, pose.leftShoulder, pose.leftHip, pose.hipsEstimated);
  drawBone(ctx, pose.rightShoulder, pose.rightHip, pose.hipsEstimated);
  drawBone(ctx, pose.leftHip, pose.rightHip, pose.hipsEstimated);

  if (pose.leftKnee) {
    drawBone(ctx, pose.leftHip, pose.leftKnee, pose.leftKnee.visibility < 0.65);
    drawJoint(
      ctx,
      pose.leftKnee,
      pose.leftKnee.visibility >= 0.65 ? '#22C55E' : '#F59E0B'
    );
  }
  if (pose.rightKnee) {
    drawBone(
      ctx,
      pose.rightHip,
      pose.rightKnee,
      pose.rightKnee.visibility < 0.65
    );
    drawJoint(
      ctx,
      pose.rightKnee,
      pose.rightKnee.visibility >= 0.65 ? '#22C55E' : '#F59E0B'
    );
  }

  if (pose.leftElbow) {
    drawBone(ctx, pose.leftShoulder, pose.leftElbow);
    drawJoint(ctx, pose.leftElbow, '#38BDF8');
    if (pose.leftWrist && sleeveType !== 'half') {
      drawBone(ctx, pose.leftElbow, pose.leftWrist, false, '#60A5FA');
      drawJoint(ctx, pose.leftWrist, '#60A5FA', 4.5);
    }
  }
  if (pose.rightElbow) {
    drawBone(ctx, pose.rightShoulder, pose.rightElbow);
    drawJoint(ctx, pose.rightElbow, '#38BDF8');
    if (pose.rightWrist && sleeveType !== 'half') {
      drawBone(ctx, pose.rightElbow, pose.rightWrist, false, '#60A5FA');
      drawJoint(ctx, pose.rightWrist, '#60A5FA', 4.5);
    }
  }

  if (sleeveType === 'half') {
    const targets = computeSleeveTargets(pose, 'half');
    drawJoint(ctx, targets.leftSleeveEnd, '#FACC15', 4.5);
    drawJoint(ctx, targets.rightSleeveEnd, '#FACC15', 4.5);
  }

  drawJoint(
    ctx,
    pose.leftShoulder,
    pose.rawShouldersVisible ? '#14B8A6' : '#F59E0B'
  );
  drawJoint(
    ctx,
    pose.rightShoulder,
    pose.rawShouldersVisible ? '#14B8A6' : '#F59E0B'
  );
  drawJoint(
    ctx,
    pose.leftHip,
    pose.hipsEstimated
      ? 'rgba(45, 212, 191, 0.55)'
      : pose.rawHipsVisible
        ? '#14B8A6'
        : '#F59E0B'
  );
  drawJoint(
    ctx,
    pose.rightHip,
    pose.hipsEstimated
      ? 'rgba(45, 212, 191, 0.55)'
      : pose.rawHipsVisible
        ? '#14B8A6'
        : '#F59E0B'
  );

  ctx.save();
  ctx.strokeStyle = '#FACC15';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(pose.neckAnchor.x, pose.neckAnchor.y, 7, 0, Math.PI * 2);
  ctx.moveTo(pose.neckAnchor.x - 10, pose.neckAnchor.y);
  ctx.lineTo(pose.neckAnchor.x + 10, pose.neckAnchor.y);
  ctx.moveTo(pose.neckAnchor.x, pose.neckAnchor.y - 10);
  ctx.lineTo(pose.neckAnchor.x, pose.neckAnchor.y + 10);
  ctx.stroke();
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
