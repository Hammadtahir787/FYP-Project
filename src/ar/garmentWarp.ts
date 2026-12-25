import type { GarmentType, SleeveType } from '../types/product';
import {
  computeSleeveTargets,
  type FitProfile,
} from './garmentFitting';
import { getPhotographicGarmentCanvas } from './garmentPhotoAssets';
import type { TrackedPose } from './poseTracker';

interface Vec2 {
  x: number;
  y: number;
}

interface GarmentUvTemplate {
  collarTopV: number;
  shoulderV: number;
  underarmV: number;
  hemV: number;
  torsoLeftU: number;
  torsoRightU: number;
  // Half sleeve UVs (left side; right side mirrored around u = 0.5)
  halfCuffOuterU: number;
  halfCuffOuterV: number;
  halfCuffInnerU: number;
  halfCuffInnerV: number;
  // Full sleeve UVs (left side; right side mirrored around u = 0.5)
  fullElbowOuterU: number;
  fullElbowOuterV: number;
  fullElbowInnerU: number;
  fullElbowInnerV: number;
  fullWristOuterU: number;
  fullWristOuterV: number;
  fullWristInnerU: number;
  fullWristInnerV: number;
}

const GARMENT_UV_TEMPLATES: Record<GarmentType, GarmentUvTemplate> = {
  tshirt: {
    collarTopV: 0.08,
    shoulderV: 0.18,
    underarmV: 0.39,
    hemV: 0.96,
    torsoLeftU: 0.24,
    torsoRightU: 0.76,
    halfCuffOuterU: 0.04,
    halfCuffOuterV: 0.36,
    halfCuffInnerU: 0.17,
    halfCuffInnerV: 0.45,
    fullElbowOuterU: 0.14,
    fullElbowOuterV: 0.42,
    fullElbowInnerU: 0.21,
    fullElbowInnerV: 0.46,
    fullWristOuterU: 0.04,
    fullWristOuterV: 0.45,
    fullWristInnerU: 0.17,
    fullWristInnerV: 0.49,
  },
  polo: {
    collarTopV: 0.09,
    shoulderV: 0.19,
    underarmV: 0.42,
    hemV: 0.96,
    torsoLeftU: 0.24,
    torsoRightU: 0.76,
    halfCuffOuterU: 0.07,
    halfCuffOuterV: 0.44,
    halfCuffInnerU: 0.2,
    halfCuffInnerV: 0.53,
    fullElbowOuterU: 0.15,
    fullElbowOuterV: 0.44,
    fullElbowInnerU: 0.22,
    fullElbowInnerV: 0.5,
    fullWristOuterU: 0.07,
    fullWristOuterV: 0.48,
    fullWristInnerU: 0.2,
    fullWristInnerV: 0.53,
  },
  hoodie: {
    collarTopV: 0.05,
    shoulderV: 0.22,
    underarmV: 0.46,
    hemV: 0.95,
    torsoLeftU: 0.26,
    torsoRightU: 0.74,
    halfCuffOuterU: 0.14,
    halfCuffOuterV: 0.52,
    halfCuffInnerU: 0.23,
    halfCuffInnerV: 0.56,
    fullElbowOuterU: 0.14,
    fullElbowOuterV: 0.56,
    fullElbowInnerU: 0.23,
    fullElbowInnerV: 0.58,
    fullWristOuterU: 0.04,
    fullWristOuterV: 0.93,
    fullWristInnerU: 0.14,
    fullWristInnerV: 0.95,
  },
  jacket: {
    collarTopV: 0.11,
    shoulderV: 0.23,
    underarmV: 0.46,
    hemV: 0.92,
    torsoLeftU: 0.25,
    torsoRightU: 0.75,
    halfCuffOuterU: 0.13,
    halfCuffOuterV: 0.52,
    halfCuffInnerU: 0.23,
    halfCuffInnerV: 0.56,
    fullElbowOuterU: 0.13,
    fullElbowOuterV: 0.56,
    fullElbowInnerU: 0.23,
    fullElbowInnerV: 0.58,
    fullWristOuterU: 0.03,
    fullWristOuterV: 0.93,
    fullWristInnerU: 0.13,
    fullWristInnerV: 0.95,
  },
};

