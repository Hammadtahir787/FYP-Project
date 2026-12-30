import * as THREE from 'three';
import type { GarmentType, SleeveType } from '../types/product';
import { computeSleeveTargets } from './garmentFitting';
import {
  getBackGarmentCanvas,
  getPhotographicGarmentCanvas,
} from './garmentPhotoAssets';
import type { TrackedPose } from './poseTracker';

const threeTextureCache = new Map<string, THREE.CanvasTexture>();
const threeBackTextureCache = new Map<string, THREE.CanvasTexture>();
const normalMapCache = new Map<GarmentType, THREE.Texture>();
const textureLoader = new THREE.TextureLoader();

function getRestArmAngles(
  type: GarmentType,
  sleeveType?: SleeveType
): { left: number; right: number } {
  const isHalf =
    sleeveType === 'half' ||
    (!sleeveType && (type === 'tshirt' || type === 'polo'));
  if (isHalf) {
    return {
      left: Math.PI / 2 + 0.61,
      right: Math.PI / 2 - 0.61,
    };
  }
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
  forceRefresh = false,
  imageUrl?: string,
  preserveOriginalColor = false
): THREE.CanvasTexture {
  const canvas = getPhotographicGarmentCanvas(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  const key = `${type}:${imageUrl ?? ''}:${preserveOriginalColor ? 'orig' : colorHex.toLowerCase()}`;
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

export function getThreeBackGarmentTexture(
  type: GarmentType,
  colorHex: string,
  forceRefresh = false,
  imageUrl?: string,
  preserveOriginalColor = false
): THREE.CanvasTexture {
  const canvas = getBackGarmentCanvas(
    type,
    colorHex,
    imageUrl,
    preserveOriginalColor
  );
  const key = `${type}:${imageUrl ?? ''}:${preserveOriginalColor ? 'orig' : colorHex.toLowerCase()}`;
  const cached = threeBackTextureCache.get(key);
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

  threeBackTextureCache.set(key, texture);
  return texture;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function buildVolumetricShellGeometry(isBack: boolean): THREE.PlaneGeometry {
  // 44x44 subdivided cloth surface shifted so collarbone (v_top=0.18) sits at (0,0,0)
  const geom = new THREE.PlaneGeometry(1, 1, 44, 44);
  geom.translate(0, -0.32, 0);

  const pos = geom.attributes.position;
  const restPositions = new Float32Array(pos.array.length);

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);

    // Cylindrical torso wrap around ribcage (front +0.22 center chest wrapping back to -0.04 at side seams)
    const torsoParam = clamp(vx / 0.25, -1, 1);
    const cylinderZ = Math.cos(torsoParam * Math.PI * 0.54) * 0.22 - 0.03;

    // Sleeves curve gently back & cylindrical around upper arm
    const sleeveWeight = smoothstep(0.22, 0.34, Math.abs(vx));
    const sleeveArch =
      Math.cos(clamp((vy + 0.14) / 0.26, -1.4, 1.4)) * 0.075 - 0.02;

    const upperChest = Math.exp(-Math.pow((vy + 0.18) / 0.32, 2)) * 0.045;
    const drapeRipple = Math.sin(vx * 16 + vy * 5) * 0.006;

    // Anatomical collar recess & slight waist taper so neckline hugs collarbone naturally
    const collarRecess =
      Math.exp(-Math.pow(vx / 0.14, 2)) * smoothstep(-0.08, 0.09, vy) * 0.12;
    const waistTaper =
      smoothstep(-0.28, -0.58, vy) *
      (1 - smoothstep(-0.62, -0.82, vy)) *
      (1 - smoothstep(0.05, 0.25, Math.abs(vx))) *
      0.035;

    const frontZ =
      cylinderZ * (1 - sleeveWeight * 0.65) +
      sleeveArch * sleeveWeight +
      upperChest * (1 - sleeveWeight * 0.5) -
      collarRecess -
      waistTaper +
      drapeRipple;

    // Back shell wraps behind the body at positive local Z (rotated 180° on backMesh => strictly <= -0.02)
    const vz = isBack ? Math.max(0.02, frontZ * 0.88 + 0.02) : Math.max(0.02, frontZ + 0.02);
    pos.setZ(i, vz);

    restPositions[i * 3] = vx;
    restPositions[i * 3 + 1] = vy;
    restPositions[i * 3 + 2] = vz;
  }

  geom.computeVertexNormals();
  geom.userData.restPositions = restPositions;
  return geom;
}

export function createBuiltInGarment(
  type: GarmentType,
  colorHex: string
): THREE.Group {
  const group = new THREE.Group();

  const frontGeom = buildVolumetricShellGeometry(false);
  const backGeom = buildVolumetricShellGeometry(true);

  const colorMap = getThreeGarmentTexture(type, colorHex);
  const backMap = getThreeBackGarmentTexture(type, colorHex);
  const normalMap = getGarmentNormalMap(type);

  const clothMat = new THREE.MeshStandardMaterial({
    map: colorMap,
    normalMap,
    normalScale: new THREE.Vector2(0.9, 0.9),
    transparent: true,
    alphaTest: 0.04,
    side: THREE.FrontSide,
    roughness: type === 'jacket' ? 0.52 : 0.84,
    metalness: type === 'jacket' ? 0.07 : 0.02,
  });

  const backMat = new THREE.MeshStandardMaterial({
    map: backMap,
    normalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    color: new THREE.Color(0xe2e8f0),
    transparent: true,
    alphaTest: 0.04,
    side: THREE.FrontSide,
    roughness: type === 'jacket' ? 0.56 : 0.88,
    metalness: 0.02,
  });

  const frontMesh = new THREE.Mesh(frontGeom, clothMat);
  frontMesh.userData.isBuiltInCloth = true;
  frontMesh.userData.garmentType = type;

  // Back shell rotated 180 deg around Y so outward normals face -Z and inside collar is visible
  const backMesh = new THREE.Mesh(backGeom, backMat);
  backMesh.rotation.y = Math.PI;
  backMesh.userData.isBuiltInBack = true;
  backMesh.userData.garmentType = type;

  // Inner back-face of front shell (darker interior collar/hem depth when viewing from steep angles)
  const innerMat = new THREE.MeshStandardMaterial({
    map: backMap,
    color: new THREE.Color(0x94a3b8),
    transparent: true,
    alphaTest: 0.04,
    side: THREE.BackSide,
    roughness: 0.92,
  });
  const innerMesh = new THREE.Mesh(backGeom, innerMat);
  innerMesh.rotation.y = Math.PI;
  innerMesh.userData.isBuiltInBack = true;
  innerMesh.userData.garmentType = type;

  group.add(backMesh, innerMesh, frontMesh);
  return group;
}

export function deformGarmentMesh(
  group: THREE.Group,
  pose: TrackedPose,
  type: GarmentType,
  sleeveType: SleeveType = type === 'tshirt' || type === 'polo' ? 'half' : 'full'
): void {
  const restAngles = getRestArmAngles(type, sleeveType);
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
    (leftSeg1Angle - pose.rollAngle - restAngles.left) * 0.76,
    -0.65,
    0.65
  );
  const rawRightTheta = -clamp(
    (rightSeg1Angle - pose.rollAngle - restAngles.right) * 0.76,
    -0.65,
    0.65
  );

  const rawLeftForeTheta =
    sleeveType === 'full'
      ? -clamp(
          (leftSeg2Angle - pose.rollAngle - restAngles.left) * 0.85 -
            rawLeftTheta,
          -0.7,
          0.7
        )
      : 0;
  const rawRightForeTheta =
    sleeveType === 'full'
      ? -clamp(
          (rightSeg2Angle - pose.rollAngle - restAngles.right) * 0.85 -
            rawRightTheta,
          -0.7,
          0.7
        )
      : 0;

  // 3D arm forward/backward Z offsets
  const leftEndZ =
    sleeveType === 'half' ? pose.leftElbowZ * 0.72 : pose.leftWristZ;
  const rightEndZ =
    sleeveType === 'half' ? pose.rightElbowZ * 0.72 : pose.rightWristZ;

  const hipSway = clamp(
    (pose.hipCenter.x - pose.neckAnchor.x) / Math.max(pose.shoulderWidth, 1) +
      Math.sin(pose.rollAngle) * 0.35,
    -0.2,
    0.2
  );

  for (const child of group.children) {
    if (
      !(child instanceof THREE.Mesh) ||
      (!child.userData.isBuiltInCloth && !child.userData.isBuiltInBack)
    ) {
      continue;
    }

    const isBack = Boolean(child.userData.isBuiltInBack);
    const geom = child.geometry as THREE.BufferGeometry;
    const rest = geom.userData.restPositions as Float32Array | undefined;
    if (!rest) continue;

    const posAttr = geom.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const count = posAttr.count;

    const pivotLX = -0.27;
    const pivotRX = 0.27;
    const pivotY = -0.04;
    const elbowLX = -0.36;
    const elbowRX = 0.36;
    const elbowY = -0.38;

    const worldFlipped = Math.abs(pose.yawAngle) > Math.PI * 0.5;
    const flipMirror = isBack !== worldFlipped;
    const leftThetaEff = flipMirror ? -rawLeftTheta : rawLeftTheta;
    const rightThetaEff = flipMirror ? -rawRightTheta : rawRightTheta;
    const leftForeEff = flipMirror ? -rawLeftForeTheta : rawLeftForeTheta;
    const rightForeEff = flipMirror ? -rawRightForeTheta : rawRightForeTheta;

    for (let i = 0; i < count; i++) {
      const idx = i * 3;
      const rx = rest[idx];
      const ry = rest[idx + 1];
      const rz = rest[idx + 2];

      let nx = rx;
      let ny = ry;
      let nz = rz;

      const maxSleeveY = sleeveType === 'full' ? -0.82 : -0.42;

      const onLeftVisual = flipMirror ? rx > 0.22 : rx < -0.22;
      const onRightVisual = flipMirror ? rx < -0.22 : rx > 0.22;
      const absRx = Math.abs(rx);

      if (onLeftVisual && ry > maxSleeveY) {
        const w =
          smoothstep(0.22, 0.32, absRx) *
          (sleeveType === 'full' ? 1 : smoothstep(-0.42, -0.26, ry));
        const pLX = flipMirror ? -pivotLX : pivotLX;
        const eLX = flipMirror ? -elbowLX : elbowLX;
        if (Math.abs(leftThetaEff) > 0.005) {
          const theta = leftThetaEff * w;
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          const dx = rx - pLX;
          const dy = ry - pivotY;
          nx = pLX + dx * c - dy * s;
          ny = pivotY + dx * s + dy * c;
        }
        if (
          sleeveType === 'full' &&
          (absRx > 0.34 || ry < -0.36) &&
          Math.abs(leftForeEff) > 0.005
        ) {
          const fw =
            Math.max(smoothstep(0.34, 0.41, absRx), smoothstep(-0.36, -0.48, ry)) *
            w;
          const c1 = Math.cos(leftThetaEff * w);
          const s1 = Math.sin(leftThetaEff * w);
          const ex = pLX + (eLX - pLX) * c1 - (elbowY - pivotY) * s1;
          const ey = pivotY + (eLX - pLX) * s1 + (elbowY - pivotY) * c1;

          const fTheta = leftForeEff * fw;
          const c2 = Math.cos(fTheta);
          const s2 = Math.sin(fTheta);
          const fdx = nx - ex;
          const fdy = ny - ey;
          nx = ex + fdx * c2 - fdy * s2;
          ny = ey + fdx * s2 + fdy * c2;
        }
        // Apply 3D arm forward/backward Z displacement
        const armProgress = clamp((absRx - 0.22) / 0.24, 0, 1);
        const zShift =
          (sleeveType === 'full'
            ? pose.leftElbowZ * (1 - armProgress * 0.5) + leftEndZ * (armProgress * 0.5)
            : leftEndZ * armProgress) * 0.28;
        nz = rz + (flipMirror ? -zShift : zShift) * w;
      } else if (onRightVisual && ry > maxSleeveY) {
        const w =
          smoothstep(0.22, 0.32, absRx) *
          (sleeveType === 'full' ? 1 : smoothstep(-0.42, -0.26, ry));
        const pRX = flipMirror ? -pivotRX : pivotRX;
        const eRX = flipMirror ? -elbowRX : elbowRX;
        if (Math.abs(rightThetaEff) > 0.005) {
          const theta = rightThetaEff * w;
          const c = Math.cos(theta);
          const s = Math.sin(theta);
          const dx = rx - pRX;
          const dy = ry - pivotY;
          nx = pRX + dx * c - dy * s;
          ny = pivotY + dx * s + dy * c;
        }
        if (
          sleeveType === 'full' &&
          (absRx > 0.34 || ry < -0.36) &&
          Math.abs(rightForeEff) > 0.005
        ) {
          const fw =
            Math.max(smoothstep(0.34, 0.41, absRx), smoothstep(-0.36, -0.48, ry)) *
            w;
          const c1 = Math.cos(rightThetaEff * w);
          const s1 = Math.sin(rightThetaEff * w);
          const ex = pRX + (eRX - pRX) * c1 - (elbowY - pivotY) * s1;
          const ey = pivotY + (eRX - pRX) * s1 + (elbowY - pivotY) * c1;

          const fTheta = rightForeEff * fw;
          const c2 = Math.cos(fTheta);
          const s2 = Math.sin(fTheta);
          const fdx = nx - ex;
          const fdy = ny - ey;
          nx = ex + fdx * c2 - fdy * s2;
          ny = ey + fdx * s2 + fdy * c2;
        }
        const armProgress = clamp((absRx - 0.22) / 0.24, 0, 1);
        const zShift =
          (sleeveType === 'full'
            ? pose.rightElbowZ * (1 - armProgress * 0.5) + rightEndZ * (armProgress * 0.5)
            : rightEndZ * armProgress) * 0.28;
        nz = rz + (flipMirror ? -zShift : zShift) * w;
      } else if (ry < -0.15 && absRx < 0.26) {
        const swayW = smoothstep(-0.15, -0.75, ry);
        nx = rx + (flipMirror ? -hipSway : hipSway) * 0.24 * swayW;
      }

      arr[idx] = nx;
      arr[idx + 1] = ny;
      arr[idx + 2] = nz;
    }

    posAttr.needsUpdate = true;
  }
}

export function applyGarmentColor(
  group: THREE.Object3D,
  colorHex: string,
  isCustomGlb = false,
  forceRefresh = false,
  imageUrl?: string,
  preserveOriginalColor = false
): void {
  const mainColor =
    colorHex.toLowerCase() === 'original'
      ? new THREE.Color(0xffffff)
      : new THREE.Color(colorHex);

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial)) continue;

      if (obj.userData.isBuiltInCloth && obj.userData.garmentType) {
        const garmentType = obj.userData.garmentType as GarmentType;
        mat.map = getThreeGarmentTexture(
          garmentType,
          colorHex,
          forceRefresh,
          imageUrl,
          preserveOriginalColor
        );
        mat.color.setHex(0xffffff);
        mat.needsUpdate = true;
      } else if (obj.userData.isBuiltInBack && obj.userData.garmentType) {
        const garmentType = obj.userData.garmentType as GarmentType;
        mat.map = getThreeBackGarmentTexture(
          garmentType,
          colorHex,
          forceRefresh,
          imageUrl,
          preserveOriginalColor
        );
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
