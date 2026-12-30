import type { GarmentType, SleeveType } from '../types/product';
import type { BodyContourProfile } from './bodyContour';
import type { FitProfile } from './garmentFitting';
import { buildArticulatedGarmentMesh, type Vec2 } from './garmentMeshBuilder';
import {
  getBackGarmentCanvas,
  getPhotographicGarmentCanvas,
} from './garmentPhotoAssets';
import type { TrackedPose } from './poseTracker';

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
  d2: Vec2,
  normalCtx?: CanvasRenderingContext2D | null,
  normalTex?: HTMLCanvasElement | null
): void {
  const denom = (s0.x - s2.x) * (s1.y - s2.y) - (s1.x - s2.x) * (s0.y - s2.y);
  if (Math.abs(denom) < 1e-4) return;

  const a = ((d0.x - d2.x) * (s1.y - s2.y) - (d1.x - d2.x) * (s0.y - s2.y)) / denom;
  const b = ((d0.y - d2.y) * (s1.y - s2.y) - (d1.y - d2.y) * (s0.y - s2.y)) / denom;
  const c = ((s0.x - s2.x) * (d1.x - d2.x) - (s1.x - s2.x) * (d0.x - d2.x)) / denom;
  const d = ((s0.x - s2.x) * (d1.y - d2.y) - (s1.x - s2.x) * (d0.y - d2.y)) / denom;
  const e = d2.x - a * s2.x - c * s2.y;
  const f = d2.y - b * s2.x - d * s2.y;

  // Expand clip vertices by ~1.25px from centroid to completely eliminate sub-pixel diagonal seams
  const cx = (d0.x + d1.x + d2.x) / 3;
  const cy = (d0.y + d1.y + d2.y) / 3;
  const expand = (p: Vec2): Vec2 => {
    const dir = norm(p.x - cx, p.y - cy);
    return { x: p.x + dir.x * 1.25, y: p.y + dir.y * 1.25 };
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

  if (normalCtx && normalTex) {
    normalCtx.save();
    normalCtx.beginPath();
    normalCtx.moveTo(p0.x, p0.y);
    normalCtx.lineTo(p1.x, p1.y);
    normalCtx.lineTo(p2.x, p2.y);
    normalCtx.closePath();
    normalCtx.clip();

    normalCtx.transform(a, b, c, d, e, f);
    normalCtx.drawImage(normalTex, 0, 0, tex.width, tex.height);
    normalCtx.restore();
  }
}

export interface ArticulatedGarmentDrawOptions {
  productId?: string;
  garmentType: GarmentType;
  sleeveType: SleeveType;
  colorHex: string;
  imageUrl?: string;
  preserveOriginalColor?: boolean;
  fitProfile: FitProfile;
  scaleAdjust: number;
  yOffsetPx: number;
  alpha?: number;
  bodyContour?: BodyContourProfile | null;
  normalCtx?: CanvasRenderingContext2D | null;
  normalTex?: HTMLCanvasElement | null;
}

/**
 * Canvas 2D affine triangle-mesh fallback renderer sharing the exact 8x8 torso +
 * 3-zone articulated sleeve geometry and per-garment calibration as WebGLGarmentRenderer.
 */
export function drawArticulatedGarment2D(
  ctx: CanvasRenderingContext2D,
  pose: TrackedPose,
  options: ArticulatedGarmentDrawOptions
): void {
  const tex = pose.facingBack
    ? getBackGarmentCanvas(
        options.garmentType,
        options.colorHex,
        options.imageUrl,
        Boolean(options.preserveOriginalColor)
      )
    : getPhotographicGarmentCanvas(
        options.garmentType,
        options.colorHex,
        options.imageUrl,
        Boolean(options.preserveOriginalColor)
      );

  const tw = tex.width;
  const th = tex.height;
  const mesh = buildArticulatedGarmentMesh(pose, tex, {
    garmentType: options.garmentType,
    sleeveType: options.sleeveType,
    productId: options.productId,
    imageUrl: options.imageUrl,
    fitProfile: options.fitProfile,
    scaleAdjust: options.scaleAdjust,
    yOffsetPx: options.yOffsetPx,
    bodyContour: options.bodyContour,
  });

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.globalAlpha = typeof options.alpha === 'number' ? options.alpha : 1.0;

  for (const tri of mesh.triangles) {
    drawTexturedTriangle(
      ctx,
      tex,
      { x: tri.u0.x * tw, y: tri.u0.y * th },
      { x: tri.u1.x * tw, y: tri.u1.y * th },
      { x: tri.u2.x * tw, y: tri.u2.y * th },
      tri.d0,
      tri.d1,
      tri.d2,
      options.normalCtx,
      options.normalTex
    );
  }

  ctx.restore();
}
