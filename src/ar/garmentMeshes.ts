import * as THREE from 'three';
import type { GarmentType, SleeveType } from '../types/product';
import { computeSleeveTargets } from './garmentFitting';
import { getPhotographicGarmentCanvas } from './garmentPhotoAssets';
import type { TrackedPose } from './poseTracker';

const threeTextureCache = new Map<string, THREE.CanvasTexture>();
const normalMapCache = new Map<GarmentType, THREE.Texture>();
const textureLoader = new THREE.TextureLoader();

function getRestArmAngles(type: GarmentType): { left: number; right: number } {
  if (type === 'tshirt' || type === 'polo') {
    // ~35 degrees outward from vertical down
    return {
      left: Math.PI / 2 + 0.61,
      right: Math.PI / 2 - 0.61,
    };
  }
  // Hoodie & jacket: ~22 degrees outward from vertical down
  return {
    left: Math.PI / 2 + 0.38,
    right: Math.PI / 2 - 0.38,
  };
}

function getGarmentNormalMap(type: GarmentType): THREE.Texture {
  const existing = normalMapCache.get(type);
  if (existing) return existing;

  const tex = textureLoader.load(`/garments/${type}_normal.png`);
  tex.colorSpace = THREE.NoColorSpace;
  normalMapCache.set(type, tex);
  return tex;
}

