import type { GarmentType, SleeveType } from '../types/product';
import type { BodyContourProfile } from './bodyContour';
import {
  resolveGarmentCalibration,
  type GarmentCalibration,
} from './garmentCalibration';
import { computeSleeveTargets, type FitProfile } from './garmentFitting';
import type { TrackedPose } from './poseTracker';

export interface Vec2 {
  x: number;
  y: number;
}

export interface MeshTriangle {
  // Destination pixel coords (0..stageW, 0..stageH)
  d0: Vec2;
  d1: Vec2;
  d2: Vec2;
  // Normalized texture UV [0..1]
  u0: Vec2;
  u1: Vec2;
  u2: Vec2;
  // Body-space cylindrical U [-1..1 across chest] & V [0..1] for 3D shading/relighting
  b0: Vec2;
  b1: Vec2;
  b2: Vec2;
}

export interface BuiltGarmentMesh {
  calibration: GarmentCalibration;
  triangles: MeshTriangle[];
  // Packed Float32Array (8 floats per vertex: x, y, u, v, bodyU, bodyV, edgeWeight, zoneId)
  // 3 vertices per triangle -> triangleCount * 24 floats
  packedVertices: Float32Array;
  vertexCount: number;
}

interface GarmentTopProfile {
  colTopV: number[]; // Length TORSO_COLS + 1
  frontCollarRimV: number;
  collarTopV: number;
}

const TORSO_COLS = 8;
const TORSO_ROWS = 8;
const SLEEVE_ARC_SEG = 4;
const SLEEVE_LEN_SEG = 5;

const topProfileCache = new WeakMap<HTMLCanvasElement, GarmentTopProfile>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function norm(x: number, y: number): Vec2 {
  const len = Math.hypot(x, y);
  if (len < 1e-4) return { x: 0, y: 1 };
  return { x: x / len, y: y / len };
}

function sampleColsProfile(
  tex: HTMLCanvasElement,
  cal: GarmentCalibration
): GarmentTopProfile {
  const cached = topProfileCache.get(tex);
  if (cached && cached.colTopV.length === TORSO_COLS + 1) return cached;

  const w = tex.width;
  const h = tex.height;
  const shV = cal.shoulderAnchorLeft.v;
  const baseCollarTop = clamp(shV - 0.1, 0.04, shV - 0.04);

  const colTopV: number[] = [];
  for (let c = 0; c <= TORSO_COLS; c++) {
    const t = c / TORSO_COLS;
    const edgeFactor = Math.abs(t - 0.5) * 2;
    colTopV.push(lerp(baseCollarTop, shV, Math.pow(edgeFactor, 1.35)));
  }

  let frontCollarRimV = shV + 0.03;
  let collarTopV = baseCollarTop;

  const ctx = tex.getContext('2d', { willReadFrequently: true });
  if (ctx && w > 16 && h > 16) {
    const maxY = Math.min(h - 1, Math.round(h * 0.45));
    const imgData = ctx.getImageData(0, 0, w, maxY).data;
    const sampleAlpha = (xPx: number, yPx: number) =>
      imgData[(yPx * w + xPx) * 4 + 3];

    for (let c = 0; c <= TORSO_COLS; c++) {
      const u = lerp(cal.torsoLeftU, cal.torsoRightU, c / TORSO_COLS);
      const xPx = clamp(Math.round(u * w), 0, w - 1);
      for (let y = 0; y < maxY; y++) {
        if (sampleAlpha(xPx, y) > 24) {
          colTopV[c] = y / h;
          break;
        }
      }
    }

    collarTopV = colTopV[TORSO_COLS / 2];
    const cxPx = Math.round(w * 0.5);
    const startY = Math.round(collarTopV * h);
    let sawGap = false;
    for (let y = startY; y < maxY; y++) {
      const solid = sampleAlpha(cxPx, y) > 36;
      if (!solid) {
        sawGap = true;
      } else if (sawGap) {
        frontCollarRimV = y / h;
        break;
      }
    }
    if (!sawGap) {
      frontCollarRimV = Math.max(collarTopV + 0.05, shV);
    }
  }

  const profile: GarmentTopProfile = { colTopV, frontCollarRimV, collarTopV };
  topProfileCache.set(tex, profile);
  return profile;
}

