import type { GarmentType } from '../types/product';

const TEXTURE_SIZE = 1024;
const textureCache = new Map<string, HTMLCanvasElement>();

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return { r: 24, g: 24, b: 27 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbStr(r: number, g: number, b: number, a = 1): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return a >= 1 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a})`;
}

function shiftColor(
  rgb: { r: number; g: number; b: number },
  delta: number
): { r: number; g: number; b: number } {
  return {
    r: Math.max(0, Math.min(255, rgb.r + delta)),
    g: Math.max(0, Math.min(255, rgb.g + delta)),
    b: Math.max(0, Math.min(255, rgb.b + delta)),
  };
}

function getWeavePattern(): CanvasPattern | null {
  const tile = document.createElement('canvas');
  tile.width = 16;
  tile.height = 16;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  for (let y = 0; y < 16; y += 2) {
    for (let x = 0; x < 16; x += 2) {
      const v = (x + y) % 4 === 0 ? 255 : 0;
      tctx.fillStyle = `rgba(${v},${v},${v},0.032)`;
      tctx.fillRect(x, y, 1, 1);
    }
  }
  return tctx.createPattern(tile, 'repeat');
}

function traceGarmentSilhouette(
  ctx: CanvasRenderingContext2D,
  type: GarmentType,
  S: number
) {
  ctx.beginPath();

  if (type === 'tshirt' || type === 'polo') {
    // Collarbone front anchor is at (0.50*S, 0.16*S)
    ctx.moveTo(0.36 * S, 0.11 * S);
    if (type === 'tshirt') {
      ctx.quadraticCurveTo(0.5 * S, 0.21 * S, 0.64 * S, 0.11 * S);
    } else {
      ctx.quadraticCurveTo(0.5 * S, 0.17 * S, 0.64 * S, 0.11 * S);
    }
    // Right shoulder slope
    ctx.quadraticCurveTo(0.75 * S, 0.125 * S, 0.81 * S, 0.17 * S);
    // Right short sleeve outer & cuff
    ctx.quadraticCurveTo(0.91 * S, 0.27 * S, 0.96 * S, 0.4 * S);
    ctx.quadraticCurveTo(0.87 * S, 0.47 * S, 0.78 * S, 0.49 * S);
    // Right underarm
    ctx.quadraticCurveTo(0.74 * S, 0.42 * S, 0.725 * S, 0.4 * S);
    // Right torso side tapering gently then straight to hem
    ctx.bezierCurveTo(
      0.715 * S,
      0.56 * S,
      0.725 * S,
      0.78 * S,
      0.735 * S,
      0.955 * S
    );
    // Bottom hem curve
    ctx.quadraticCurveTo(0.5 * S, 0.975 * S, 0.265 * S, 0.955 * S);
    // Left torso side
    ctx.bezierCurveTo(
      0.275 * S,
      0.78 * S,
      0.285 * S,
      0.56 * S,
      0.275 * S,
      0.4 * S
    );
    // Left underarm
    ctx.quadraticCurveTo(0.26 * S, 0.42 * S, 0.22 * S, 0.49 * S);
    // Left short sleeve cuff & outer
    ctx.quadraticCurveTo(0.13 * S, 0.47 * S, 0.04 * S, 0.4 * S);
    ctx.quadraticCurveTo(0.09 * S, 0.27 * S, 0.19 * S, 0.17 * S);
    // Left shoulder slope
    ctx.quadraticCurveTo(0.25 * S, 0.125 * S, 0.36 * S, 0.11 * S);
    ctx.closePath();
    return;
  }

  // Hoodie & Jacket: full-length sleeves + structured torso
  ctx.moveTo(0.355 * S, 0.105 * S);
  ctx.quadraticCurveTo(0.5 * S, 0.17 * S, 0.645 * S, 0.105 * S);
  // Right shoulder
  ctx.quadraticCurveTo(0.76 * S, 0.125 * S, 0.825 * S, 0.18 * S);
  // Right long sleeve outer
  ctx.bezierCurveTo(
    0.9 * S,
    0.34 * S,
    0.945 * S,
    0.58 * S,
    0.955 * S,
    0.8 * S
  );
  // Right sleeve cuff
  ctx.quadraticCurveTo(0.9 * S, 0.835 * S, 0.84 * S, 0.82 * S);
  // Right inner sleeve
  ctx.bezierCurveTo(
    0.815 * S,
    0.65 * S,
    0.78 * S,
    0.5 * S,
    0.735 * S,
    0.42 * S
  );
  // Right torso side
  ctx.bezierCurveTo(
    0.725 * S,
    0.6 * S,
    0.735 * S,
    0.78 * S,
    0.745 * S,
    0.955 * S
  );
  // Hem
  ctx.quadraticCurveTo(0.5 * S, 0.975 * S, 0.255 * S, 0.955 * S);
  // Left torso side
  ctx.bezierCurveTo(
    0.265 * S,
    0.78 * S,
    0.275 * S,
    0.6 * S,
    0.265 * S,
    0.42 * S
  );
  // Left inner sleeve
  ctx.bezierCurveTo(
    0.22 * S,
    0.5 * S,
    0.185 * S,
    0.65 * S,
    0.16 * S,
    0.82 * S
  );
  // Left sleeve cuff
  ctx.quadraticCurveTo(0.1 * S, 0.835 * S, 0.045 * S, 0.8 * S);
  // Left long sleeve outer
  ctx.bezierCurveTo(
    0.055 * S,
    0.58 * S,
    0.1 * S,
    0.34 * S,
    0.175 * S,
    0.18 * S
  );
  // Left shoulder
  ctx.quadraticCurveTo(0.24 * S, 0.125 * S, 0.355 * S, 0.105 * S);
  ctx.closePath();
}

function drawNeckAndCollarDetails(
  ctx: CanvasRenderingContext2D,
  type: GarmentType,
  rgb: { r: number; g: number; b: number },
  isDark: boolean,
  S: number
) {
  const darker = shiftColor(rgb, isDark ? 16 : -26);
  const deeper = shiftColor(rgb, isDark ? -12 : -44);
  const stitch = isDark ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.22)';

  if (type === 'tshirt') {
    // Back inside neckband crescent (visible behind transparent front opening)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0.36 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.078 * S, 0.64 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.215 * S, 0.36 * S, 0.11 * S);
    ctx.closePath();
    ctx.fillStyle = rgbStr(deeper.r, deeper.g, deeper.b, 0.92);
    ctx.fill();
    ctx.restore();

    // Ribbed crew neck collar border
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0.355 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.225 * S, 0.645 * S, 0.11 * S);
    ctx.strokeStyle = rgbStr(darker.r, darker.g, darker.b);
    ctx.lineWidth = 0.022 * S;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Collar rib stitching
    ctx.beginPath();
    ctx.moveTo(0.35 * S, 0.125 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.242 * S, 0.65 * S, 0.125 * S);
    ctx.strokeStyle = stitch;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.restore();
  } else if (type === 'polo' || type === 'shirt') {
    // Recessed inner collar
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0.36 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.085 * S, 0.64 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.195 * S, 0.36 * S, 0.11 * S);
    ctx.closePath();
    ctx.fillStyle = rgbStr(deeper.r, deeper.g, deeper.b);
    ctx.fill();
    ctx.restore();

    // Center placket
    ctx.save();
    ctx.fillStyle = rgbStr(darker.r, darker.g, darker.b, 0.92);
    ctx.beginPath();
    ctx.roundRect(0.478 * S, 0.165 * S, 0.044 * S, 0.2 * S, 6);
    ctx.fill();
    ctx.strokeStyle = stitch;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Two realistic buttons
    for (const by of [0.22 * S, 0.3 * S]) {
      ctx.beginPath();
      ctx.arc(0.5 * S, by, 0.011 * S, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? '#E2E8F0' : '#1E293B';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();

    // Folded polo collar flaps with drop shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;

    const flapCol = shiftColor(rgb, isDark ? 18 : -10);
    ctx.fillStyle = rgbStr(flapCol.r, flapCol.g, flapCol.b);
    // Left flap
    ctx.beginPath();
    ctx.moveTo(0.355 * S, 0.105 * S);
    ctx.lineTo(0.48 * S, 0.165 * S);
    ctx.lineTo(0.43 * S, 0.235 * S);
    ctx.lineTo(0.325 * S, 0.155 * S);
    ctx.closePath();
    ctx.fill();

    // Right flap
    ctx.beginPath();
    ctx.moveTo(0.645 * S, 0.105 * S);
    ctx.lineTo(0.52 * S, 0.165 * S);
    ctx.lineTo(0.57 * S, 0.235 * S);
    ctx.lineTo(0.675 * S, 0.155 * S);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else if (type === 'hoodie') {
    // Hood collar wrap behind & around neck opening
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 5;

    ctx.beginPath();
    ctx.moveTo(0.345 * S, 0.115 * S);
    ctx.bezierCurveTo(0.33 * S, 0.02 * S, 0.67 * S, 0.02 * S, 0.655 * S, 0.115 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.215 * S, 0.345 * S, 0.115 * S);
    ctx.closePath();
    ctx.fillStyle = rgbStr(darker.r, darker.g, darker.b);
    ctx.fill();
    ctx.restore();

    // Inner hood shadow recess
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0.5 * S, 0.115 * S, 0.125 * S, 0.055 * S, 0, 0, Math.PI * 2);
    ctx.fillStyle = rgbStr(deeper.r, deeper.g, deeper.b);
    ctx.fill();
    ctx.restore();

    // Drawstrings + eyelets
    ctx.save();
    for (const ex of [0.455 * S, 0.545 * S]) {
      ctx.beginPath();
      ctx.arc(ex, 0.195 * S, 0.008 * S, 0, Math.PI * 2);
      ctx.fillStyle = '#94A3B8';
      ctx.fill();
    }
    ctx.strokeStyle = isDark ? '#E2E8F0' : '#F8FAFC';
    ctx.lineWidth = 0.011 * S;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0.455 * S, 0.195 * S);
    ctx.quadraticCurveTo(0.448 * S, 0.29 * S, 0.458 * S, 0.36 * S);
    ctx.moveTo(0.545 * S, 0.195 * S);
    ctx.quadraticCurveTo(0.552 * S, 0.29 * S, 0.542 * S, 0.36 * S);
    ctx.stroke();

    // Kangaroo pocket
    ctx.beginPath();
    ctx.moveTo(0.35 * S, 0.64 * S);
    ctx.lineTo(0.65 * S, 0.64 * S);
    ctx.lineTo(0.695 * S, 0.875 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.89 * S, 0.305 * S, 0.875 * S);
    ctx.closePath();
    ctx.fillStyle = rgbStr(darker.r, darker.g, darker.b, 0.65);
    ctx.fill();
    ctx.strokeStyle = stitch;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  } else if (type === 'jacket') {
    // Bomber stand-up ribbed collar
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0.355 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.055 * S, 0.645 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.62 * S, 0.185 * S, 0.5 * S, 0.19 * S);
    ctx.quadraticCurveTo(0.38 * S, 0.185 * S, 0.355 * S, 0.11 * S);
    ctx.closePath();
    ctx.fillStyle = rgbStr(darker.r, darker.g, darker.b);
    ctx.fill();
    ctx.strokeStyle = stitch;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Metallic center zipper track & pull tab
    ctx.save();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 0.014 * S;
    ctx.beginPath();
    ctx.moveTo(0.5 * S, 0.185 * S);
    ctx.lineTo(0.5 * S, 0.955 * S);
    ctx.stroke();

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 3;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0.5 * S, 0.185 * S);
    ctx.lineTo(0.5 * S, 0.955 * S);
    ctx.stroke();
    ctx.setLineDash([]);

    // Zipper pull
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.roundRect(0.49 * S, 0.2 * S, 0.02 * S, 0.036 * S, 4);
    ctx.fill();

    // Angled side welt pockets
    ctx.strokeStyle = rgbStr(deeper.r, deeper.g, deeper.b, 0.95);
    ctx.lineWidth = 0.018 * S;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0.33 * S, 0.64 * S);
    ctx.lineTo(0.41 * S, 0.79 * S);
    ctx.moveTo(0.67 * S, 0.64 * S);
    ctx.lineTo(0.59 * S, 0.79 * S);
    ctx.stroke();
    ctx.restore();
  }

  // Ribbed hem & cuffs for hoodie and jacket
  if (type === 'hoodie' || type === 'jacket') {
    ctx.save();
    ctx.fillStyle = rgbStr(darker.r, darker.g, darker.b, 0.72);
    ctx.fillRect(0.258 * S, 0.905 * S, 0.484 * S, 0.062 * S);
    ctx.strokeStyle = stitch;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0.26 * S, 0.905 * S);
    ctx.lineTo(0.74 * S, 0.905 * S);
    ctx.stroke();
    ctx.restore();
  }
}

export function getGarmentTextureCanvas(
  type: GarmentType,
  colorHex: string
): HTMLCanvasElement {
  const key = `${type}:${colorHex.toLowerCase()}`;
  const cached = textureCache.get(key);
  if (cached) return cached;

  const S = TEXTURE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const rgb = hexToRgb(colorHex);
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  const isDark = luminance < 0.3;

  // 1. Base garment silhouette
  ctx.save();
  traceGarmentSilhouette(ctx, type, S);
  ctx.clip();

  // Base fill (lift ultra-dark colors slightly so folds/seams remain visible)
  const baseRgb = isDark ? shiftColor(rgb, 10) : rgb;
  ctx.fillStyle = rgbStr(baseRgb.r, baseRgb.g, baseRgb.b);
  ctx.fillRect(0, 0, S, S);

  // 2. Cylindrical torso & chest lighting for 3D body volume
  const torsoGrad = ctx.createLinearGradient(0.2 * S, 0, 0.8 * S, 0);
  torsoGrad.addColorStop(0, 'rgba(0,0,0,0.34)');
  torsoGrad.addColorStop(0.24, 'rgba(255,255,255,0.08)');
  torsoGrad.addColorStop(0.46, isDark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.22)');
  torsoGrad.addColorStop(0.72, 'rgba(0,0,0,0.06)');
  torsoGrad.addColorStop(1, 'rgba(0,0,0,0.36)');
  ctx.fillStyle = torsoGrad;
  ctx.fillRect(0, 0, S, S);

  // Vertical chest-to-hem gradient
  const vertGrad = ctx.createLinearGradient(0, 0.1 * S, 0, 0.96 * S);
  vertGrad.addColorStop(0, 'rgba(255,255,255,0.10)');
  vertGrad.addColorStop(0.38, 'rgba(255,255,255,0.02)');
  vertGrad.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = vertGrad;
  ctx.fillRect(0, 0, S, S);

  // 3. Soft fabric drape fold highlights/shadows
  const foldPositions = [0.36, 0.44, 0.57, 0.65];
  for (let i = 0; i < foldPositions.length; i++) {
    const fx = foldPositions[i] * S;
    const fg = ctx.createLinearGradient(fx - 0.03 * S, 0.35 * S, fx + 0.03 * S, 0.92 * S);
    fg.addColorStop(0, 'rgba(0,0,0,0)');
    fg.addColorStop(0.5, i % 2 === 0 ? 'rgba(0,0,0,0.11)' : 'rgba(255,255,255,0.07)');
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fg;
    ctx.fillRect(fx - 0.035 * S, 0.32 * S, 0.07 * S, 0.64 * S);
  }

  // 4. Armhole / shoulder seam shading
  const seamStroke = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.18)';
  ctx.strokeStyle = seamStroke;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0.205 * S, 0.185 * S);
  ctx.quadraticCurveTo(0.285 * S, 0.29 * S, 0.275 * S, 0.4 * S);
  ctx.moveTo(0.795 * S, 0.185 * S);
  ctx.quadraticCurveTo(0.715 * S, 0.29 * S, 0.725 * S, 0.4 * S);
  ctx.stroke();

  // 5. Micro fabric weave pattern
  const weave = getWeavePattern();
  if (weave) {
    ctx.fillStyle = weave;
    ctx.fillRect(0, 0, S, S);
  }

  ctx.restore();

  // 6. Outer crisp silhouette edge
  ctx.save();
  traceGarmentSilhouette(ctx, type, S);
  ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.28)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // 7. Collar, hood, placket, pocket, zipper, hem details (unclipped for 3D collar/hood shapes)
  drawNeckAndCollarDetails(ctx, type, baseRgb, isDark, S);

  // 8. Cut out realistic front neck opening so user's neck/chin shows naturally
  if (type === 'tshirt' || type === 'polo') {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.moveTo(0.39 * S, 0.04 * S);
    ctx.lineTo(0.61 * S, 0.04 * S);
    ctx.lineTo(0.61 * S, 0.11 * S);
    ctx.quadraticCurveTo(0.5 * S, 0.19 * S, 0.39 * S, 0.11 * S);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else if (type === 'hoodie' || type === 'jacket') {
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.ellipse(0.5 * S, 0.08 * S, 0.11 * S, 0.065 * S, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  textureCache.set(key, canvas);
  return canvas;
}