export function getThreeGarmentTexture(
  type: GarmentType,
  colorHex: string,
  forceRefresh = false
): THREE.CanvasTexture {
  const canvas = getPhotographicGarmentCanvas(type, colorHex);
  const key = `${type}:${colorHex.toLowerCase()}`;
  const cached = threeTextureCache.get(key);
  if (cached) {
    if (forceRefresh || cached.image !== canvas) {
      cached.image = canvas;
      cached.needsUpdate = true;
    }
    return cached;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;

  threeTextureCache.set(key, texture);
  return texture;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function createBuiltInGarment(
  type: GarmentType,
  colorHex: string
): THREE.Group {
  const group = new THREE.Group();

  // 40x40 subdivided cloth plane shifted so collarbone (v_top=0.18) sits at (0,0,0)
  const geom = new THREE.PlaneGeometry(1, 1, 40, 40);
  geom.translate(0, -0.32, 0);

  const pos = geom.attributes.position;
  const restPositions = new Float32Array(pos.array.length);

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const chestCurve = Math.cos(vx * 2.35) * 0.11;
    const upperChest = Math.exp(-Math.pow((vy + 0.18) / 0.34, 2)) * 0.045;
    const drapeRipple = Math.sin(vx * 14 + vy * 4) * 0.006;
    const vz = chestCurve + upperChest + drapeRipple;
    pos.setZ(i, vz);

    restPositions[i * 3] = vx;
    restPositions[i * 3 + 1] = vy;
    restPositions[i * 3 + 2] = vz;
  }
  geom.computeVertexNormals();
  geom.userData.restPositions = restPositions;

  const colorMap = getThreeGarmentTexture(type, colorHex);
  const normalMap = getGarmentNormalMap(type);

  // Soft contact shadow directly behind the garment mesh
  const shadowMat = new THREE.MeshBasicMaterial({
    map: colorMap,
    color: new THREE.Color(0x020617),
    transparent: true,
    opacity: 0.25,
    alphaTest: 0.03,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(geom, shadowMat);
  shadowMesh.position.set(0, -0.02, -0.045);
  shadowMesh.scale.set(1.015, 1.015, 1);
  shadowMesh.userData.isContactShadow = true;
  shadowMesh.userData.garmentType = type;

  const clothMat = new THREE.MeshStandardMaterial({
    map: colorMap,
    normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    transparent: true,
    alphaTest: 0.03,
    side: THREE.DoubleSide,
    roughness: type === 'jacket' ? 0.54 : 0.86,
    metalness: type === 'jacket' ? 0.06 : 0.03,
  });

  const clothMesh = new THREE.Mesh(geom, clothMat);
  clothMesh.userData.isBuiltInCloth = true;
  clothMesh.userData.garmentType = type;

  group.add(shadowMesh, clothMesh);
  return group;
}

export function deformGarmentMesh(
  group: THREE.Group,
  pose: TrackedPose,
  type: GarmentType,
  sleeveType: SleeveType = type === 'tshirt' || type === 'polo' ? 'half' : 'full'
): void {
  const restAngles = getRestArmAngles(type);
  const sleeveTargets = computeSleeveTargets(pose, sleeveType);

  const leftUpperAngle = Math.atan2(
    sleeveTargets.leftSleeveEnd.y - pose.leftShoulder.y,
    sleeveTargets.leftSleeveEnd.x - pose.leftShoulder.x
  );
  const rightUpperAngle = Math.atan2(
    sleeveTargets.rightSleeveEnd.y - pose.rightShoulder.y,
    sleeveTargets.rightSleeveEnd.x - pose.rightShoulder.x
  );

  // For full sleeves, segment 1 uses shoulder -> elbow, segment 2 uses elbow -> wrist
  const leftSeg1Angle =
    sleeveType === 'full'
      ? Math.atan2(
          sleeveTargets.leftElbow.y - pose.leftShoulder.y,
          sleeveTargets.leftElbow.x - pose.leftShoulder.x
        )
      : leftUpperAngle;
  const rightSeg1Angle =
    sleeveType === 'full'
      ? Math.atan2(
          sleeveTargets.rightElbow.y - pose.rightShoulder.y,
          sleeveTargets.rightElbow.x - pose.rightShoulder.x
        )
      : rightUpperAngle;

  const leftSeg2Angle =
    sleeveType === 'full'
      ? Math.atan2(
          sleeveTargets.leftSleeveEnd.y - sleeveTargets.leftElbow.y,
          sleeveTargets.leftSleeveEnd.x - sleeveTargets.leftElbow.x
        )
      : leftUpperAngle;
  const rightSeg2Angle =
    sleeveType === 'full'
      ? Math.atan2(
          sleeveTargets.rightSleeveEnd.y - sleeveTargets.rightElbow.y,
          sleeveTargets.rightSleeveEnd.x - sleeveTargets.rightElbow.x
        )
      : rightUpperAngle;

  const rawLeftTheta = -clamp(
    (leftSeg1Angle - pose.rollAngle - restAngles.left) * 0.72,
    -0.6,
    0.6
  );
  const rawRightTheta = -clamp(
    (rightSeg1Angle - pose.rollAngle - restAngles.right) * 0.72,
    -0.6,
    0.6
  );

  const rawLeftForeTheta =
    sleeveType === 'full'
      ? -clamp(
          (leftSeg2Angle - pose.rollAngle - restAngles.left) * 0.82 -
            rawLeftTheta,
          -0.65,
          0.65
        )
      : 0;
  const rawRightForeTheta =
    sleeveType === 'full'
      ? -clamp(
          (rightSeg2Angle - pose.rollAngle - restAngles.right) * 0.82 -
            rawRightTheta,
          -0.65,
          0.65
        )
      : 0;

  const hipSway = clamp(
    (pose.hipCenter.x - pose.neckAnchor.x) / Math.max(pose.shoulderWidth, 1) +
      Math.sin(pose.rollAngle) * 0.35,
    -0.18,
    0.18
  );

  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh) || !child.userData.isBuiltInCloth) {
      continue;
    }

    const geom = child.geometry as THREE.BufferGeometry;
    const rest = geom.userData.restPositions as Float32Array | undefined;
    if (!rest) continue;

    const posAttr = geom.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const count = posAttr.count;

    // Shoulder & elbow pivots in normalized garment coords
    const pivotLX = -0.27;
    const pivotRX = 0.27;
    const pivotY = -0.04;
    const elbowLX = -0.36;
    const elbowRX = 0.36;
    const elbowY = -0.38;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      const rx = rest[idx];
      const ry = rest[idx + 1];
      const rz = rest[idx + 2];

      let nx = rx;
      let ny = ry;

      const maxSleeveY = sleeveType === 'full' ? -0.82 : -0.42;

      // Dynamic left sleeve articulation (single upper-arm segment for half, two-segment for full)
      if (rx < -0.22 && ry > maxSleeveY) {
        const w =
          smoothstep(-0.22, -0.32, rx) *
          (sleeveType === 'full' ? 1 : smoothstep(-0.42, -0.26, ry));
        if (Math.abs(rawLeftTheta) > 0.005) {
          const theta = rawLeftTheta * w;
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          const dx = rx - pivotLX;
          const dy = ry - pivotY;
          nx = pivotLX + dx * c - dy * s;
          ny = pivotY + dx * s + dy * c;
        }
        if (
          sleeveType === 'full' &&
          (rx < -0.34 || ry < -0.36) &&
          Math.abs(rawLeftForeTheta) > 0.005
        ) {
          const fw =
            Math.max(smoothstep(-0.34, -0.41, rx), smoothstep(-0.36, -0.48, ry)) *
            w;
          const c1 = Math.cos(rawLeftTheta * w);
          const s1 = Math.sin(rawLeftTheta * w);
          const ex = pivotLX + (elbowLX - pivotLX) * c1 - (elbowY - pivotY) * s1;
          const ey = pivotY + (elbowLX - pivotLX) * s1 + (elbowY - pivotY) * c1;

          const fTheta = rawLeftForeTheta * fw;
          const c2 = Math.cos(fTheta);
          const s2 = Math.sin(fTheta);
          const fdx = nx - ex;
          const fdy = ny - ey;
          nx = ex + fdx * c2 - fdy * s2;
          ny = ey + fdx * s2 + fdy * c2;
        }
      } else if (rx > 0.22 && ry > maxSleeveY) {
        const w =
          smoothstep(0.22, 0.32, rx) *
          (sleeveType === 'full' ? 1 : smoothstep(-0.42, -0.26, ry));
        if (Math.abs(rawRightTheta) > 0.005) {
          const theta = rawRightTheta * w;
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          const dx = rx - pivotRX;
          const dy = ry - pivotY;
          nx = pivotRX + dx * c - dy * s;
          ny = pivotY + dx * s + dy * c;
        }
        if (
          sleeveType === 'full' &&
          (rx > 0.34 || ry < -0.36) &&
          Math.abs(rawRightForeTheta) > 0.005
        ) {
          const fw =
            Math.max(smoothstep(0.34, 0.41, rx), smoothstep(-0.36, -0.48, ry)) *
            w;
          const c1 = Math.cos(rawRightTheta * w);
          const s1 = Math.sin(rawRightTheta * w);
          const ex = pivotRX + (elbowRX - pivotRX) * c1 - (elbowY - pivotY) * s1;
          const ey = pivotY + (elbowRX - pivotRX) * s1 + (elbowY - pivotY) * c1;

          const fTheta = rawRightForeTheta * fw;
          const c2 = Math.cos(fTheta);
          const s2 = Math.sin(fTheta);
          const fdx = nx - ex;
          const fdy = ny - ey;
          nx = ex + fdx * c2 - fdy * s2;
          ny = ey + fdx * s2 + fdy * c2;
        }
      } else if (ry < -0.15 && Math.abs(rx) < 0.26) {
        // Subtle lower-torso sway toward hips
        const swayW = smoothstep(-0.15, -0.75, ry);
        nx = rx + hipSway * 0.24 * swayW;
      }

      arr[idx] = nx;
      arr[idx + 1] = ny;
      arr[idx + 2] = rz;
    }

    posAttr.needsUpdate = true;
  }
}