function norm(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len < 1e-4) return { x: 0, y: 1 };
  return { x: x / len, y: y / len };
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  tex: HTMLCanvasElement,
  s0: Vec2,
  s1: Vec2,
  s2: Vec2,
  d0: Vec2,
  d1: Vec2,
  d2: Vec2
): void {
  const denom = (s0.x - s2.x) * (s1.y - s2.y) - (s1.x - s2.x) * (s0.y - s2.y);
  if (Math.abs(denom) < 1e-4) return;

  const a = ((d0.x - d2.x) * (s1.y - s2.y) - (d1.x - d2.x) * (s0.y - s2.y)) / denom;
  const b = ((d0.y - d2.y) * (s1.y - s2.y) - (d1.y - d2.y) * (s0.y - s2.y)) / denom;
  const c = ((s0.x - s2.x) * (d1.x - d2.x) - (s1.x - s2.x) * (d0.x - d2.x)) / denom;
  const d = ((s0.x - s2.x) * (d1.y - d2.y) - (s1.x - s2.x) * (d0.y - d2.y)) / denom;
  const e = d2.x - a * s2.x - c * s2.y;
  const f = d2.y - b * s2.x - d * s2.y;

  // Expand clip vertices by ~0.75px from centroid to avoid sub-pixel seam lines
  const cx = (d0.x + d1.x + d2.x) / 3;
  const cy = (d0.y + d1.y + d2.y) / 3;
  const expand = (p: Vec2): Vec2 => {
    const dir = norm(p.x - cx, p.y - cy);
    return { x: p.x + dir.x * 0.75, y: p.y + dir.y * 0.75 };
  };
  const p0 = expand(d0);
  const p1 = expand(d1);
  const p2 = expand(d2);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.closePath();
  ctx.clip();

  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(tex, 0, 0);
  ctx.restore();
}

function drawTexturedQuad(
  ctx: CanvasRenderingContext2D,
  tex: HTMLCanvasElement,
  sTL: Vec2,
  sTR: Vec2,
  sBL: Vec2,
  sBR: Vec2,
  dTL: Vec2,
  dTR: Vec2,
  dBL: Vec2,
  dBR: Vec2
): void {
  drawTexturedTriangle(ctx, tex, sTL, sTR, sBR, dTL, dTR, dBR);
  drawTexturedTriangle(ctx, tex, sTL, sBR, sBL, dTL, dBR, dBL);
}

export interface ArticulatedGarmentDrawOptions {
  garmentType: GarmentType;
  sleeveType: SleeveType;
  colorHex: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  fitProfile: FitProfile;
  scaleAdjust: number;
  yOffsetPx: number;
  alpha?: number;
}

