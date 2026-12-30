import type { TrackedPose } from './poseTracker';

export interface TorsoContourRow {
  y: number;
  leftX: number;
  rightX: number;
}

export interface CameraLightingProfile {
  refClothLuma: number;
  blackFloorR: number;
  blackFloorG: number;
  blackFloorB: number;
  ambientR: number;
  ambientG: number;
  ambientB: number;
  leftLumaRatio: number;
  rightLumaRatio: number;
  neckSkinR: number;
  neckSkinG: number;
  neckSkinB: number;
  hasNeckSkin: boolean;
}

export interface BodyContourProfile {
  /** Measured left/right torso edges in OUT canvas space (shoulder, chest, mid, waist, hem) */
  shoulderLeftX: number;
  shoulderRightX: number;
  chestLeftX: number;
  chestRightX: number;
  midLeftX: number;
  midRightX: number;
  waistLeftX: number;
  waistRightX: number;
  hemLeftX: number;
  hemRightX: number;
  /** Top edge Y of the user's real left/right shoulder slopes and trapezius neck base in OUT canvas space */
  shoulderTopLeftY: number;
  shoulderTopRightY: number;
  neckBaseTopY: number;
  /** Detected real neck column and collar base in OUT canvas space */
  neckLeftX: number;
  neckRightX: number;
  collarBaseY: number;
  /** Whether a high turtleneck/scarf covers natural bare neck skin below chin */
  hasHighNeckCloth: boolean;
  /** Live camera exposure, shadow black-floor, and directional light balance */
  lighting: CameraLightingProfile;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export interface ContourScanInputs {
  workW: number;
  workH: number;
  outW: number;
  outH: number;
  maskW: number;
  maskH: number;
  bgArr: Float32Array | undefined;
  bodySkinArr: Float32Array | undefined;
  faceSkinArr: Float32Array | undefined;
  clothesArr: Float32Array;
  framePixels: Uint8ClampedArray;
  poseOut: TrackedPose;
  yOffsetOutPx: number;
  prev: BodyContourProfile | null;
}

/**
 * Scans MediaPipe multi-class segmentation probabilities + live webcam pixels around the
 * tracked body landmarks to measure exact torso edges, shoulder slope tops, neckline bounds,
 * sensor black-level floor, and directional room illumination.
 */
export function scanBodyContourAndLighting(
  inp: ContourScanInputs
): BodyContourProfile {
  const {
    workW,
    workH,
    outW,
    outH,
    maskW,
    maskH,
    bgArr,
    bodySkinArr,
    faceSkinArr,
    clothesArr,
    framePixels,
    poseOut,
    yOffsetOutPx,
    prev,
  } = inp;

  const toWorkX = workW / outW;
  const toWorkY = workH / outH;
  const toOutX = outW / workW;
  const toOutY = outH / workH;

  const sampleMask = (arr: Float32Array | undefined, wx: number, wy: number): number => {
    if (!arr) return 0;
    const cx = clamp(Math.floor((wx / workW) * maskW), 0, maskW - 1);
    const cy = clamp(Math.floor((wy / workH) * maskH), 0, maskH - 1);
    return arr[cy * maskW + cx];
  };

  const samplePerson = (wx: number, wy: number): number => {
    if (bgArr) {
      return clamp(1 - sampleMask(bgArr, wx, wy), 0, 1);
    }
    return clamp(
      sampleMask(clothesArr, wx, wy) +
        sampleMask(bodySkinArr, wx, wy) +
        sampleMask(faceSkinArr, wx, wy),
      0,
      1
    );
  };

  const shMidOutX = poseOut.shoulderCenter.x;
  const shMidOutY = poseOut.shoulderCenter.y + yOffsetOutPx;
  const hipMidOutX = poseOut.hipCenter.x;
  const swOut = Math.max(
    poseOut.shoulderWidth,
    poseOut.shoulderSpan3DPx * Math.max(0.42, Math.abs(Math.cos(poseOut.yawAngle)))
  );
  const torsoHOut = Math.max(swOut * 1.25, poseOut.torsoHeight * 1.05);

  // Scan a horizontal row outward from center to find real body/cloth outer boundary
  // clamped within anatomical corridor so raised arms do not drag torso width outward.
  const scanRowEdges = (
    rowOutY: number,
    centerOutX: number,
    expectedHalfW: number,
    minFactor: number,
    maxFactor: number
  ): [number, number] => {
    const wy = clamp(Math.round(rowOutY * toWorkY), 0, workH - 1);
    const cxW = clamp(Math.round(centerOutX * toWorkX), 0, workW - 1);
    const minSearch = Math.max(4, Math.round(expectedHalfW * minFactor * toWorkX));
    const maxSearch = Math.max(minSearch + 4, Math.round(expectedHalfW * maxFactor * toWorkX));

    let leftW = Math.round((centerOutX - expectedHalfW) * toWorkX);
    let foundL = false;
    for (let dx = minSearch; dx <= maxSearch; dx++) {
      const x = cxW - dx;
      if (x <= 1) {
        leftW = 0;
        foundL = true;
        break;
      }
      const p = samplePerson(x, wy);
      if (p < 0.42) {
        leftW = x + 1;
        foundL = true;
        break;
      }
    }
    if (!foundL) {
      leftW = clamp(cxW - Math.round(expectedHalfW * toWorkX), 0, workW - 1);
    }

    let rightW = Math.round((centerOutX + expectedHalfW) * toWorkX);
    let foundR = false;
    for (let dx = minSearch; dx <= maxSearch; dx++) {
      const x = cxW + dx;
      if (x >= workW - 2) {
        rightW = workW - 1;
        foundR = true;
        break;
      }
      const p = samplePerson(x, wy);
      if (p < 0.42) {
        rightW = x - 1;
        foundR = true;
        break;
      }
    }
    if (!foundR) {
      rightW = clamp(cxW + Math.round(expectedHalfW * toWorkX), 0, workW - 1);
    }

    const clampedLeftOut = clamp(
      leftW * toOutX,
      centerOutX - expectedHalfW * maxFactor,
      centerOutX - expectedHalfW * minFactor
    );
    const clampedRightOut = clamp(
      rightW * toOutX,
      centerOutX + expectedHalfW * minFactor,
      centerOutX + expectedHalfW * maxFactor
    );
    return [clampedLeftOut, clampedRightOut];
  };

  // Scan top of real left/right shoulder slopes downwards across a 3-column strip so padded seams never peek out
  const scanShoulderTop = (probeOutX: number, fallbackOutY: number): number => {
    const cxW = clamp(Math.round(probeOutX * toWorkX), 0, workW - 1);
    const offsetW = Math.max(2, Math.round(swOut * 0.045 * toWorkX));
    const startY = clamp(Math.round((fallbackOutY - swOut * 0.36) * toWorkY), 0, workH - 1);
    const endY = clamp(Math.round((fallbackOutY + swOut * 0.28) * toWorkY), startY, workH - 1);
    let highestOutY = fallbackOutY;
    let foundAny = false;
    for (const wxRaw of [cxW - offsetW, cxW, cxW + offsetW]) {
      const wx = clamp(wxRaw, 0, workW - 1);
      for (let wy = startY; wy <= endY; wy++) {
        const clothP = sampleMask(clothesArr, wx, wy);
        const personP = samplePerson(wx, wy);
        if (clothP > 0.32 || personP > 0.5) {
          const hitY = clamp(
            wy * toOutY,
            fallbackOutY - swOut * 0.24,
            fallbackOutY + swOut * 0.2
          );
          if (!foundAny || hitY < highestOutY) {
            highestOutY = hitY;
            foundAny = true;
          }
          break;
        }
      }
    }
    return highestOutY;
  };

  const hipShift = (hipMidOutX - shMidOutX) * 0.7;
  const halfExpected = swOut * 0.54;

  const [shL, shR] = scanRowEdges(shMidOutY + swOut * 0.06, shMidOutX, halfExpected, 0.86, 1.28);
  const [chL, chR] = scanRowEdges(shMidOutY + torsoHOut * 0.2, shMidOutX + hipShift * 0.2, halfExpected, 0.86, 1.24);
  const [midL, midR] = scanRowEdges(shMidOutY + torsoHOut * 0.36, shMidOutX + hipShift * 0.38, halfExpected * 0.96, 0.84, 1.18);
  const [waL, waR] = scanRowEdges(shMidOutY + torsoHOut * 0.66, shMidOutX + hipShift * 0.7, halfExpected * 0.95, 0.82, 1.16);
  const [heL, heR] = scanRowEdges(
    Math.min(outH - 4, shMidOutY + torsoHOut * 0.94),
    shMidOutX + hipShift,
    halfExpected * 0.98,
    0.84,
    1.18
  );

  const shoulderTopLeftY = scanShoulderTop(
    shMidOutX - swOut * 0.36,
    poseOut.leftShoulder.y + yOffsetOutPx - swOut * 0.08
  );
  const shoulderTopRightY = scanShoulderTop(
    shMidOutX + swOut * 0.36,
    poseOut.rightShoulder.y + yOffsetOutPx - swOut * 0.08
  );

  // Measure real neck column & collar base below chin
  const chinYOut = poseOut.chinPoint
    ? poseOut.chinPoint.y + yOffsetOutPx
    : shMidOutY - swOut * 0.28;
  const neckProbeYOut = clamp(
    lerp(chinYOut, shMidOutY, 0.45),
    4,
    outH - 8
  );
  const neckHalfDefault = swOut * 0.19;
  const neckWy = clamp(Math.round(neckProbeYOut * toWorkY), 0, workH - 1);
  const neckCxW = clamp(Math.round(shMidOutX * toWorkX), 0, workW - 1);
  const maxNeckW = Math.max(8, Math.round(swOut * 0.3 * toWorkX));

  let neckLeftW = neckCxW - Math.round(neckHalfDefault * toWorkX);
  for (let dx = 4; dx <= maxNeckW; dx++) {
    const x = neckCxW - dx;
    if (x <= 1 || samplePerson(x, neckWy) < 0.4) {
      neckLeftW = x + 1;
      break;
    }
  }
  let neckRightW = neckCxW + Math.round(neckHalfDefault * toWorkX);
  for (let dx = 4; dx <= maxNeckW; dx++) {
    const x = neckCxW + dx;
    if (x >= workW - 2 || samplePerson(x, neckWy) < 0.4) {
      neckRightW = x - 1;
      break;
    }
  }
  const neckLeftX = clamp(
    neckLeftW * toOutX,
    shMidOutX - swOut * 0.18,
    shMidOutX - swOut * 0.115
  );
  const neckRightX = clamp(
    neckRightW * toOutX,
    shMidOutX + swOut * 0.115,
    shMidOutX + swOut * 0.18
  );

  // Anatomical collarbone anchor: sits at manubrium/clavicle level below chin (~56% from chin to glenohumeral joint center)
  // (never dragged up onto the throat when wearing a turtleneck or down to mid-chest)
  const anatCollarY = clamp(
    lerp(chinYOut, shMidOutY, 0.56),
    chinYOut + swOut * 0.16,
    shMidOutY - swOut * 0.06
  );
  let collarBaseY = anatCollarY;
  let hasHighNeckCloth = false;
  if (!poseOut.facingBack) {
    const highNeckWy = clamp(Math.round((chinYOut + swOut * 0.09) * toWorkY), 0, workH - 1);
    const highClothP = sampleMask(clothesArr, neckCxW, highNeckWy);
    const highSkinP =
      sampleMask(bodySkinArr, neckCxW, highNeckWy) +
      sampleMask(faceSkinArr, neckCxW, highNeckWy);
    const hp = (highNeckWy * workW + neckCxW) * 4;
    const highNeckLuma =
      0.299 * framePixels[hp] +
      0.587 * framePixels[hp + 1] +
      0.114 * framePixels[hp + 2];
    hasHighNeckCloth =
      (highClothP > 0.3 && highClothP > highSkinP * 0.85) || highNeckLuma < 82;

    if (!hasHighNeckCloth) {
      const scanTopWy = clamp(Math.round((anatCollarY - swOut * 0.06) * toWorkY), 0, workH - 1);
      const scanBotWy = clamp(Math.round((shMidOutY + swOut * 0.06) * toWorkY), scanTopWy, workH - 1);
      for (let wy = scanTopWy; wy <= scanBotWy; wy++) {
        const cP = sampleMask(clothesArr, neckCxW, wy);
        const sP = sampleMask(bodySkinArr, neckCxW, wy) + sampleMask(faceSkinArr, neckCxW, wy);
        if (cP > 0.52 && cP > sP) {
          collarBaseY = clamp(
            wy * toOutY,
            chinYOut + swOut * 0.16,
            shMidOutY - swOut * 0.02
          );
          break;
        }
      }
    }
  } else {
    collarBaseY = shMidOutY - swOut * 0.15;
  }

  // Trapezius shoulder-to-neck junction height stays smoothly sloped between shoulder apex and collarbone
  const avgShTopY = (shoulderTopLeftY + shoulderTopRightY) * 0.5;
  const trapLeftY = scanShoulderTop(neckLeftX - swOut * 0.04, collarBaseY - swOut * 0.04);
  const trapRightY = scanShoulderTop(neckRightX + swOut * 0.04, collarBaseY - swOut * 0.04);
  const neckBaseTopY = clamp(
    (trapLeftY + trapRightY) * 0.5,
    Math.max(chinYOut + swOut * 0.145, avgShTopY - swOut * 0.045),
    collarBaseY - swOut * 0.025
  );

  // Sample real webcam photometric lighting, black floor, color cast, and neck/jaw skin tone
  let clothLumaSum = 0;
  let clothCount = 0;
  let leftLumaSum = 0;
  let leftCount = 0;
  let rightLumaSum = 0;
  let rightCount = 0;
  let ambR = 0;
  let ambG = 0;
  let ambB = 0;
  let ambCount = 0;
  let skinR = 0;
  let skinG = 0;
  let skinB = 0;
  let skinCount = 0;
  let jawR = 0;
  let jawG = 0;
  let jawB = 0;
  let jawCount = 0;

  // Track dark-pixel histogram inside person mask to find real webcam shadow black-level floor
  const darkLumaBins = new Uint32Array(64);
  const darkBinR = new Float32Array(64);
  const darkBinG = new Float32Array(64);
  const darkBinB = new Float32Array(64);
  let personPixelCount = 0;

  for (let y = 0; y < workH; y += 2) {
    const my = Math.min(maskH - 1, Math.floor((y / workH) * maskH));
    const rowOff = my * maskW;
    for (let x = 0; x < workW; x += 2) {
      const mx = Math.min(maskW - 1, Math.floor((x / workW) * maskW));
      const mIdx = rowOff + mx;
      const p = (y * workW + x) * 4;
      const r = framePixels[p];
      const g = framePixels[p + 1];
      const b = framePixels[p + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      const personP = bgArr ? 1 - bgArr[mIdx] : clothesArr[mIdx];
      if (personP > 0.45) {
        personPixelCount += 1;
        const bin = clamp(Math.floor(luma / 4), 0, 63);
        darkLumaBins[bin] += 1;
        darkBinR[bin] += r;
        darkBinG[bin] += g;
        darkBinB[bin] += b;

        ambR += r;
        ambG += g;
        ambB += b;
        ambCount += 1;
      }

      if (clothesArr[mIdx] > 0.52) {
        clothLumaSum += luma;
        clothCount += 1;
        if (x < neckCxW) {
          leftLumaSum += luma;
          leftCount += 1;
        } else {
          rightLumaSum += luma;
          rightCount += 1;
        }
      }

      const bSkin = bodySkinArr ? bodySkinArr[mIdx] : 0;
      const fSkin = faceSkinArr ? faceSkinArr[mIdx] : 0;
      const cProb = clothesArr[mIdx];
      const outY = y * toOutY;
      // Only treat neck samples as valid skin when actually bright/warm skin (not misclassified dark turtleneck)
      if (
        !hasHighNeckCloth &&
        bSkin > 0.68 &&
        cProb < 0.15 &&
        luma > 88 &&
        r > b + 6 &&
        Math.abs(x - neckCxW) < maxNeckW * 1.1 &&
        outY >= chinYOut + swOut * 0.02 &&
        outY <= collarBaseY
      ) {
        skinR += r;
        skinG += g;
        skinB += b;
        skinCount += 1;
      } else if (
        fSkin > 0.68 &&
        luma > 82 &&
        r > b + 6 &&
        Math.abs(x - neckCxW) < maxNeckW * 1.35 &&
        outY >= chinYOut - swOut * 0.34 &&
        outY <= chinYOut - swOut * 0.03
      ) {
        jawR += r;
        jawG += g;
        jawB += b;
        jawCount += 1;
      }
    }
  }

  // Find 5th-percentile dark pixel tone inside person silhouette (real webcam black floor)
  let blackFloorR = 24;
  let blackFloorG = 25;
  let blackFloorB = 28;
  if (personPixelCount > 40) {
    const targetRank = Math.max(2, Math.floor(personPixelCount * 0.05));
    let acc = 0;
    for (let bin = 0; bin < 64; bin++) {
      acc += darkLumaBins[bin];
      if (acc >= targetRank && darkLumaBins[bin] > 0) {
        const cnt = darkLumaBins[bin];
        blackFloorR = clamp(darkBinR[bin] / cnt, 10, 56);
        blackFloorG = clamp(darkBinG[bin] / cnt, 10, 56);
        blackFloorB = clamp(darkBinB[bin] / cnt, 10, 60);
        break;
      }
    }
  }

  const refClothLuma =
    clothCount > 25 ? clamp(clothLumaSum / clothCount, 48, 225) : 145;
  const leftAvg = leftCount > 12 ? leftLumaSum / leftCount : refClothLuma;
  const rightAvg = rightCount > 12 ? rightLumaSum / rightCount : refClothLuma;
  const leftLumaRatio = clamp(leftAvg / Math.max(30, refClothLuma), 0.72, 1.28);
  const rightLumaRatio = clamp(rightAvg / Math.max(30, refClothLuma), 0.72, 1.28);

  const avgAmbR = ambCount > 20 ? ambR / ambCount : 185;
  const avgAmbG = ambCount > 20 ? ambG / ambCount : 185;
  const avgAmbB = ambCount > 20 ? ambB / ambCount : 185;
  const ambMax = Math.max(1, avgAmbR, avgAmbG, avgAmbB);

  const hasNeckSkin = skinCount > 12 || jawCount > 8;
  // Use warm lower-face jaw skin (shaded 0.90x for under-chin neck depth) whenever turtleneck hides neck
  const neckSkinR =
    skinCount > 12
      ? skinR / skinCount
      : jawCount > 8
        ? (jawR / jawCount) * 0.91
        : 174;
  const neckSkinG =
    skinCount > 12
      ? skinG / skinCount
      : jawCount > 8
        ? (jawG / jawCount) * 0.89
        : 136;
  const neckSkinB =
    skinCount > 12
      ? skinB / skinCount
      : jawCount > 8
        ? (jawB / jawCount) * 0.88
        : 118;

  const rawLighting: CameraLightingProfile = {
    refClothLuma,
    blackFloorR,
    blackFloorG,
    blackFloorB,
    ambientR: (avgAmbR / ambMax) * 255,
    ambientG: (avgAmbG / ambMax) * 255,
    ambientB: (avgAmbB / ambMax) * 255,
    leftLumaRatio,
    rightLumaRatio,
    neckSkinR,
    neckSkinG,
    neckSkinB,
    hasNeckSkin,
  };

  if (!prev) {
    return {
      shoulderLeftX: shL,
      shoulderRightX: shR,
      chestLeftX: chL,
      chestRightX: chR,
      midLeftX: midL,
      midRightX: midR,
      waistLeftX: waL,
      waistRightX: waR,
      hemLeftX: heL,
      hemRightX: heR,
      shoulderTopLeftY,
      shoulderTopRightY,
      neckBaseTopY,
      neckLeftX,
      neckRightX,
      collarBaseY,
      hasHighNeckCloth,
      lighting: rawLighting,
    };
  }

  // Responsive geometry tracking (0.72) keeps contour locked without trailing lag during movement
  const aGeo = 0.72;
  const aLit = 0.28;
  return {
    shoulderLeftX: lerp(prev.shoulderLeftX, shL, aGeo),
    shoulderRightX: lerp(prev.shoulderRightX, shR, aGeo),
    chestLeftX: lerp(prev.chestLeftX, chL, aGeo),
    chestRightX: lerp(prev.chestRightX, chR, aGeo),
    midLeftX: lerp(prev.midLeftX, midL, aGeo),
    midRightX: lerp(prev.midRightX, midR, aGeo),
    waistLeftX: lerp(prev.waistLeftX, waL, aGeo),
    waistRightX: lerp(prev.waistRightX, waR, aGeo),
    hemLeftX: lerp(prev.hemLeftX, heL, aGeo),
    hemRightX: lerp(prev.hemRightX, heR, aGeo),
    shoulderTopLeftY: lerp(prev.shoulderTopLeftY, shoulderTopLeftY, aGeo),
    shoulderTopRightY: lerp(prev.shoulderTopRightY, shoulderTopRightY, aGeo),
    neckBaseTopY: lerp(prev.neckBaseTopY, neckBaseTopY, aGeo),
    neckLeftX: lerp(prev.neckLeftX, neckLeftX, aGeo),
    neckRightX: lerp(prev.neckRightX, neckRightX, aGeo),
    collarBaseY: lerp(prev.collarBaseY, collarBaseY, aGeo),
    hasHighNeckCloth,
    lighting: {
      refClothLuma: lerp(prev.lighting.refClothLuma, rawLighting.refClothLuma, aLit),
      blackFloorR: lerp(prev.lighting.blackFloorR, rawLighting.blackFloorR, aLit),
      blackFloorG: lerp(prev.lighting.blackFloorG, rawLighting.blackFloorG, aLit),
      blackFloorB: lerp(prev.lighting.blackFloorB, rawLighting.blackFloorB, aLit),
      ambientR: lerp(prev.lighting.ambientR, rawLighting.ambientR, aLit),
      ambientG: lerp(prev.lighting.ambientG, rawLighting.ambientG, aLit),
      ambientB: lerp(prev.lighting.ambientB, rawLighting.ambientB, aLit),
      leftLumaRatio: lerp(prev.lighting.leftLumaRatio, rawLighting.leftLumaRatio, aLit),
      rightLumaRatio: lerp(prev.lighting.rightLumaRatio, rawLighting.rightLumaRatio, aLit),
      neckSkinR: lerp(prev.lighting.neckSkinR, rawLighting.neckSkinR, aLit),
      neckSkinG: lerp(prev.lighting.neckSkinG, rawLighting.neckSkinG, aLit),
      neckSkinB: lerp(prev.lighting.neckSkinB, rawLighting.neckSkinB, aLit),
      hasNeckSkin: rawLighting.hasNeckSkin || prev.lighting.hasNeckSkin,
    },
  };
}