export function applyGarmentColor(
  group: THREE.Object3D,
  colorHex: string,
  isCustomGlb = false,
  forceRefresh = false
): void {
  const mainColor = new THREE.Color(colorHex);

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

    for (const mat of mats) {
      if (obj.userData.isContactShadow && mat instanceof THREE.MeshBasicMaterial) {
        const garmentType = obj.userData.garmentType as GarmentType;
        mat.map = getThreeGarmentTexture(garmentType, colorHex, forceRefresh);
        mat.needsUpdate = true;
        continue;
      }

      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;

      if (obj.userData.isBuiltInCloth && obj.userData.garmentType) {
        const garmentType = obj.userData.garmentType as GarmentType;
        mat.map = getThreeGarmentTexture(garmentType, colorHex, forceRefresh);
        mat.color.setHex(0xffffff);
        mat.needsUpdate = true;
      } else if (isCustomGlb) {
        mat.color.copy(mainColor);
        mat.needsUpdate = true;
      }
    }
  });
}

export function normalizeLoadedGltf(root: THREE.Object3D): THREE.Group {
  const wrapper = new THREE.Group();
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);

  const maxSpan = Math.max(size.x, size.y, 0.001);
  const targetScale = 1.35 / maxSpan;

  root.scale.multiplyScalar(targetScale);
  root.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(root);
  const scaledCenter = new THREE.Vector3();
  scaledBox.getCenter(scaledCenter);

  root.position.x -= scaledCenter.x;
  root.position.z -= scaledCenter.z;
  root.position.y -= scaledBox.max.y - 0.12;

  wrapper.add(root);
  return wrapper;
}
