import type { GarmentType, SleeveType } from '../types/product';

export type CollarType = 'crew' | 'polo' | 'hoodie' | 'jacket';

export interface GarmentCalibration {
  id: string;
  collarOffsetY: number; // Fractional shoulder-width offset above collarbone (0.10–0.14)
  collarType: CollarType;
  sleeveType: SleeveType;
  shoulderAnchorLeft: { u: number; v: number };
  shoulderAnchorRight: { u: number; v: number };
  chestWidthMultiplier: number;
  fabricRoughness: number; // 0.35 (smooth nylon) -> 0.92 (heavy fleece/cotton)
  torsoLeftU: number;
  torsoRightU: number;
  underarmV: number;
  hemV: number;
  halfCuffOuter: { u: number; v: number };
  halfCuffInner: { u: number; v: number };
  fullElbowOuter: { u: number; v: number };
  fullElbowInner: { u: number; v: number };
  fullWristOuter: { u: number; v: number };
  fullWristInner: { u: number; v: number };
}

export const GARMENT_CALIBRATIONS: Record<string, GarmentCalibration> = {
  'essential-crew-tshirt': {
    id: 'essential-crew-tshirt',
    collarOffsetY: 0.135,
    collarType: 'crew',
    sleeveType: 'half',
    shoulderAnchorLeft: { u: 0.255, v: 0.18 },
    shoulderAnchorRight: { u: 0.745, v: 0.18 },
    chestWidthMultiplier: 1.04,
    fabricRoughness: 0.84,
    torsoLeftU: 0.255,
    torsoRightU: 0.745,
    underarmV: 0.41,
    hemV: 0.96,
    halfCuffOuter: { u: 0.045, v: 0.36 },
    halfCuffInner: { u: 0.175, v: 0.45 },
    fullElbowOuter: { u: 0.14, v: 0.42 },
    fullElbowInner: { u: 0.21, v: 0.46 },
    fullWristOuter: { u: 0.045, v: 0.45 },
    fullWristInner: { u: 0.175, v: 0.49 },
  },
  'heavyweight-pocket-tee': {
    id: 'heavyweight-pocket-tee',
    collarOffsetY: 0.132,
    collarType: 'crew',
    sleeveType: 'half',
    shoulderAnchorLeft: { u: 0.255, v: 0.18 },
    shoulderAnchorRight: { u: 0.745, v: 0.18 },
    chestWidthMultiplier: 1.08,
    fabricRoughness: 0.88,
    torsoLeftU: 0.255,
    torsoRightU: 0.745,
    underarmV: 0.41,
    hemV: 0.96,
    halfCuffOuter: { u: 0.045, v: 0.36 },
    halfCuffInner: { u: 0.175, v: 0.45 },
    fullElbowOuter: { u: 0.14, v: 0.42 },
    fullElbowInner: { u: 0.21, v: 0.46 },
    fullWristOuter: { u: 0.045, v: 0.45 },
    fullWristInner: { u: 0.175, v: 0.49 },
  },
  'classic-pique-polo': {
    id: 'classic-pique-polo',
    collarOffsetY: 0.125,
    collarType: 'polo',
    sleeveType: 'half',
    shoulderAnchorLeft: { u: 0.295, v: 0.2 },
    shoulderAnchorRight: { u: 0.705, v: 0.2 },
    chestWidthMultiplier: 1.03,
    fabricRoughness: 0.78,
    torsoLeftU: 0.295,
    torsoRightU: 0.705,
    underarmV: 0.45,
    hemV: 0.96,
    halfCuffOuter: { u: 0.075, v: 0.44 },
    halfCuffInner: { u: 0.205, v: 0.53 },
    fullElbowOuter: { u: 0.15, v: 0.45 },
    fullElbowInner: { u: 0.22, v: 0.5 },
    fullWristOuter: { u: 0.075, v: 0.48 },
    fullWristInner: { u: 0.205, v: 0.53 },
  },
  'oxford-button-shirt': {
    id: 'oxford-button-shirt',
    collarOffsetY: 0.122,
    collarType: 'polo',
    sleeveType: 'full',
    shoulderAnchorLeft: { u: 0.292, v: 0.2 },
    shoulderAnchorRight: { u: 0.708, v: 0.2 },
    chestWidthMultiplier: 1.03,
    fabricRoughness: 0.74,
    torsoLeftU: 0.292,
    torsoRightU: 0.708,
    underarmV: 0.46,
    hemV: 0.95,
    halfCuffOuter: { u: 0.075, v: 0.44 },
    halfCuffInner: { u: 0.205, v: 0.53 },
    fullElbowOuter: { u: 0.14, v: 0.56 },
    fullElbowInner: { u: 0.22, v: 0.58 },
    fullWristOuter: { u: 0.052, v: 0.905 },
    fullWristInner: { u: 0.12, v: 0.925 },
  },
  'cuban-camp-shirt': {
    id: 'cuban-camp-shirt',
    collarOffsetY: 0.124,
    collarType: 'polo',
    sleeveType: 'half',
    shoulderAnchorLeft: { u: 0.292, v: 0.2 },
    shoulderAnchorRight: { u: 0.708, v: 0.2 },
    chestWidthMultiplier: 1.06,
    fabricRoughness: 0.82,
    torsoLeftU: 0.292,
    torsoRightU: 0.708,
    underarmV: 0.45,
    hemV: 0.95,
    halfCuffOuter: { u: 0.077, v: 0.438 },
    halfCuffInner: { u: 0.2, v: 0.519 },
    fullElbowOuter: { u: 0.14, v: 0.56 },
    fullElbowInner: { u: 0.22, v: 0.58 },
    fullWristOuter: { u: 0.077, v: 0.438 },
    fullWristInner: { u: 0.2, v: 0.519 },
  },
  'waffle-henley-shirt': {
    id: 'waffle-henley-shirt',
    collarOffsetY: 0.132,
    collarType: 'crew',
    sleeveType: 'full',
    shoulderAnchorLeft: { u: 0.26, v: 0.17 },
    shoulderAnchorRight: { u: 0.74, v: 0.17 },
    chestWidthMultiplier: 1.04,
    fabricRoughness: 0.86,
    torsoLeftU: 0.26,
    torsoRightU: 0.74,
    underarmV: 0.43,
    hemV: 0.94,
    halfCuffOuter: { u: 0.05, v: 0.36 },
    halfCuffInner: { u: 0.18, v: 0.45 },
    fullElbowOuter: { u: 0.13, v: 0.55 },
    fullElbowInner: { u: 0.21, v: 0.58 },
    fullWristOuter: { u: 0.032, v: 0.885 },
    fullWristInner: { u: 0.102, v: 0.905 },
  },
  'heavyweight-fleece-hoodie': {
    id: 'heavyweight-fleece-hoodie',
    collarOffsetY: 0.108,
    collarType: 'hoodie',
    sleeveType: 'full',
    shoulderAnchorLeft: { u: 0.3, v: 0.22 },
    shoulderAnchorRight: { u: 0.7, v: 0.22 },
    chestWidthMultiplier: 1.08,
    fabricRoughness: 0.92,
    torsoLeftU: 0.3,
    torsoRightU: 0.7,
    underarmV: 0.52,
    hemV: 0.95,
    halfCuffOuter: { u: 0.14, v: 0.52 },
    halfCuffInner: { u: 0.23, v: 0.56 },
    fullElbowOuter: { u: 0.14, v: 0.56 },
    fullElbowInner: { u: 0.23, v: 0.58 },
    fullWristOuter: { u: 0.045, v: 0.926 },
    fullWristInner: { u: 0.11, v: 0.947 },
  },
  'french-terry-sweatshirt': {
    id: 'french-terry-sweatshirt',
    collarOffsetY: 0.13,
    collarType: 'crew',
    sleeveType: 'full',
    shoulderAnchorLeft: { u: 0.26, v: 0.17 },
    shoulderAnchorRight: { u: 0.74, v: 0.17 },
    chestWidthMultiplier: 1.07,
    fabricRoughness: 0.89,
    torsoLeftU: 0.26,
    torsoRightU: 0.74,
    underarmV: 0.43,
    hemV: 0.94,
    halfCuffOuter: { u: 0.05, v: 0.36 },
    halfCuffInner: { u: 0.18, v: 0.45 },
    fullElbowOuter: { u: 0.13, v: 0.55 },
    fullElbowInner: { u: 0.21, v: 0.58 },
    fullWristOuter: { u: 0.032, v: 0.885 },
    fullWristInner: { u: 0.102, v: 0.905 },
  },
  'heavy-twill-overshirt': {
    id: 'heavy-twill-overshirt',
    collarOffsetY: 0.122,
    collarType: 'polo',
    sleeveType: 'full',
    shoulderAnchorLeft: { u: 0.292, v: 0.21 },
    shoulderAnchorRight: { u: 0.708, v: 0.21 },
    chestWidthMultiplier: 1.07,
    fabricRoughness: 0.83,
    torsoLeftU: 0.292,
    torsoRightU: 0.708,
    underarmV: 0.45,
    hemV: 0.95,
    halfCuffOuter: { u: 0.075, v: 0.44 },
    halfCuffInner: { u: 0.205, v: 0.53 },
    fullElbowOuter: { u: 0.145, v: 0.52 },
    fullElbowInner: { u: 0.225, v: 0.55 },
    fullWristOuter: { u: 0.042, v: 0.892 },
    fullWristInner: { u: 0.115, v: 0.912 },
  },
  'urban-bomber-jacket': {
    id: 'urban-bomber-jacket',
    collarOffsetY: 0.115,
    collarType: 'jacket',
    sleeveType: 'full',
    shoulderAnchorLeft: { u: 0.286, v: 0.23 },
    shoulderAnchorRight: { u: 0.714, v: 0.23 },
    chestWidthMultiplier: 1.08,
    fabricRoughness: 0.46,
    torsoLeftU: 0.286,
    torsoRightU: 0.714,
    underarmV: 0.52,
    hemV: 0.92,
    halfCuffOuter: { u: 0.13, v: 0.52 },
    halfCuffInner: { u: 0.23, v: 0.56 },
    fullElbowOuter: { u: 0.13, v: 0.56 },
    fullElbowInner: { u: 0.23, v: 0.58 },
    fullWristOuter: { u: 0.035, v: 0.923 },
    fullWristInner: { u: 0.105, v: 0.946 },
  },
};