export function drawArticulatedGarment2D(
  ctx: CanvasRenderingContext2D,
  pose: TrackedPose,
  options: ArticulatedGarmentDrawOptions
): void {
  const tex = getPhotographicGarmentCanvas(
    options.garmentType,
    options.colorHex,
    options.imageUrl,
    Boolean(options.preserveOriginalColor)
  );
  const tw = tex.width;
  const th = tex.height;
  const uv = GARMENT_UV_TEMPLATES[options.garmentType];
  const { fitProfile, scaleAdjust, yOffsetPx, sleeveType } = options;

  const shoulderVec = norm(
    pose.rightShoulder.x - pose.leftShoulder.x,
    pose.rightShoulder.y - pose.leftShoulder.y
  );
  const torsoDown = { x: -shoulderVec.y, y: shoulderVec.x };

  const torsoW = pose.shoulderWidth * 1.14 * fitProfile.widthScale * scaleAdjust;
  const halfTorsoW = torsoW / 2;

  const baseTorsoH = Math.max(
    pose.shoulderWidth * 1.38,
    pose.torsoHeight * 1.12
  );
  const torsoDrop = baseTorsoH * fitProfile.torsoDropScale * scaleAdjust;

  const collarSpan = uv.shoulderV - uv.collarTopV;
  const bodySpan = Math.max(0.1, uv.hemV - uv.shoulderV);
  const collarLiftPx = torsoDrop * (collarSpan / bodySpan);
  const underarmFrac = (uv.underarmV - uv.shoulderV) / bodySpan;

  const shoulderMid = {
    x: pose.shoulderCenter.x,
    y: pose.shoulderCenter.y + yOffsetPx,
  };

  // Gentle sway toward hip center at the hem
  const hipOffsetX = (pose.hipCenter.x - pose.shoulderCenter.x) * 0.45;

  const rowAt = (downPx: number, extraX = 0, widthMul = 1): [Vec2, Vec2, Vec2] => {
    const cx = shoulderMid.x + torsoDown.x * downPx + extraX;
    const cy = shoulderMid.y + torsoDown.y * downPx;
    const hw = halfTorsoW * widthMul;
    return [
      { x: cx - shoulderVec.x * hw, y: cy - shoulderVec.y * hw },
      { x: cx, y: cy },
      { x: cx + shoulderVec.x * hw, y: cy + shoulderVec.y * hw },
    ];
  };

  const [dCollarL, dCollarC, dCollarR] = rowAt(-collarLiftPx, 0, 1);
  const [dShL, dShC, dShR] = rowAt(0, 0, 1);
  const [dMidL, dMidC, dMidR] = rowAt(torsoDrop * underarmFrac, hipOffsetX * 0.35, 0.99);
  const [dHemL, dHemC, dHemR] = rowAt(torsoDrop, hipOffsetX, 1.02);

  const uvPt = (u: number, v: number): Vec2 => ({ x: u * tw, y: v * th });

  const sCollarL = uvPt(uv.torsoLeftU, uv.collarTopV);
  const sCollarC = uvPt(0.5, uv.collarTopV);
  const sCollarR = uvPt(uv.torsoRightU, uv.collarTopV);

  const sShL = uvPt(uv.torsoLeftU, uv.shoulderV);
  const sShC = uvPt(0.5, uv.shoulderV);
  const sShR = uvPt(uv.torsoRightU, uv.shoulderV);

  const sMidL = uvPt(uv.torsoLeftU, uv.underarmV);
  const sMidC = uvPt(0.5, uv.underarmV);
  const sMidR = uvPt(uv.torsoRightU, uv.underarmV);

  const sHemL = uvPt(uv.torsoLeftU, uv.hemV);
  const sHemC = uvPt(0.5, uv.hemV);
  const sHemR = uvPt(uv.torsoRightU, uv.hemV);

  const sleeveTargets = computeSleeveTargets(pose, sleeveType);

  const buildSleeveSection = (
    side: 'left' | 'right',
    segStart: Vec2,
    segEnd: Vec2,
    startWidth: number,
    endWidth: number
  ) => {
    const dir = norm(segEnd.x - segStart.x, segEnd.y - segStart.y);
    // Outward normal pointing away from torso center
    let perp = { x: -dir.y, y: dir.x };
    const outwardSign = side === 'left' ? -1 : 1;
    if (perp.x * shoulderVec.x * outwardSign + perp.y * shoulderVec.y * outwardSign < 0) {
      perp = { x: -perp.x, y: -perp.y };
    }
    return {
      startOuter: { x: segStart.x + perp.x * startWidth * 0.3, y: segStart.y + perp.y * startWidth * 0.3 },
      startInner: { x: segStart.x - perp.x * startWidth * 0.7, y: segStart.y - perp.y * startWidth * 0.7 },
      endOuter: { x: segEnd.x + perp.x * endWidth * 0.5, y: segEnd.y + perp.y * endWidth * 0.5 },
      endInner: { x: segEnd.x - perp.x * endWidth * 0.5, y: segEnd.y - perp.y * endWidth * 0.5 },
    };
  };

  ctx.save();
  if (typeof options.alpha === 'number') {
    ctx.globalAlpha = options.alpha;
  }

  // 1. Draw sleeves behind/attached seamlessly to torso shoulder seams
  if (sleeveType === 'half') {
    // Half-sleeve: strictly shoulder -> 72% shoulder-to-elbow (NO wrist landmarks)
    const cuffWidth = pose.shoulderWidth * 0.32 * fitProfile.widthScale * scaleAdjust;

    const leftGeom = buildSleeveSection(
      'left',
      dShL,
      { x: sleeveTargets.leftSleeveEnd.x, y: sleeveTargets.leftSleeveEnd.y + yOffsetPx },
      cuffWidth,
      cuffWidth * 0.92
    );
    drawTexturedQuad(
      ctx,
      tex,
      uvPt(uv.halfCuffOuterU, uv.halfCuffOuterV),
      sShL,
      uvPt(uv.halfCuffInnerU, uv.halfCuffInnerV),
      sMidL,
      leftGeom.endOuter,
      dShL,
      leftGeom.endInner,
      dMidL
    );

    const rightGeom = buildSleeveSection(
      'right',
      dShR,
      { x: sleeveTargets.rightSleeveEnd.x, y: sleeveTargets.rightSleeveEnd.y + yOffsetPx },
      cuffWidth,
      cuffWidth * 0.92
    );
    drawTexturedQuad(
      ctx,
      tex,
      sShR,
      uvPt(1 - uv.halfCuffOuterU, uv.halfCuffOuterV),
      sMidR,
      uvPt(1 - uv.halfCuffInnerU, uv.halfCuffInnerV),
      dShR,
      rightGeom.endOuter,
      dMidR,
      rightGeom.endInner
    );
  } else {
    // Full-sleeve: two-segment articulated warping (shoulder -> elbow, elbow -> wrist)
    const elbowWidth = pose.shoulderWidth * 0.29 * fitProfile.widthScale * scaleAdjust;
    const wristWidth = pose.shoulderWidth * 0.21 * fitProfile.widthScale * scaleAdjust;

    const drawFullSide = (
      side: 'left' | 'right',
      shTarget: Vec2,
      underarmTarget: Vec2,
      sSh: Vec2,
      sUnderarm: Vec2,
      elbowPt: Vec2,
      wristPt: Vec2
    ) => {
      const elb = { x: elbowPt.x, y: elbowPt.y + yOffsetPx };
      const wri = { x: wristPt.x, y: wristPt.y + yOffsetPx };

      const dirUpper = norm(elb.x - shTarget.x, elb.y - shTarget.y);
      const dirFore = norm(wri.x - elb.x, wri.y - elb.y);
      const avgDir = norm(dirUpper.x + dirFore.x, dirUpper.y + dirFore.y);

      let perpElbow = { x: -avgDir.y, y: avgDir.x };
      const outwardSign = side === 'left' ? -1 : 1;
      if (
        perpElbow.x * shoulderVec.x * outwardSign +
          perpElbow.y * shoulderVec.y * outwardSign <
        0
      ) {
        perpElbow = { x: -perpElbow.x, y: -perpElbow.y };
      }

      const dElbowOuter = {
        x: elb.x + perpElbow.x * elbowWidth * 0.5,
        y: elb.y + perpElbow.y * elbowWidth * 0.5,
      };
      const dElbowInner = {
        x: elb.x - perpElbow.x * elbowWidth * 0.5,
        y: elb.y - perpElbow.y * elbowWidth * 0.5,
      };

      let perpWrist = { x: -dirFore.y, y: dirFore.x };
      if (
        perpWrist.x * shoulderVec.x * outwardSign +
          perpWrist.y * shoulderVec.y * outwardSign <
        0
      ) {
        perpWrist = { x: -perpWrist.x, y: -perpWrist.y };
      }

      const dWristOuter = {
        x: wri.x + perpWrist.x * wristWidth * 0.5,
        y: wri.y + perpWrist.y * wristWidth * 0.5,
      };
      const dWristInner = {
        x: wri.x - perpWrist.x * wristWidth * 0.5,
        y: wri.y - perpWrist.y * wristWidth * 0.5,
      };

      const sElbowOuter = uvPt(
        side === 'left' ? uv.fullElbowOuterU : 1 - uv.fullElbowOuterU,
        uv.fullElbowOuterV
      );
      const sElbowInner = uvPt(
        side === 'left' ? uv.fullElbowInnerU : 1 - uv.fullElbowInnerU,
        uv.fullElbowInnerV
      );
      const sWristOuter = uvPt(
        side === 'left' ? uv.fullWristOuterU : 1 - uv.fullWristOuterU,
        uv.fullWristOuterV
      );
      const sWristInner = uvPt(
        side === 'left' ? uv.fullWristInnerU : 1 - uv.fullWristInnerU,
        uv.fullWristInnerV
      );

      if (side === 'left') {
        // Segment 1: shoulder -> elbow
        drawTexturedQuad(
          ctx,
          tex,
          sElbowOuter,
          sSh,
          sElbowInner,
          sUnderarm,
          dElbowOuter,
          shTarget,
          dElbowInner,
          underarmTarget
        );
        // Segment 2: elbow -> wrist (shares exact elbow vertices)
        drawTexturedQuad(
          ctx,
          tex,
          sWristOuter,
          sElbowOuter,
          sWristInner,
          sElbowInner,
          dWristOuter,
          dElbowOuter,
          dWristInner,
          dElbowInner
        );
      } else {
        // Segment 1: shoulder -> elbow
        drawTexturedQuad(
          ctx,
          tex,
          sSh,
          sElbowOuter,
          sUnderarm,
          sElbowInner,
          shTarget,
          dElbowOuter,
          underarmTarget,
          dElbowInner
        );
        // Segment 2: elbow -> wrist (shares exact elbow vertices)
        drawTexturedQuad(
          ctx,
          tex,
          sElbowOuter,
          sWristOuter,
          sElbowInner,
          sWristInner,
          dElbowOuter,
          dWristOuter,
          dElbowInner,
          dWristInner
        );
      }
    };

    drawFullSide(
      'left',
      dShL,
      dMidL,
      sShL,
      sMidL,
      sleeveTargets.leftElbow,
      sleeveTargets.leftSleeveEnd
    );
    drawFullSide(
      'right',
      dShR,
      dMidR,
      sShR,
      sMidR,
      sleeveTargets.rightElbow,
      sleeveTargets.rightSleeveEnd
    );
  }

  // 2. Draw articulated torso mesh (left & right halves so centerline stays aligned with collarbone)
  drawTexturedQuad(ctx, tex, sCollarL, sCollarC, sShL, sShC, dCollarL, dCollarC, dShL, dShC);
  drawTexturedQuad(ctx, tex, sCollarC, sCollarR, sShC, sShR, dCollarC, dCollarR, dShC, dShR);

  drawTexturedQuad(ctx, tex, sShL, sShC, sMidL, sMidC, dShL, dShC, dMidL, dMidC);
  drawTexturedQuad(ctx, tex, sShC, sShR, sMidC, sMidR, dShC, dShR, dMidC, dMidR);

  drawTexturedQuad(ctx, tex, sMidL, sMidC, sHemL, sHemC, dMidL, dMidC, dHemL, dHemC);
  drawTexturedQuad(ctx, tex, sMidC, sMidR, sHemC, sHemR, dMidC, dMidR, dHemC, dHemR);

  ctx.restore();
}