export interface BuildMeshOptions {
  garmentType: GarmentType;
  sleeveType: SleeveType;
  productId?: string;
  imageUrl?: string;
  fitProfile: FitProfile;
  scaleAdjust: number;
  yOffsetPx: number;
  bodyContour?: BodyContourProfile | null;
}

export function buildArticulatedGarmentMesh(
  pose: TrackedPose,
  tex: HTMLCanvasElement,
  options: BuildMeshOptions
): BuiltGarmentMesh {
  const { fitProfile, scaleAdjust, yOffsetPx, sleeveType } = options;
  const cal = resolveGarmentCalibration(
    options.garmentType,
    sleeveType,
    options.productId,
    options.imageUrl,
    tex
  );
  const topProfile = sampleColsProfile(tex, cal);
  const contour = options.bodyContour ?? null;

  const shoulderSpan = Math.hypot(
    pose.rightShoulder.x - pose.leftShoulder.x,
    pose.rightShoulder.y - pose.leftShoulder.y
  );
  const yawCos = Math.max(0.42, Math.abs(Math.cos(pose.yawAngle)));
  const effWidth = Math.max(shoulderSpan, pose.shoulderSpan3DPx * yawCos);
  const shoulderVec = norm(
    pose.rightShoulder.x - pose.leftShoulder.x,
    pose.rightShoulder.y - pose.leftShoulder.y
  );
  const torsoDown = { x: -shoulderVec.y, y: shoulderVec.x };

  const torsoW = effWidth * cal.chestWidthMultiplier * fitProfile.widthScale * scaleAdjust;
  const halfTorsoW = torsoW * 0.5;

  const hipWidthMeasured = Math.hypot(
    pose.rightHip.x - pose.leftHip.x,
    pose.rightHip.y - pose.leftHip.y
  );
  const halfHemW =
    Math.max(
      halfTorsoW * 0.94,
      Math.min(halfTorsoW * 1.05, (hipWidthMeasured * 1.08) * 0.5)
    ) * scaleAdjust;

  const baseTorsoH = Math.max(effWidth * 1.32, pose.torsoHeight * 1.06);
  const torsoDrop = baseTorsoH * fitProfile.torsoDropScale * scaleAdjust;

  const shV = (cal.shoulderAnchorLeft.v + cal.shoulderAnchorRight.v) * 0.5;
  const collarSpan = Math.max(0.03, shV - topProfile.collarTopV);
  const bodySpan = Math.max(0.1, cal.hemV - shV);
  const underarmFrac = (cal.underarmV - shV) / bodySpan;

  // Anatomical collarbone anchor offset calibrated per collarType (10–14% of shoulder width)
  const collarLiftPx = Math.max(
    torsoDrop * (collarSpan / bodySpan),
    effWidth * cal.collarOffsetY * scaleAdjust
  );

  const shoulderMid = {
    x: pose.shoulderCenter.x,
    y: pose.shoulderCenter.y + yOffsetPx,
  };
  const hipOffsetX = (pose.hipCenter.x - pose.shoulderCenter.x) * 0.72;

  const minCollarCenterY =
    !pose.facingBack && pose.chinPoint
      ? pose.chinPoint.y + effWidth * 0.08
      : shoulderMid.y - collarLiftPx;

  const yawSin = Math.sin(pose.yawAngle);
  const yawShiftPx = yawSin * halfTorsoW * 0.085;
  const yawScaleL = clamp(1 - yawSin * 0.14, 0.78, 1.2);
  const yawScaleR = clamp(1 + yawSin * 0.14, 0.78, 1.2);

  // Compute front collar rim target
  const frontRimSpan = Math.max(
    0.03,
    topProfile.frontCollarRimV - topProfile.collarTopV
  );
  const collarHolePx = torsoDrop * (frontRimSpan / bodySpan);
  const collarTargetRimY = contour
    ? contour.collarBaseY
    : Math.max(
        minCollarCenterY + collarHolePx,
        shoulderMid.y - effWidth * cal.collarOffsetY
      );
  const targetCenterCollarTopY = contour
    ? Math.max(contour.neckBaseTopY - 4, collarTargetRimY - collarHolePx)
    : Math.max(minCollarCenterY, collarTargetRimY - collarHolePx);
  const collarCenterDip = Math.max(
    0,
    targetCenterCollarTopY - (shoulderMid.y - collarLiftPx)
  );

  // Generate 9 destination & 9 UV points per row across 8 horizontal torso cells
  const makeRow = (
    downPx: number,
    swayX: number,
    rowHalfW: number,
    collarDipPx: number,
    contourLR?: [number, number],
    cylCurvePx = 0
  ): Vec2[] => {
    const cx = shoulderMid.x + torsoDown.x * downPx + swayX + yawShiftPx;
    const cy = shoulderMid.y + torsoDown.y * downPx;
    let halfL = rowHalfW * yawScaleL;
    let halfR = rowHalfW * yawScaleR;

    if (contourLR) {
      const tHL = Math.max(12, cx - contourLR[0]) * fitProfile.widthScale * scaleAdjust;
      const tHR = Math.max(12, contourLR[1] - cx) * fitProfile.widthScale * scaleAdjust;
      halfL = halfL * 0.15 + tHL * 0.85;
      halfR = halfR * 0.15 + tHR * 0.85;
    }

    const row: Vec2[] = [];
    for (let c = 0; c <= TORSO_COLS; c++) {
      const frac = c / TORSO_COLS; // 0 (left) .. 1 (right)
      const signed = frac * 2 - 1; // -1 .. +1
      const offsetW = signed < 0 ? signed * halfL : signed * halfR;
      const cylBulgeY = Math.cos(signed * Math.PI * 0.5) * cylCurvePx;
      const centerBell = Math.exp(-signed * signed * 4.5);
      row.push({
        x: cx + shoulderVec.x * offsetW,
        y: cy + shoulderVec.y * offsetW + collarDipPx * centerBell - cylBulgeY,
      });
    }
    return row;
  };

  // Row 0: Collar/shoulder top seam
  const dRow0 = makeRow(
    -collarLiftPx,
    0,
    halfTorsoW * 0.94,
    collarCenterDip,
    contour ? [contour.shoulderLeftX, contour.shoulderRightX] : undefined
  );
  if (contour) {
    dRow0[0].y = dRow0[0].y * 0.12 + (contour.shoulderTopLeftY - 2) * 0.88;
    dRow0[TORSO_COLS].y =
      dRow0[TORSO_COLS].y * 0.12 + (contour.shoulderTopRightY - 2) * 0.88;
    const slopeRise = Math.max(14, torsoDrop * 0.055);
    const trapLY = clamp(
      dRow0[0].y - slopeRise,
      Math.max(minCollarCenterY - 4, contour.collarBaseY - torsoDrop * 0.095),
      dRow0[0].y - 12
    );
    const trapRY = clamp(
      dRow0[TORSO_COLS].y - slopeRise,
      Math.max(minCollarCenterY - 4, contour.collarBaseY - torsoDrop * 0.095),
      dRow0[TORSO_COLS].y - 12
    );
    const neckSpan = Math.max(14, contour.neckRightX - contour.neckLeftX);
    for (let c = 1; c < TORSO_COLS; c++) {
      const f = c / TORSO_COLS;
      if (f <= 0.25) {
        const lt = f / 0.25;
        dRow0[c].x = lerp(dRow0[0].x, contour.neckLeftX, lt);
        dRow0[c].y = lerp(dRow0[0].y, trapLY, lt);
      } else if (f >= 0.75) {
        const rt = (f - 0.75) / 0.25;
        dRow0[c].x = lerp(contour.neckRightX, dRow0[TORSO_COLS].x, rt);
        dRow0[c].y = lerp(trapRY, dRow0[TORSO_COLS].y, rt);
      } else {
        const nt = (f - 0.25) / 0.5;
        dRow0[c].x = contour.neckLeftX + nt * neckSpan;
        dRow0[c].y = lerp(trapLY, trapRY, nt) + Math.sin(nt * Math.PI) * 1.5;
      }
    }
  }

  // Build 8 vertical torso bands (9 rows) interpolating from collar to hem smoothly
  const rimRowCenterY = collarTargetRimY + Math.max(6, torsoDrop * 0.025);
  const dShoulder = makeRow(
    torsoDrop * 0.06,
    hipOffsetX * 0.06,
    halfTorsoW * 1.01,
    0,
    contour ? [contour.shoulderLeftX, contour.shoulderRightX] : undefined
  );
  if (contour) {
    dShoulder[0].y = lerp(contour.shoulderTopLeftY, shoulderMid.y, 0.35);
    dShoulder[TORSO_COLS].y = lerp(contour.shoulderTopRightY, shoulderMid.y, 0.35);
    for (let c = 1; c < TORSO_COLS; c++) {
      const f = c / TORSO_COLS;
      if (f >= 0.25 && f <= 0.75) {
        const nt = (f - 0.25) / 0.5;
        dShoulder[c].x = lerp(contour.neckLeftX, contour.neckRightX, nt);
        dShoulder[c].y = lerp(
          lerp(dRow0[2].y, rimRowCenterY, 0.85),
          rimRowCenterY,
          Math.sin(nt * Math.PI)
        );
      } else {
        dShoulder[c].y = lerp(dRow0[c].y, rimRowCenterY, 0.7);
      }
    }
  }

  const dChest = makeRow(
    Math.max(rimRowCenterY + 18 - shoulderMid.y, torsoDrop * underarmFrac * 0.45),
    hipOffsetX * 0.2,
    halfTorsoW * 0.99,
    0,
    contour ? [contour.chestLeftX, contour.chestRightX] : undefined,
    effWidth * 0.015 * Math.abs(yawSin)
  );
  const dMid = makeRow(
    torsoDrop * underarmFrac,
    hipOffsetX * 0.38,
    halfTorsoW * 0.97,
    0,
    contour ? [contour.midLeftX, contour.midRightX] : undefined,
    effWidth * 0.012 * Math.abs(yawSin)
  );
  dChest[0].x = Math.min(dChest[0].x, lerp(dRow0[0].x, dMid[0].x, 0.5) + 4);
  dChest[TORSO_COLS].x = Math.max(
    dChest[TORSO_COLS].x,
    lerp(dRow0[TORSO_COLS].x, dMid[TORSO_COLS].x, 0.5) - 4
  );

  const dWaistUpper = makeRow(
    torsoDrop * (underarmFrac + (1 - underarmFrac) * 0.3),
    hipOffsetX * 0.55,
    (halfTorsoW * 0.96 + halfHemW) * 0.5,
    0,
    contour ? [contour.waistLeftX, contour.waistRightX] : undefined
  );
  const dWaistLower = makeRow(
    torsoDrop * (underarmFrac + (1 - underarmFrac) * 0.65),
    hipOffsetX * 0.8,
    (halfTorsoW * 0.95 + halfHemW) * 0.5,
    0,
    contour ? [contour.waistLeftX, contour.waistRightX] : undefined
  );
  const dHem = makeRow(
    torsoDrop,
    hipOffsetX,
    halfHemW,
    0,
    contour ? [contour.hemLeftX, contour.hemRightX] : undefined
  );

  // Sample 9 destination rows cleanly for full 8x8 torso grid
  const dstKeyRows = [dRow0, dShoulder, dChest, dMid, dWaistUpper, dWaistLower, dHem];

  // UV rows corresponding to dstKeyRows
  const colsU: number[] = [];
  for (let c = 0; c <= TORSO_COLS; c++) {
    colsU.push(lerp(cal.torsoLeftU, cal.torsoRightU, c / TORSO_COLS));
  }
  const uvFromV = (v: number): Vec2[] => colsU.map((u) => ({ x: u, y: v }));
  const uRow0: Vec2[] = colsU.map((u, c) => ({ x: u, y: topProfile.colTopV[c] }));
  const uShoulder: Vec2[] = colsU.map((u, c) => {
    const f = c / TORSO_COLS;
    if (c === 0 || c === TORSO_COLS) {
      return { x: u, y: Math.min(cal.underarmV - 0.05, topProfile.colTopV[c] + 0.06) };
    }
    if (c === TORSO_COLS / 2) {
      return { x: u, y: Math.max(shV + 0.03, topProfile.frontCollarRimV + 0.02) };
    }
    return {
      x: u,
      y: Math.max(
        shV + 0.03,
        topProfile.colTopV[c] + lerp(0.065, 0.085, Math.sin(f * Math.PI))
      ),
    };
  });
  const uShMean = (uShoulder[0].y + uShoulder[TORSO_COLS / 2].y) * 0.5;
  const uChest = uvFromV(lerp(uShMean, cal.underarmV, 0.45));
  const uMid = uvFromV(cal.underarmV);
  const uWaistUpper = uvFromV(lerp(cal.underarmV, cal.hemV, 0.3));
  const uWaistLower = uvFromV(lerp(cal.underarmV, cal.hemV, 0.65));
  const uHem = uvFromV(cal.hemV);
  const uvKeyRows = [uRow0, uShoulder, uChest, uMid, uWaistUpper, uWaistLower, uHem];

  // Expand 7 key rows -> 9 rows (8x8 = 64 quad cells = 128 triangles) by subdividing top & hip bands
  const interpRow = (rows: Vec2[][], fRow: number): Vec2[] => {
    const scaled = fRow * (rows.length - 1);
    const i0 = Math.min(rows.length - 2, Math.floor(scaled));
    const t = scaled - i0;
    return rows[i0].map((pt, c) => lerp2(pt, rows[i0 + 1][c], t));
  };

  const dstRows: Vec2[][] = [];
  const uvRows: Vec2[][] = [];
  for (let r = 0; r <= TORSO_ROWS; r++) {
    const frac = r / TORSO_ROWS;
    dstRows.push(interpRow(dstKeyRows, frac));
    uvRows.push(interpRow(uvKeyRows, frac));
  }

  const triangles: MeshTriangle[] = [];
  const packed: number[] = [];

  const pushTri = (
    d0: Vec2,
    d1: Vec2,
    d2: Vec2,
    u0: Vec2,
    u1: Vec2,
    u2: Vec2,
    b0: Vec2,
    b1: Vec2,
    b2: Vec2,
    zoneId: number
  ) => {
    triangles.push({ d0, d1, d2, u0, u1, u2, b0, b1, b2 });
    const verts = [
      [d0, u0, b0],
      [d1, u1, b1],
      [d2, u2, b2],
    ] as const;
    for (const [dp, uv, bp] of verts) {
      packed.push(dp.x, dp.y, uv.x, uv.y, bp.x, bp.y, 1.0, zoneId);
    }
  };

  // Emit Zone 0: 8x8 Torso Grid
  for (let r = 0; r < TORSO_ROWS; r++) {
    const bv0 = r / TORSO_ROWS;
    const bv1 = (r + 1) / TORSO_ROWS;
    for (let c = 0; c < TORSO_COLS; c++) {
      const bu0 = (c / TORSO_COLS) * 2 - 1;
      const bu1 = ((c + 1) / TORSO_COLS) * 2 - 1;
      const dTL = dstRows[r][c];
      const dTR = dstRows[r][c + 1];
      const dBL = dstRows[r + 1][c];
      const dBR = dstRows[r + 1][c + 1];
      const uTL = uvRows[r][c];
      const uTR = uvRows[r][c + 1];
      const uBL = uvRows[r + 1][c];
      const uBR = uvRows[r + 1][c + 1];
      const bTL = { x: bu0, y: bv0 };
      const bTR = { x: bu1, y: bv0 };
      const bBL = { x: bu0, y: bv1 };
      const bBR = { x: bu1, y: bv1 };
      pushTri(dTL, dTR, dBR, uTL, uTR, uBR, bTL, bTR, bBR, 0);
      pushTri(dTL, dBR, dBL, uTL, uBR, uBL, bTL, bBR, bBL, 0);
    }
  }

  // Sleeve helpers shared across Zone 1 (Left) & Zone 2 (Right)
  const sleeveTargets = computeSleeveTargets(pose, sleeveType);

  const emitSleeveStrip = (
    srcOuter0: Vec2,
    srcInner0: Vec2,
    srcOuter1: Vec2,
    srcInner1: Vec2,
    dstOuter0: Vec2,
    dstInner0: Vec2,
    dstOuter1: Vec2,
    dstInner1: Vec2,
    bBaseV0: number,
    bBaseV1: number,
    sideSign: number,
    zoneId: number
  ) => {
    for (let i = 0; i < SLEEVE_LEN_SEG; i++) {
      const lt0 = i / SLEEVE_LEN_SEG;
      const lt1 = (i + 1) / SLEEVE_LEN_SEG;
      const bv0 = lerp(bBaseV0, bBaseV1, lt0);
      const bv1 = lerp(bBaseV0, bBaseV1, lt1);

      const dO0 = lerp2(dstOuter0, dstOuter1, lt0);
      const dI0 = lerp2(dstInner0, dstInner1, lt0);
      const dO1 = lerp2(dstOuter0, dstOuter1, lt1);
      const dI1 = lerp2(dstInner0, dstInner1, lt1);

      const uO0 = lerp2(srcOuter0, srcOuter1, lt0);
      const uI0 = lerp2(srcInner0, srcInner1, lt0);
      const uO1 = lerp2(srcOuter0, srcOuter1, lt1);
      const uI1 = lerp2(srcInner0, srcInner1, lt1);

      for (let a = 0; a < SLEEVE_ARC_SEG; a++) {
        const at0 = a / SLEEVE_ARC_SEG;
        const at1 = (a + 1) / SLEEVE_ARC_SEG;
        // Cylinder arc (-1 outer -> +1 inner/armpit)
        const bu0 = sideSign * (1 - at0 * 2);
        const bu1 = sideSign * (1 - at1 * 2);

        const pTL = lerp2(dO0, dI0, at0);
        const pTR = lerp2(dO0, dI0, at1);
        const pBL = lerp2(dO1, dI1, at0);
        const pBR = lerp2(dO1, dI1, at1);

        const qTL = lerp2(uO0, uI0, at0);
        const qTR = lerp2(uO0, uI0, at1);
        const qBL = lerp2(uO1, uI1, at0);
        const qBR = lerp2(uO1, uI1, at1);

        pushTri(pTL, pTR, pBR, qTL, qTR, qBR, { x: bu0, y: bv0 }, { x: bu1, y: bv0 }, { x: bu1, y: bv1 }, zoneId);
        pushTri(pTL, pBR, pBL, qTL, qBR, qBL, { x: bu0, y: bv0 }, { x: bu1, y: bv1 }, { x: bu0, y: bv1 }, zoneId);
      }
    }
  };

  if (sleeveType === 'half') {
    const cuffWidth = effWidth * 0.28 * fitProfile.widthScale * scaleAdjust;

    const buildHalfGeom = (
      segStartOuter: Vec2,
      segStartInner: Vec2,
      shoulderJoint: Vec2,
      elbowJoint: Vec2,
      rawEndCenter: Vec2
    ) => {
      const startCenter = lerp2(segStartOuter, segStartInner, 0.5);
      const armVecX = elbowJoint.x - shoulderJoint.x;
      const armVecY = elbowJoint.y - shoulderJoint.y;
      const armDir =
        Math.hypot(armVecX, armVecY) > 6
          ? norm(armVecX, armVecY)
          : norm(rawEndCenter.x - startCenter.x, rawEndCenter.y - startCenter.y);

      const projAlongArm =
        (rawEndCenter.x - startCenter.x) * armDir.x +
        (rawEndCenter.y - startCenter.y) * armDir.y;
      const sleeveReach = Math.max(effWidth * 0.2, projAlongArm);
      const endCenter = {
        x: startCenter.x + armDir.x * sleeveReach,
        y: startCenter.y + armDir.y * sleeveReach,
      };

      let perp = { x: -armDir.y, y: armDir.x };
      const rootSpanX = segStartOuter.x - segStartInner.x;
      const rootSpanY = segStartOuter.y - segStartInner.y;
      if (perp.x * rootSpanX + perp.y * rootSpanY < 0) {
        perp = { x: -perp.x, y: -perp.y };
      }
      return {
        startOuter: segStartOuter,
        startInner: segStartInner,
        endOuter: {
          x: endCenter.x + perp.x * cuffWidth * 0.5,
          y: endCenter.y + perp.y * cuffWidth * 0.5,
        },
        endInner: {
          x: endCenter.x - perp.x * cuffWidth * 0.5,
          y: endCenter.y - perp.y * cuffWidth * 0.5,
        },
      };
    };

    const leftG = buildHalfGeom(
      { x: dRow0[0].x + 12, y: dRow0[0].y + 2 },
      lerp2({ x: dChest[0].x + 12, y: dChest[0].y }, { x: dMid[0].x + 12, y: dMid[0].y }, 0.45),
      { x: sleeveTargets.leftShoulder.x, y: sleeveTargets.leftShoulder.y + yOffsetPx },
      { x: sleeveTargets.leftElbow.x, y: sleeveTargets.leftElbow.y + yOffsetPx },
      { x: sleeveTargets.leftSleeveEnd.x, y: sleeveTargets.leftSleeveEnd.y + yOffsetPx }
    );
    emitSleeveStrip(
      { x: uRow0[0].x + 0.008, y: uRow0[0].y },
      lerp2({ x: uChest[0].x + 0.008, y: uChest[0].y }, { x: uMid[0].x + 0.008, y: uMid[0].y }, 0.55),
      { x: cal.halfCuffOuter.u, y: cal.halfCuffOuter.v },
      { x: cal.halfCuffInner.u, y: cal.halfCuffInner.v },
      leftG.startOuter,
      leftG.startInner,
      leftG.endOuter,
      leftG.endInner,
      0.1,
      0.45,
      -1,
      1
    );

    const rightG = buildHalfGeom(
      { x: dRow0[TORSO_COLS].x - 12, y: dRow0[TORSO_COLS].y + 2 },
      lerp2(
        { x: dChest[TORSO_COLS].x - 12, y: dChest[TORSO_COLS].y },
        { x: dMid[TORSO_COLS].x - 12, y: dMid[TORSO_COLS].y },
        0.45
      ),
      { x: sleeveTargets.rightShoulder.x, y: sleeveTargets.rightShoulder.y + yOffsetPx },
      { x: sleeveTargets.rightElbow.x, y: sleeveTargets.rightElbow.y + yOffsetPx },
      { x: sleeveTargets.rightSleeveEnd.x, y: sleeveTargets.rightSleeveEnd.y + yOffsetPx }
    );
    emitSleeveStrip(
      { x: uRow0[TORSO_COLS].x - 0.008, y: uRow0[TORSO_COLS].y },
      lerp2(
        { x: uChest[TORSO_COLS].x - 0.008, y: uChest[TORSO_COLS].y },
        { x: uMid[TORSO_COLS].x - 0.008, y: uMid[TORSO_COLS].y },
        0.55
      ),
      { x: 1 - cal.halfCuffOuter.u, y: cal.halfCuffOuter.v },
      { x: 1 - cal.halfCuffInner.u, y: cal.halfCuffInner.v },
      rightG.startOuter,
      rightG.startInner,
      rightG.endOuter,
      rightG.endInner,
      0.1,
      0.45,
      1,
      2
    );
  } else {
    const elbowWidth = effWidth * 0.26 * fitProfile.widthScale * scaleAdjust;
    const wristWidth = effWidth * 0.19 * fitProfile.widthScale * scaleAdjust;

    const emitFullSide = (
      side: 'left' | 'right',
      shOuter: Vec2,
      underarmInner: Vec2,
      sShOuter: Vec2,
      sUnderarmInner: Vec2,
      elbowPt: Vec2,
      wristPt: Vec2,
      zoneId: number
    ) => {
      const elb = { x: elbowPt.x, y: elbowPt.y + yOffsetPx };
      const wri = { x: wristPt.x, y: wristPt.y + yOffsetPx };
      const shMid = lerp2(shOuter, underarmInner, 0.45);
      const dirUpper = norm(elb.x - shMid.x, elb.y - shMid.y);
      const dirFore = norm(wri.x - elb.x, wri.y - elb.y);
      const avgDir = norm(dirUpper.x + dirFore.x, dirUpper.y + dirFore.y);

      let perpElbow = { x: -avgDir.y, y: avgDir.x };
      const rootSpanX = shOuter.x - underarmInner.x;
      const rootSpanY = shOuter.y - underarmInner.y;
      if (perpElbow.x * rootSpanX + perpElbow.y * rootSpanY < 0) {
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
      if (perpWrist.x * perpElbow.x + perpWrist.y * perpElbow.y < 0) {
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

      const isLeft = side === 'left';
      const sElbowOuter = {
        x: isLeft ? cal.fullElbowOuter.u : 1 - cal.fullElbowOuter.u,
        y: cal.fullElbowOuter.v,
      };
      const sElbowInner = {
        x: isLeft ? cal.fullElbowInner.u : 1 - cal.fullElbowInner.u,
        y: cal.fullElbowInner.v,
      };
      const sWristOuter = {
        x: isLeft ? cal.fullWristOuter.u : 1 - cal.fullWristOuter.u,
        y: cal.fullWristOuter.v,
      };
      const sWristInner = {
        x: isLeft ? cal.fullWristInner.u : 1 - cal.fullWristInner.u,
        y: cal.fullWristInner.v,
      };

      emitSleeveStrip(
        sShOuter,
        sUnderarmInner,
        sElbowOuter,
        sElbowInner,
        shOuter,
        underarmInner,
        dElbowOuter,
        dElbowInner,
        0.1,
        0.55,
        isLeft ? -1 : 1,
        zoneId
      );
      emitSleeveStrip(
        sElbowOuter,
        sElbowInner,
        sWristOuter,
        sWristInner,
        dElbowOuter,
        dElbowInner,
        dWristOuter,
        dWristInner,
        0.55,
        0.95,
        isLeft ? -1 : 1,
        zoneId
      );
    };

    emitFullSide(
      'left',
      { x: dRow0[0].x + 10, y: dRow0[0].y + 2 },
      { x: dMid[0].x + 10, y: dMid[0].y },
      { x: uRow0[0].x + 0.014, y: uRow0[0].y },
      { x: uMid[0].x + 0.014, y: uMid[0].y },
      sleeveTargets.leftElbow,
      sleeveTargets.leftSleeveEnd,
      1
    );
    emitFullSide(
      'right',
      { x: dRow0[TORSO_COLS].x - 10, y: dRow0[TORSO_COLS].y + 2 },
      { x: dMid[TORSO_COLS].x - 10, y: dMid[TORSO_COLS].y },
      { x: uRow0[TORSO_COLS].x - 0.014, y: uRow0[TORSO_COLS].y },
      { x: uMid[TORSO_COLS].x - 0.014, y: uMid[TORSO_COLS].y },
      sleeveTargets.rightElbow,
      sleeveTargets.rightSleeveEnd,
      2
    );
  }

  return {
    calibration: cal,
    triangles,
    packedVertices: new Float32Array(packed),
    vertexCount: triangles.length * 3,
  };
}