const ASSET_IMAGE_MAP: Array<[string, string]> = [
  ['pocket-tee', 'heavyweight-pocket-tee'],
  ['camp-shirt', 'cuban-camp-shirt'],
  ['henley-shirt', 'waffle-henley-shirt'],
  ['crewneck-sweatshirt', 'french-terry-sweatshirt'],
  ['twill-overshirt', 'heavy-twill-overshirt'],
  ['tshirt.png', 'essential-crew-tshirt'],
  ['polo.png', 'classic-pique-polo'],
  ['shirt.png', 'oxford-button-shirt'],
  ['hoodie.png', 'heavyweight-fleece-hoodie'],
  ['jacket.png', 'urban-bomber-jacket'],
];

const TYPE_DEFAULT_ID: Record<GarmentType, string> = {
  tshirt: 'essential-crew-tshirt',
  polo: 'classic-pique-polo',
  shirt: 'oxford-button-shirt',
  hoodie: 'heavyweight-fleece-hoodie',
  jacket: 'urban-bomber-jacket',
};

const externalCalibrationCache = new WeakMap<HTMLCanvasElement, GarmentCalibration>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function resolveGarmentCalibration(
  garmentType: GarmentType,
  sleeveType: SleeveType,
  productId?: string,
  imageUrl?: string,
  tex?: HTMLCanvasElement | null
): GarmentCalibration {
  if (productId && GARMENT_CALIBRATIONS[productId]) {
    return {
      ...GARMENT_CALIBRATIONS[productId],
      sleeveType,
    };
  }

  if (imageUrl) {
    for (const [needle, calId] of ASSET_IMAGE_MAP) {
      if (imageUrl.includes(needle)) {
        return {
          ...GARMENT_CALIBRATIONS[calId],
          sleeveType,
        };
      }
    }

    // Auto-estimate calibration for Drag & Drop / External URL garments
    if (!imageUrl.startsWith('/garments/') && tex) {
      const cached = externalCalibrationCache.get(tex);
      if (cached && cached.sleeveType === sleeveType) return cached;

      const fallback = GARMENT_CALIBRATIONS[TYPE_DEFAULT_ID[garmentType]];
      const w = tex.width;
      const h = tex.height;
      const ctx = tex.getContext('2d', { willReadFrequently: true });
      if (ctx && w > 32 && h > 32) {
        const imgData = ctx.getImageData(0, 0, w, h).data;
        const alphaAt = (x: number, y: number) =>
          imgData[
            (Math.min(h - 1, Math.max(0, y)) * w +
              Math.min(w - 1, Math.max(0, x))) *
              4 +
              3
          ];

        const yWaist = Math.round(h * 0.76);
        const cx = Math.round(w * 0.5);
        let lx = cx;
        while (lx > Math.round(w * 0.18) && alphaAt(lx, yWaist) > 120) lx--;
        let rx = cx;
        while (rx < Math.round(w * 0.82) && alphaAt(rx, yWaist) > 120) rx++;

        const torsoLeftU = clamp((lx + 6) / w, 0.22, 0.34);
        const torsoRightU = clamp((rx - 6) / w, 0.66, 0.78);

        // Scan top shoulder row along torsoLeftU to lock shoulderAnchor.v automatically
        let shoulderV = fallback.shoulderAnchorLeft.v;
        const shX = Math.round(torsoLeftU * w);
        for (let y = Math.round(h * 0.08); y < Math.round(h * 0.38); y++) {
          if (alphaAt(shX, y) > 48) {
            shoulderV = clamp(y / h + 0.03, 0.14, 0.28);
            break;
          }
        }

        let minU = torsoLeftU - 0.05;
        let sleeveV = sleeveType === 'full' ? 0.86 : 0.44;
        for (let y = Math.round(h * 0.26); y < Math.round(h * 0.94); y += 2) {
          for (
            let x = Math.round(w * 0.02);
            x < Math.round(w * (torsoLeftU - 0.04));
            x += 2
          ) {
            if (alphaAt(x, y) > 140) {
              const u = x / w;
              if (u < minU) {
                minU = u;
                sleeveV = y / h;
              }
            }
          }
        }

        const resolved: GarmentCalibration = {
          ...fallback,
          id: productId || 'external-drop',
          sleeveType,
          torsoLeftU,
          torsoRightU,
          shoulderAnchorLeft: { u: torsoLeftU, v: shoulderV },
          shoulderAnchorRight: { u: torsoRightU, v: shoulderV },
          halfCuffOuter: {
            u: clamp(minU, 0.04, torsoLeftU - 0.05),
            v: clamp(sleeveV - 0.03, 0.3, 0.54),
          },
          halfCuffInner: {
            u: clamp(minU + 0.11, 0.12, torsoLeftU - 0.01),
            v: clamp(sleeveV + 0.06, 0.38, 0.6),
          },
          fullWristOuter: {
            u: clamp(minU, 0.03, 0.12),
            v: clamp(sleeveV - 0.02, 0.72, 0.93),
          },
          fullWristInner: {
            u: clamp(minU + 0.08, 0.09, 0.2),
            v: clamp(sleeveV + 0.03, 0.76, 0.95),
          },
        };
        externalCalibrationCache.set(tex, resolved);
        return resolved;
      }
    }
  }

  return {
    ...GARMENT_CALIBRATIONS[TYPE_DEFAULT_ID[garmentType]],
    sleeveType,
  };
}
