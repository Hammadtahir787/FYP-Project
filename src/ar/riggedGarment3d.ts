import * as THREE from 'three';
import type { GarmentType, SleeveType } from '../types/product';
import { computeSleeveTargets } from './garmentFitting';
import { getGarmentDominantFabricRgb } from './garmentPhotoAssets';
import type { TrackedPose } from './poseTracker';

const bumpTexCache = new Map<GarmentType, THREE.CanvasTexture>();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getFabricBumpTexture(type: GarmentType): THREE.CanvasTexture {
  const existing = bumpTexCache.get(type);
  if (existing) return existing;

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let val = 128;
      if (type === 'polo') {
        // Fine diamond piqué knit micro-mesh
        const a = Math.sin(((x + y) / 4.0) * Math.PI);
        const b = Math.sin(((x - y) / 4.0) * Math.PI);
        const waffle = (a * b + 1) * 0.5;
        val = 88 + waffle * 100;
      } else if (type === 'tshirt') {
        // Soft jersey cotton vertical rib
        const rib = Math.sin((x / 3.0) * Math.PI * 2) * 0.5 + 0.5;
        const weft = Math.sin((y / 4.5) * Math.PI * 2) * 0.5 + 0.5;
        val = 104 + rib * 30 + weft * 18;
      } else if (type === 'shirt') {
        // Crisp poplin / oxford cotton cross-weave
        const warp = Math.sin((x / 2.5) * Math.PI * 2) * 0.5 + 0.5;
        const weft = Math.sin((y / 2.5) * Math.PI * 2) * 0.5 + 0.5;
        val = 112 + (warp * 0.55 + weft * 0.45) * 28;
      } else if (type === 'hoodie') {
        // Brushed heavyweight fleece
        const n =
          Math.sin(x * 0.45 + Math.cos(y * 0.35) * 2.0) * 0.5 +
          Math.sin(y * 0.8 + x * 0.25) * 0.25 +
          Math.sin((x + y) * 1.4) * 0.25;
        val = 128 + n * 48;
      } else {
        // Diagonal nylon twill weave
        const twill = Math.sin(((x + y * 0.55) / 3.5) * Math.PI * 2) * 0.5 + 0.5;
        val = 110 + twill * 36;
      }

      const v = clamp(Math.round(val), 0, 255);
      const p = (y * size + x) * 4;
      d[p] = v;
      d[p + 1] = v;
      d[p + 2] = v;
      d[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(type === 'polo' ? 14 : 10, type === 'polo' ? 14 : 10);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  bumpTexCache.set(type, tex);
  return tex;
}

function getMaterialParams(type: GarmentType): {
  roughness: number;
  metalness: number;
  bumpScale: number;
} {
  switch (type) {
    case 'polo':
      return { roughness: 0.86, metalness: 0.02, bumpScale: 0.014 };
    case 'shirt':
      return { roughness: 0.82, metalness: 0.02, bumpScale: 0.009 };
    case 'hoodie':
      return { roughness: 0.93, metalness: 0.01, bumpScale: 0.018 };
    case 'jacket':
      return { roughness: 0.5, metalness: 0.1, bumpScale: 0.008 };
    default:
      return { roughness: 0.88, metalness: 0.02, bumpScale: 0.011 };
  }
}

/**
 * Builds a closed 360° lofted anatomical torso mesh with a hollow elliptical neck opening
 * at y = 0 (subtle front scoop), sculpted shoulders, chest depth, gentle waist taper, and hem.
 */
function buildAnatomicalTorsoGeometry(type: GarmentType): THREE.BufferGeometry {
  const rings = 18;
  const segs = 36;
  const totalVerts = (rings + 1) * (segs + 1);
  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices: number[] = [];

  const torsoHeight = 0.78;
  const neckScoop = type === 'tshirt' ? 0.068 : type === 'polo' ? 0.052 : 0.032;

  for (let r = 0; r <= rings; r++) {
    const t = r / rings; // 0 = collar opening / shoulder top, 1 = bottom hem

    // Smooth cross-section radii across shoulder -> chest -> ribcage -> waist -> hem
    let rx: number;
    let rz: number;
    let baseY: number;

    if (t < 0.16) {
      // Raised shoulder slope covering full trapezius & deltoid top
      const u = t / 0.16;
      const e = Math.sin(u * Math.PI * 0.5);
      rx = 0.105 + (0.285 - 0.105) * e;
      rz = 0.095 + (0.152 - 0.095) * e;
      baseY = 0.075 * (1 - u) - 0.02 * u;
    } else if (t < 0.42) {
      // Broad upper chest / pectorals
      const u = (t - 0.16) / 0.26;
      rx = 0.285 - 0.04 * u;
      rz = 0.152 + 0.014 * Math.sin(u * Math.PI);
      baseY = -0.02 - 0.23 * u;
    } else if (t < 0.78) {
      // Natural waist taper
      const u = (t - 0.42) / 0.36;
      rx = 0.245 - 0.025 * Math.sin(u * Math.PI * 0.85);
      rz = 0.152 - 0.018 * u;
      baseY = -0.25 - 0.32 * u;
    } else {
      // Slight hem flare/relaxation
      const u = (t - 0.78) / 0.22;
      rx = 0.224 + 0.012 * u;
      rz = 0.134 + 0.008 * u;
      baseY = -0.57 - (torsoHeight - 0.57) * u;
    }

    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const theta = u * Math.PI * 2; // 0 = +Z front center, PI/2 = +X right, PI = -Z back
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      // Gentle front-chest forward bias & subtle natural vertical fabric drape ripples
      const frontBias = cosT > 0 ? cosT * 0.015 * Math.sin(Math.min(1, t * 2.2) * Math.PI) : 0;
      const drape =
        t > 0.22
          ? Math.sin(theta * 5.0 + t * 4.5) * 0.004 * ((t - 0.22) / 0.78) +
            Math.cos(theta * 3.0 - t * 3.0) * 0.003 * ((t - 0.22) / 0.78)
          : 0;

      // Hollow neck scoop strictly at front top opening (cosT > 0, t close to 0)
      const scoopW = Math.max(0, 1 - t / 0.22);
      const scoop = cosT > 0 ? Math.pow(cosT, 1.8) * neckScoop * scoopW * scoopW : 0;

      // Subtle shoulder drop curve across top seam
      const shoulderCurve =
        t < 0.22 ? Math.abs(sinT) * 0.022 * (1 - Math.abs(t - 0.1) / 0.12) : 0;

      const x = sinT * (rx + drape);
      const z = cosT * (rz + drape * 0.7) + frontBias;
      const y = baseY - scoop - Math.max(0, shoulderCurve);

      const idx = r * (segs + 1) + s;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = t;
    }
  }

  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * (segs + 1) + s;
      const b = a + segs + 1;
      const c = b + 1;
      const d = a + 1;
      // Outward winding (+Z front normals)
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.userData.restPositions = new Float32Array(positions);
  return geom;
}

/**
 * Builds a closed ribbed neckline collar ring following the elliptical neck opening.
 */
function buildCollarRingGeometry(
  rx: number,
  rz: number,
  tubeThickness: number,
  tubeHeight: number,
  neckScoop: number,
  yTop = 0.045
): THREE.BufferGeometry {
  const segs = 36;
  const profileSegs = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s <= segs; s++) {
    const u = s / segs;
    const theta = u * Math.PI * 2;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const scoop = cosT > 0 ? Math.pow(cosT, 1.8) * neckScoop : 0;

    const cx = sinT * rx;
    const cz = cosT * rz;
    const cy = yTop - scoop;

    const outX = sinT;
    const outZ = cosT;

    for (let p = 0; p <= profileSegs; p++) {
      const v = p / profileSegs;
      const phi = v * Math.PI * 2;
      const radial = Math.cos(phi) * tubeThickness;
      const vertical = Math.sin(phi) * (tubeHeight * 0.5);

      positions.push(cx + outX * radial, cy + vertical, cz + outZ * radial);
      uvs.push(u, v);
    }
  }

  const stride = profileSegs + 1;
  for (let s = 0; s < segs; s++) {
    for (let p = 0; p < profileSegs; p++) {
      const a = s * stride + p;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds sculpted 3D folded spread polo collar flaps curving cleanly around the neckband.
 */
function buildPoloCollarFlapGeometry(side: -1 | 1): THREE.BufferGeometry {
  const segsU = 18;
  const segsV = 5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const startTheta = side === -1 ? -0.2 : 0.2;
  const endTheta = side === -1 ? -Math.PI + 0.05 : Math.PI - 0.05;

  for (let i = 0; i <= segsU; i++) {
    const u = i / segsU; // 0 = front point near placket, 1 = back center
    const theta = startTheta + (endTheta - startTheta) * u;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const scoop = cosT > 0 ? Math.pow(cosT, 1.8) * 0.05 : 0;

    // Collar fold widens gently toward the front pointed tips
    const flapLen = 0.056 + (1 - Math.abs(u - 0.15)) * 0.018;
    const topX = sinT * 0.106;
    const topZ = cosT * 0.097;
    const topY = 0.106 - scoop;

    for (let j = 0; j <= segsV; j++) {
      const v = j / segsV; // 0 = folded ridge, 1 = outer tip resting on chest/shoulders
      const flare = Math.sin(v * Math.PI * 0.5);
      const outR = 0.032 * flare + (u < 0.25 ? (0.25 - u) * 0.04 * flare : 0);
      const drop = flapLen * v + (u < 0.25 ? (0.25 - u) * 0.025 * v : 0);

      positions.push(
        topX + sinT * outR,
        topY - drop,
        topZ + cosT * outR
      );
      uvs.push(u, v);
    }
  }

  const stride = segsV + 1;
  for (let i = 0; i < segsU; i++) {
    for (let j = 0; j < segsV; j++) {
      const a = i * stride + j;
      const b = a + stride;
      const c = b + 1;
      const d = a + 1;
      if (side === 1) {
        indices.push(a, b, d);
        indices.push(b, c, d);
      } else {
        indices.push(a, d, b);
        indices.push(b, d, c);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Builds a closed 3D tubular sleeve mesh (12 rings x 18 segments) + ribbed cuff ring metadata.
 */
interface SleeveRig {
  side: -1 | 1;
  mesh: THREE.Mesh;
  cuffMesh: THREE.Mesh;
  occluderMesh: THREE.Mesh;
  rings: number;
  segs: number;
  shoulderOrigin: THREE.Vector3;
}

function createSleeveRig(
  side: -1 | 1,
  mat: THREE.MeshStandardMaterial,
  cuffMat: THREE.MeshStandardMaterial,
  occluderMat: THREE.MeshBasicMaterial
): SleeveRig {
  const rings = 12;
  const segs = 18;
  const totalVerts = (rings + 1) * (segs + 1);
  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    for (let s = 0; s <= segs; s++) {
      const idx = r * (segs + 1) + s;
      uvs[idx * 2] = s / segs;
      uvs[idx * 2 + 1] = r / rings;
    }
  }

  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * (segs + 1) + s;
      const b = a + segs + 1;
      const c = b + 1;
      const d = a + 1;
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);

  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;

  const cuffGeom = new THREE.TorusGeometry(0.088, 0.014, 8, 22);
  const cuffMesh = new THREE.Mesh(cuffGeom, cuffMat);
  cuffMesh.renderOrder = 1;

  // Invisible 3D inner arm occluder cylinder writes to depth buffer ONLY (renderOrder: -1)
  // so the inside-back rim of the tubular sleeve cuff is occluded behind the user's real arm.
  const occGeom = new THREE.CylinderGeometry(0.072, 0.068, 0.56, 16, 1, false);
  occGeom.translate(0, -0.28, 0);
  const occluderMesh = new THREE.Mesh(occGeom, occluderMat);
  occluderMesh.renderOrder = -1;

  const rig: SleeveRig = {
    side,
    mesh,
    cuffMesh,
    occluderMesh,
    rings,
    segs,
    shoulderOrigin: new THREE.Vector3(side * 0.245, -0.055, -0.005),
  };

  // Seed default resting pose geometry
  const defaultElbow = new THREE.Vector3(side * 0.34, -0.34, 0.0);
  const defaultEnd = new THREE.Vector3(side * 0.34, -0.34, 0.0);
  skinSleeveRig(rig, rig.shoulderOrigin, defaultElbow, defaultEnd, 'half');
  return rig;
}

const _tangent = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _binormal = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _altUp = new THREE.Vector3(0, 0, 1);
const _pCenter = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _negY = new THREE.Vector3(0, -1, 0);

function skinSleeveRig(
  rig: SleeveRig,
  start: THREE.Vector3,
  elbow: THREE.Vector3,
  end: THREE.Vector3,
  sleeveType: SleeveType
): void {
  const geom = rig.mesh.geometry as THREE.BufferGeometry;
  const posAttr = geom.attributes.position as THREE.BufferAttribute;
  const arr = posAttr.array as Float32Array;
  const { rings, segs } = rig;

  const startRadius = 0.132;
  const endRadius = sleeveType === 'half' ? 0.086 : 0.058;
  const midRadius = sleeveType === 'half' ? 0.104 : 0.084;

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;

    // Smooth quadratic Bezier bone curve for full sleeves; straight tube for half sleeves
    if (sleeveType === 'full') {
      const omt = 1 - t;
      _pCenter.set(
        omt * omt * start.x + 2 * omt * t * elbow.x + t * t * end.x,
        omt * omt * start.y + 2 * omt * t * elbow.y + t * t * end.y,
        omt * omt * start.z + 2 * omt * t * elbow.z + t * t * end.z
      );
      _tangent.set(
        2 * omt * (elbow.x - start.x) + 2 * t * (end.x - elbow.x),
        2 * omt * (elbow.y - start.y) + 2 * t * (end.y - elbow.y),
        2 * omt * (elbow.z - start.z) + 2 * t * (end.z - elbow.z)
      );
    } else {
      _pCenter.lerpVectors(start, end, t);
      _tangent.subVectors(end, start);
    }

    if (_tangent.lengthSq() < 1e-6) {
      _tangent.set(rig.side * 0.4, -0.9, 0);
    }
    _tangent.normalize();

    const refUp = Math.abs(_tangent.dot(_up)) > 0.92 ? _altUp : _up;
    _normal.crossVectors(_tangent, refUp).normalize();
    _binormal.crossVectors(_tangent, _normal).normalize();

    const rad =
      sleeveType === 'full'
        ? t < 0.5
          ? startRadius + (midRadius - startRadius) * (t * 2)
          : midRadius + (endRadius - midRadius) * ((t - 0.5) * 2)
        : startRadius + (endRadius - startRadius) * t;

    for (let s = 0; s <= segs; s++) {
      const theta = (s / segs) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const crease =
        sleeveType === 'full'
          ? Math.exp(-Math.pow((t - 0.5) / 0.14, 2)) *
            Math.sin(theta * 3.0) *
            0.006
          : Math.sin(theta * 2.0 + t * 3.0) * 0.003 * t;

      const rr = rad + crease;
      const idx = (r * (segs + 1) + s) * 3;
      arr[idx] = _pCenter.x + (_normal.x * cosT + _binormal.x * sinT) * rr;
      arr[idx + 1] = _pCenter.y + (_normal.y * cosT + _binormal.y * sinT) * rr;
      arr[idx + 2] = _pCenter.z + (_normal.z * cosT + _binormal.z * sinT) * rr;
    }
  }

  posAttr.needsUpdate = true;
  geom.computeVertexNormals();

  // Position 3D ribbed cuff ring cleanly at sleeve opening
  rig.cuffMesh.position.copy(end);
  const cuffScale = endRadius / 0.088;
  rig.cuffMesh.scale.set(cuffScale, cuffScale, cuffScale);
  _quat.setFromUnitVectors(_altUp, _tangent);
  rig.cuffMesh.quaternion.copy(_quat);

  // Align invisible depth-buffer inner arm occluder cylinder along the bone (0.84x radius)
  rig.occluderMesh.position.copy(start);
  const dir = _pCenter.subVectors(end, start);
  const len = Math.max(0.18, dir.length());
  dir.normalize();
  _quat.setFromUnitVectors(_negY, dir);
  rig.occluderMesh.quaternion.copy(_quat);
  const occScale = (endRadius * 0.84) / 0.07;
  rig.occluderMesh.scale.set(occScale, (len + 0.16) / 0.56, occScale);
}

interface RiggedUserData {
  isRiggedGarment3D: boolean;
  garmentType: GarmentType;
  mainMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  leftSleeve: SleeveRig;
  rightSleeve: SleeveRig;
  torsoMesh: THREE.Mesh;
}

export function createRiggedGarment3D(
  type: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): THREE.Group {
  const group = new THREE.Group();
  const [dr, dg, db] = getGarmentDominantFabricRgb(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  const baseColor = new THREE.Color().setRGB(dr, dg, db, THREE.SRGBColorSpace);
  const trimColor = baseColor.clone().multiplyScalar(0.82);
  const bumpMap = getFabricBumpTexture(type);
  const params = getMaterialParams(type);

  const mainMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    bumpMap,
    bumpScale: params.bumpScale,
    roughness: params.roughness,
    metalness: params.metalness,
    side: THREE.FrontSide,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: trimColor,
    bumpMap,
    bumpScale: params.bumpScale * 1.15,
    roughness: Math.min(0.95, params.roughness + 0.04),
    metalness: params.metalness,
    side: THREE.DoubleSide,
  });

  // Shared invisible depth-buffer occluder material (writes depth ONLY, never color!)
  const occluderMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  // 1. Closed 360° anatomical torso shell
  const torsoGeom = buildAnatomicalTorsoGeometry(type);
  const torsoMesh = new THREE.Mesh(torsoGeom, mainMat);
  torsoMesh.renderOrder = 1;
  group.add(torsoMesh);

  // 2. Invisible 3D neck occluder cylinder (0.092 x 0.086 < collar hole 0.105 x 0.095)
  // Automatically hides the back half of 3D collars/hoods behind the user's real neck.
  const neckOccGeom = new THREE.CylinderGeometry(0.088, 0.092, 0.42, 24, 1, false);
  neckOccGeom.scale(1, 1, 0.92);
  neckOccGeom.translate(0, 0.13, 0);
  const neckOccMesh = new THREE.Mesh(neckOccGeom, occluderMat);
  neckOccMesh.renderOrder = -1;
  group.add(neckOccMesh);

  // 3. Garment-specific 3D collar, placket, buttons, hood, pocket, zipper & hem trim
  if (type === 'tshirt') {
    const crewCollar = new THREE.Mesh(
      buildCollarRingGeometry(0.106, 0.096, 0.014, 0.032, 0.068, 0.076),
      trimMat
    );
    crewCollar.renderOrder = 1;
    group.add(crewCollar);
  } else if (type === 'polo') {
    const neckband = new THREE.Mesh(
      buildCollarRingGeometry(0.105, 0.096, 0.012, 0.036, 0.052, 0.084),
      trimMat
    );
    neckband.renderOrder = 1;
    const flapL = new THREE.Mesh(buildPoloCollarFlapGeometry(-1), trimMat);
    const flapR = new THREE.Mesh(buildPoloCollarFlapGeometry(1), trimMat);
    flapL.renderOrder = 1;
    flapR.renderOrder = 1;

    // 3D front V-placket
    const placketGeom = new THREE.BoxGeometry(0.042, 0.18, 0.014);
    const placket = new THREE.Mesh(placketGeom, trimMat);
    placket.position.set(0, -0.095, 0.135);
    placket.rotation.x = -0.22;
    placket.renderOrder = 1;

    // Two beveled 3D buttons
    const btnMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xe2e8f0),
      roughness: 0.3,
      metalness: 0.25,
    });
    const btnGeom = new THREE.CylinderGeometry(0.0085, 0.0085, 0.006, 16);
    btnGeom.rotateX(Math.PI / 2);
    const btn1 = new THREE.Mesh(btnGeom, btnMat);
    btn1.position.set(0, -0.055, 0.15);
    btn1.renderOrder = 2;
    const btn2 = new THREE.Mesh(btnGeom, btnMat);
    btn2.position.set(0, -0.125, 0.16);
    btn2.renderOrder = 2;

    group.add(neckband, flapL, flapR, placket, btn1, btn2);
  } else if (type === 'shirt') {
    const neckband = new THREE.Mesh(
      buildCollarRingGeometry(0.105, 0.096, 0.012, 0.036, 0.048, 0.086),
      trimMat
    );
    neckband.renderOrder = 1;
    const flapL = new THREE.Mesh(buildPoloCollarFlapGeometry(-1), trimMat);
    const flapR = new THREE.Mesh(buildPoloCollarFlapGeometry(1), trimMat);
    flapL.renderOrder = 1;
    flapR.renderOrder = 1;

    // Full-length tailored front button placket
    const placket = new THREE.Mesh(
      new THREE.BoxGeometry(0.038, 0.68, 0.014),
      trimMat
    );
    placket.position.set(0, -0.36, 0.152);
    placket.renderOrder = 1;

    const btnMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xf1f5f9),
      roughness: 0.28,
      metalness: 0.2,
    });
    const btnGeom = new THREE.CylinderGeometry(0.0075, 0.0075, 0.006, 14);
    btnGeom.rotateX(Math.PI / 2);
    group.add(neckband, flapL, flapR, placket);
    for (const by of [-0.09, -0.22, -0.35, -0.48]) {
      const btn = new THREE.Mesh(btnGeom, btnMat);
      btn.position.set(0, by, 0.162);
      btn.renderOrder = 2;
      group.add(btn);
    }
  } else if (type === 'hoodie') {
    const hoodRing = new THREE.Mesh(
      buildCollarRingGeometry(0.122, 0.114, 0.034, 0.095, 0.034, 0.098),
      trimMat
    );
    hoodRing.renderOrder = 1;

    const cordMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xe5e7eb),
      roughness: 0.85,
    });
    const tipMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x94a3b8),
      roughness: 0.3,
      metalness: 0.75,
    });
    for (const side of [-1, 1] as const) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.044, 0.01, 0.118),
        new THREE.Vector3(side * 0.048, -0.09, 0.155),
        new THREE.Vector3(side * 0.044, -0.21, 0.166),
      ]);
      const cord = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 10, 0.0055, 8, false),
        cordMat
      );
      cord.renderOrder = 2;
      const tip = new THREE.Mesh(
        new THREE.CylinderGeometry(0.006, 0.006, 0.018, 10),
        tipMat
      );
      tip.position.set(side * 0.044, -0.216, 0.166);
      tip.renderOrder = 2;
      group.add(cord, tip);
    }

    // 3D front kangaroo pocket
    const pocket = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.17, 0.025),
      trimMat
    );
    pocket.position.set(0, -0.52, 0.145);
    pocket.renderOrder = 1;

    // Ribbed bottom hem band
    const hem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.236, 0.232, 0.075, 32, 1, true),
      trimMat
    );
    hem.scale.set(1, 1, 0.62);
    hem.position.set(0, -0.742, 0);
    hem.renderOrder = 1;

    group.add(hoodRing, pocket, hem);
  } else if (type === 'jacket') {
    const bomberCollar = new THREE.Mesh(
      buildCollarRingGeometry(0.112, 0.104, 0.022, 0.068, 0.032, 0.088),
      trimMat
    );
    bomberCollar.renderOrder = 1;

    const metalMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xcbd5e1),
      roughness: 0.28,
      metalness: 0.85,
    });
    const zipper = new THREE.Mesh(
      new THREE.BoxGeometry(0.014, 0.72, 0.016),
      metalMat
    );
    zipper.position.set(0, -0.37, 0.158);
    zipper.renderOrder = 2;

    const pull = new THREE.Mesh(
      new THREE.BoxGeometry(0.02, 0.036, 0.022),
      metalMat
    );
    pull.position.set(0, -0.055, 0.165);
    pull.renderOrder = 2;

    const hem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.236, 0.23, 0.07, 32, 1, true),
      trimMat
    );
    hem.scale.set(1, 1, 0.62);
    hem.position.set(0, -0.745, 0);
    hem.renderOrder = 1;

    group.add(bomberCollar, zipper, pull, hem);
  }

  // 4. Bone-articulated 3D tubular sleeves + invisible depth occluders
  const leftSleeve = createSleeveRig(-1, mainMat, trimMat, occluderMat);
  const rightSleeve = createSleeveRig(1, mainMat, trimMat, occluderMat);

  group.add(
    leftSleeve.occluderMesh,
    rightSleeve.occluderMesh,
    leftSleeve.mesh,
    leftSleeve.cuffMesh,
    rightSleeve.mesh,
    rightSleeve.cuffMesh
  );

  const ud: RiggedUserData = {
    isRiggedGarment3D: true,
    garmentType: type,
    mainMat,
    trimMat,
    leftSleeve,
    rightSleeve,
    torsoMesh,
  };
  group.userData = ud;
  return group;
}

export function applyRiggedGarmentColor(
  group: THREE.Group,
  type: GarmentType,
  colorHex: string,
  imageUrl?: string,
  preserveOriginalColor = false
): void {
  const ud = group.userData as Partial<RiggedUserData>;
  if (!ud.isRiggedGarment3D || !ud.mainMat || !ud.trimMat) return;
  const [dr, dg, db] = getGarmentDominantFabricRgb(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  ud.mainMat.color.setRGB(dr, dg, db, THREE.SRGBColorSpace);
  ud.trimMat.color.copy(ud.mainMat.color).multiplyScalar(0.82);
  ud.mainMat.needsUpdate = true;
  ud.trimMat.needsUpdate = true;
}

const _elbowLocal = new THREE.Vector3();
const _endLocal = new THREE.Vector3();

/**
 * Skins the 3D tubular sleeves & subtle torso sway from MediaPipe 3D pose landmarks.
 */
export function updateRiggedGarment3D(
  group: THREE.Group,
  pose: TrackedPose,
  sleeveType: SleeveType
): void {
  const ud = group.userData as Partial<RiggedUserData>;
  if (!ud.isRiggedGarment3D || !ud.leftSleeve || !ud.rightSleeve || !ud.torsoMesh) {
    return;
  }

  const bodyW = Math.max(pose.shoulderWidth, pose.bodyWidthPx, 24);
  const invSpan = 0.5 / bodyW;
  const targets = computeSleeveTargets(pose, sleeveType);

  const mapArm = (
    rig: SleeveRig,
    shoulderPt: { x: number; y: number },
    elbowPt: { x: number; y: number },
    endPt: { x: number; y: number },
    elbowZ: number,
    endZ: number
  ) => {
    const dxE = (elbowPt.x - shoulderPt.x) * invSpan;
    const dyE = -(elbowPt.y - shoulderPt.y) * invSpan;
    const dxEnd = (endPt.x - shoulderPt.x) * invSpan;
    const dyEnd = -(endPt.y - shoulderPt.y) * invSpan;

    // Gentle clamp so extreme foreshortening never folds sleeve inside torso
    const targetEx =
      rig.shoulderOrigin.x +
      clamp(dxE, rig.side < 0 ? -0.45 : -0.05, rig.side > 0 ? 0.45 : 0.05);
    const targetEy = rig.shoulderOrigin.y + clamp(dyE, -0.52, 0.14);
    const targetEz = clamp(elbowZ * 0.24, -0.22, 0.22);

    const targetEndX =
      rig.shoulderOrigin.x +
      clamp(dxEnd, rig.side < 0 ? -0.68 : -0.18, rig.side > 0 ? 0.68 : 0.18);
    const targetEndY = rig.shoulderOrigin.y + clamp(dyEnd, -0.82, 0.22);
    const targetEndZ = clamp(endZ * 0.26, -0.28, 0.28);

    _elbowLocal.set(targetEx, targetEy, targetEz);
    _endLocal.set(targetEndX, targetEndY, targetEndZ);

    // Ensure sleeve stays outward away from torso center on very narrow 2D turns
    if (Math.abs(_endLocal.x) < 0.21) {
      _endLocal.x = rig.side * 0.21;
    }

    skinSleeveRig(rig, rig.shoulderOrigin, _elbowLocal, _endLocal, sleeveType);
  };

  mapArm(
    ud.leftSleeve,
    targets.leftShoulder,
    targets.leftElbow,
    targets.leftSleeveEnd,
    pose.leftElbowZ,
    sleeveType === 'half' ? pose.leftElbowZ * 0.72 : pose.leftWristZ
  );
  mapArm(
    ud.rightSleeve,
    targets.rightShoulder,
    targets.rightElbow,
    targets.rightSleeveEnd,
    pose.rightElbowZ,
    sleeveType === 'half' ? pose.rightElbowZ * 0.72 : pose.rightWristZ
  );

  // Subtle hip sway on lower torso rings
  const hipSway = clamp(
    (pose.hipCenter.x - pose.shoulderCenter.x) / bodyW,
    -0.14,
    0.14
  );
  const geom = ud.torsoMesh.geometry as THREE.BufferGeometry;
  const rest = geom.userData.restPositions as Float32Array | undefined;
  if (rest) {
    const posAttr = geom.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < posAttr.count; i++) {
      const idx = i * 3;
      const ry = rest[idx + 1];
      const swayW = ry < -0.25 ? clamp((-ry - 0.25) / 0.53, 0, 1) : 0;
      arr[idx] = rest[idx] + hipSway * 0.14 * swayW;
    }
    posAttr.needsUpdate = true;
  }
}
