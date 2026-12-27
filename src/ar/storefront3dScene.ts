import * as THREE from 'three';
import type { GarmentType, Product } from '../types/product';
import {
  getThreeBackGarmentTexture,
  getThreeGarmentTexture,
} from './garmentMeshes';
import {
  preloadGarmentPhotos,
  subscribeGarmentPhotosLoaded,
} from './garmentPhotoAssets';

export type StorefrontViewMode = 'rail' | 'inspector';

interface GarmentRig {
  product: Product;
  colorHex: string;
  slotGroup: THREE.Group;
  garmentPivot: THREE.Group;
  frontMat: THREE.MeshStandardMaterial;
  backMat: THREE.MeshStandardMaterial;
  tagPivot: THREE.Group;
  tagMat: THREE.MeshStandardMaterial;
  shadowMesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  collarRing: THREE.Mesh;
  currentX: number;
  currentY: number;
  currentZ: number;
  currentScale: number;
  currentOpacity: number;
  currentDim: number;
  spinAngleY: number;
  spinVelocityY: number;
  swingAngleZ: number;
  swingVelocityZ: number;
  tagAngleZ: number;
  tagVelocityZ: number;
  phaseOffset: number;
}

const tagTextureCache = new Map<string, THREE.CanvasTexture>();
const normalMapCache = new Map<GarmentType, THREE.Texture>();
const textureLoader = new THREE.TextureLoader();

let floorShadowTexture: THREE.CanvasTexture | null = null;
let dustParticleTexture: THREE.CanvasTexture | null = null;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getDustParticleTexture(): THREE.CanvasTexture {
  if (dustParticleTexture) return dustParticleTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 248, 232, 1)');
  grad.addColorStop(0.35, 'rgba(220, 200, 165, 0.55)');
  grad.addColorStop(1, 'rgba(198, 182, 155, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  dustParticleTexture = new THREE.CanvasTexture(canvas);
  dustParticleTexture.colorSpace = THREE.SRGBColorSpace;
  return dustParticleTexture;
}

function getNormalMap(type: GarmentType): THREE.Texture {
  const existing = normalMapCache.get(type);
  if (existing) return existing;
  const tex = textureLoader.load(`/garments/${type}_normal.png`);
  tex.colorSpace = THREE.NoColorSpace;
  normalMapCache.set(type, tex);
  return tex;
}

function getFloorShadowTexture(): THREE.CanvasTexture {
  if (floorShadowTexture) return floorShadowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 14, 128, 128, 120);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  floorShadowTexture = new THREE.CanvasTexture(canvas);
  return floorShadowTexture;
}

function getHangTagTexture(
  product: Product,
  colorHex: string
): THREE.CanvasTexture {
  const key = `${product.id}:${product.name}:${product.price}:${product.sleeve_type}:${colorHex.toLowerCase()}`;
  const existing = tagTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 420;
  const ctx = canvas.getContext('2d')!;

  // Matte obsidian luxury hang-tag
  ctx.fillStyle = '#121419';
  ctx.fillRect(0, 0, 256, 420);

  // Subtle champagne hairline border
  ctx.strokeStyle = 'rgba(198, 182, 155, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(12, 12, 232, 396);

  // Brass/gunmetal eyelet
  ctx.beginPath();
  ctx.arc(128, 36, 10, 0, Math.PI * 2);
  ctx.fillStyle = '#C6B69B';
  ctx.fill();
  ctx.strokeStyle = '#3A3D45';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Luxury editorial wordmark
  ctx.fillStyle = '#F4F1EA';
  ctx.font = '600 30px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VTON', 128, 92);

  ctx.fillStyle = '#C6B69B';
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText('ATELIER SHOWROOM', 128, 120);

  // Restrained crimson editorial rule
  ctx.fillStyle = '#9E1B1B';
  ctx.fillRect(88, 142, 80, 2);

  // Category label
  ctx.fillStyle = '#9CA3AF';
  ctx.font = '600 15px ui-monospace, monospace';
  ctx.fillText(product.categoryLabel.toUpperCase(), 128, 178);

  // Price
  ctx.fillStyle = '#F4F1EA';
  ctx.font = '700 28px system-ui, sans-serif';
  ctx.fillText(
    product.price > 0 ? `PKR ${product.price.toLocaleString()}` : 'BESPOKE',
    128,
    224
  );

  // Color dot + Sleeve label
  ctx.beginPath();
  ctx.arc(128, 274, 15, 0, Math.PI * 2);
  ctx.fillStyle =
    colorHex.toLowerCase() === 'original' ? '#C6B69B' : colorHex;
  ctx.fill();
  ctx.strokeStyle = '#F4F1EA';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#C6B69B';
  ctx.font = '600 13px ui-monospace, monospace';
  ctx.fillText(
    product.sleeve_type === 'half' ? 'HALF SLEEVE' : 'FULL SLEEVE',
    128,
    318
  );

  // Subtle woven barcode graphic
  ctx.fillStyle = 'rgba(244, 241, 234, 0.72)';
  let bx = 44;
  for (let i = 0; i < 22; i++) {
    const bw = i % 3 === 0 ? 4 : i % 2 === 0 ? 3 : 2;
    ctx.fillRect(bx, 348, bw, 32);
    bx += bw + 4;
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  tagTextureCache.set(key, tex);
  return tex;
}

function createHangerMesh(): THREE.Group {
  const hanger = new THREE.Group();

  // Matte ebony wood/composite hanger body
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.32, -0.085, 0),
    new THREE.Vector3(-0.17, 0.018, 0.014),
    new THREE.Vector3(0, 0.078, 0.02),
    new THREE.Vector3(0.17, 0.018, 0.014),
    new THREE.Vector3(0.32, -0.085, 0),
  ]);
  const bodyGeom = new THREE.TubeGeometry(curve, 28, 0.017, 10, false);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x16181e,
    roughness: 0.42,
    metalness: 0.28,
  });
  hanger.add(new THREE.Mesh(bodyGeom, bodyMat));

  // Brushed gunmetal/champagne swivel hook
  const hookCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.07, 0.01),
    new THREE.Vector3(0, 0.21, 0.01),
    new THREE.Vector3(0.028, 0.27, 0.01),
    new THREE.Vector3(0, 0.305, -0.015),
    new THREE.Vector3(-0.026, 0.275, -0.025),
  ]);
  const hookGeom = new THREE.TubeGeometry(hookCurve, 22, 0.0085, 8, false);
  const hookMat = new THREE.MeshStandardMaterial({
    color: 0xc6b69b,
    roughness: 0.2,
    metalness: 0.94,
  });
  hanger.add(new THREE.Mesh(hookGeom, hookMat));

  return hanger;
}

function createSculptedGarmentGeometry(isBack = false): THREE.PlaneGeometry {
  const geom = new THREE.PlaneGeometry(1.32, 1.32, 44, 44);
  const pos = geom.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const nx = clamp(vx / 0.52, -1.35, 1.35);
    const ny = clamp(vy / 0.66, -1, 1);

    const chestBell = Math.cos(clamp(nx * 1.35, -1.5, 1.5)) * 0.09;
    const upperFullness = Math.exp(-Math.pow((ny - 0.25) / 0.45, 2)) * 0.036;
    const foldWave = Math.sin(vx * 16 + vy * 5) * 0.0055;
    const zVal = 0.016 + chestBell + upperFullness + foldWave;

    pos.setZ(i, isBack ? -zVal * 0.82 : zVal);
  }
  geom.computeVertexNormals();
  return geom;
}

export interface StorefrontSceneCallbacks {
  onSelectIndex?: (index: number) => void;
  onInspectIndex?: (index: number) => void;
  onHoverIndex?: (index: number | null) => void;
  onRailPan?: (scrollX: number) => void;
}

export class Storefront3DScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private railGroup: THREE.Group;
  private railBarMesh: THREE.Mesh;
  private windowKeyLight: THREE.DirectionalLight;
  private warmAlcoveRimLight: THREE.DirectionalLight;
  private dustPoints: THREE.Points | null = null;
  private dustSeeds = new Float32Array(0);
  private dustCount = 64;
  private cameraSwoopOffset = 0;
  private cameraSwoopVel = 0;

  private rigs: GarmentRig[] = [];
  private sharedFrontGeom: THREE.PlaneGeometry;
  private sharedBackGeom: THREE.PlaneGeometry;
  private sharedTagGeom: THREE.BoxGeometry;
  private sharedCordGeom: THREE.CylinderGeometry;
  private sharedShadowGeom: THREE.PlaneGeometry;
  private sharedHitGeom: THREE.PlaneGeometry;
  private sharedCollarGeom: THREE.TorusGeometry;
  private collarMat: THREE.MeshStandardMaterial;

  private width = 1280;
  private height = 720;
  private mode: StorefrontViewMode = 'rail';
  private activeIndex = 0;
  private hoveredIndex: number | null = null;
  private railSpacing = 1.66;

  private focusMix = 0; // 0 = rail, 1 = inspector
  private gridTransitionMix = 0; // 0 = visible on rail, 1 = morphed into grid
  private railScrollX = 0;
  private railOffsetDelta = 0;
  private railVelocityX = 0;

  private pointerNormX = 0;
  private pointerNormY = 0;
  private isPointerDown = false;
  private pointerLastX = 0;
  private pointerMovedDist = 0;
  private lastHoverCheckMs = 0;

  private reducedMotion = false;
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private callbacks: StorefrontSceneCallbacks;

  private rafId = 0;
  private lastTimeMs = performance.now();
  private disposed = false;
  private unsubscribePhotos: (() => void) | null = null;
  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    products: Product[],
    selectedColors: Record<string, { name: string; hex: string }>,
    callbacks: StorefrontSceneCallbacks = {}
  ) {
    this.container = container;
    this.callbacks = callbacks;

    if (typeof window !== 'undefined' && window.matchMedia) {
      this.reducedMotion = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
      ).matches;
    }

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'pan-y';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 40);
    this.camera.position.set(0, 0.08, 4.5);

    // Luxury showroom 3-point lighting matching the warm alcove & left daylight window
    const hemi = new THREE.HemisphereLight(0xf4f1ea, 0x16181e, 1.25);
    this.windowKeyLight = new THREE.DirectionalLight(0xfbf9f4, 1.35);
    this.windowKeyLight.position.set(-3.8, 3.2, 4.4);
    this.warmAlcoveRimLight = new THREE.DirectionalLight(0xffd699, 0.95);
    this.warmAlcoveRimLight.position.set(0.4, 3.1, -2.4);
    const sideFill = new THREE.DirectionalLight(0xcbd5e1, 0.45);
    sideFill.position.set(3.2, 1.0, 2.8);
    this.scene.add(hemi, this.windowKeyLight, this.warmAlcoveRimLight, sideFill);

    // Subtle 3D floating champagne dust motes for atmospheric showroom depth
    this.initAmbientDust();

    // Shared geometries
    this.sharedFrontGeom = createSculptedGarmentGeometry(false);
    this.sharedBackGeom = createSculptedGarmentGeometry(true);
    this.sharedTagGeom = new THREE.BoxGeometry(0.16, 0.26, 0.012);
    this.sharedCordGeom = new THREE.CylinderGeometry(0.0025, 0.0025, 0.14, 6);
    this.sharedShadowGeom = new THREE.PlaneGeometry(1.18, 0.44);
    this.sharedHitGeom = new THREE.PlaneGeometry(1.18, 1.42);
    this.sharedCollarGeom = new THREE.TorusGeometry(0.032, 0.006, 8, 18);
    this.collarMat = new THREE.MeshStandardMaterial({
      color: 0xc6b69b,
      metalness: 0.92,
      roughness: 0.22,
    });

    // Horizontal brushed gunmetal clothing rail bar
    this.railGroup = new THREE.Group();
    const railBarGeom = new THREE.CylinderGeometry(0.024, 0.024, 24, 28);
    railBarGeom.rotateZ(Math.PI / 2);
    const railBarMat = new THREE.MeshStandardMaterial({
      color: 0x3b3e47,
      metalness: 0.94,
      roughness: 0.18,
    });
    this.railBarMesh = new THREE.Mesh(railBarGeom, railBarMat);
    this.railBarMesh.position.set(0, 0.72, 0);
    this.railGroup.add(this.railBarMesh);

    // Subtle warm top highlight filament mimicking alcove LED grazing the metal bar
    const highlightGeom = new THREE.CylinderGeometry(0.006, 0.006, 24, 12);
    highlightGeom.rotateZ(Math.PI / 2);
    const highlightMat = new THREE.MeshBasicMaterial({
      color: 0xffe4bd,
      transparent: true,
      opacity: 0.32,
    });
    const highlightMesh = new THREE.Mesh(highlightGeom, highlightMat);
    highlightMesh.position.set(0, 0.742, 0.008);
    this.railGroup.add(highlightMesh);

    this.scene.add(this.railGroup);

    this.buildGarments(products, selectedColors);

    preloadGarmentPhotos();
    this.unsubscribePhotos = subscribeGarmentPhotosLoaded(() => {
      this.refreshAllTextures();
    });

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);

    this.attachEvents();
    this.lastTimeMs = performance.now();
    this.animate();
  }

  private initAmbientDust(): void {
    const positions = new Float32Array(this.dustCount * 3);
    const colors = new Float32Array(this.dustCount * 3);
    this.dustSeeds = new Float32Array(this.dustCount * 2);

    const champagne = new THREE.Color(0xc6b69b);
    const warmWhite = new THREE.Color(0xf4f1ea);

    for (let i = 0; i < this.dustCount; i++) {
      const i3 = i * 3;
      positions[i3] = (Math.random() - 0.5) * 11;
      positions[i3 + 1] = (Math.random() - 0.5) * 4.2;
      positions[i3 + 2] = -1.8 + Math.random() * 4.2;

      const mixTone = champagne.clone().lerp(warmWhite, Math.random());
      colors[i3] = mixTone.r;
      colors[i3 + 1] = mixTone.g;
      colors[i3 + 2] = mixTone.b;

      this.dustSeeds[i * 2] = Math.random() * Math.PI * 2;
      this.dustSeeds[i * 2 + 1] = 0.03 + Math.random() * 0.055;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.PointsMaterial({
      map: getDustParticleTexture(),
      size: 0.06,
      sizeAttenuation: true,
      transparent: true,
      opacity: this.reducedMotion ? 0 : 0.24,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    });

    this.dustPoints = new THREE.Points(geom, mat);
    this.dustPoints.visible = !this.reducedMotion;
    this.scene.add(this.dustPoints);
  }

  private buildGarments(
    products: Product[],
    selectedColors: Record<string, { name: string; hex: string }>
  ): void {
    const shadowTex = getFloorShadowTexture();

    products.forEach((product, idx) => {
      const colorHex =
        selectedColors[product.id]?.hex ?? product.colors[0]?.hex ?? '#18181B';

      const slotGroup = new THREE.Group();
      const garmentPivot = new THREE.Group();
      garmentPivot.position.set(0, 0.72, 0);

      // Metallic spacer ring on the rail bar above each hanger
      const collarRing = new THREE.Mesh(this.sharedCollarGeom, this.collarMat);
      collarRing.rotation.y = Math.PI / 2;
      collarRing.position.set(0, 0.72, 0);
      slotGroup.add(collarRing);

      const hanger = createHangerMesh();
      hanger.position.set(0, -0.255, -0.015);
      garmentPivot.add(hanger);

      const frontMap = getThreeGarmentTexture(
        product.category,
        colorHex,
        false,
        product.imageUrl,
        Boolean(product.preserveOriginalColor)
      );
      const backMap = getThreeBackGarmentTexture(
        product.category,
        colorHex,
        false,
        product.imageUrl,
        Boolean(product.preserveOriginalColor)
      );
      const normalMap = getNormalMap(product.category);

      const frontMat = new THREE.MeshStandardMaterial({
        map: frontMap,
        normalMap,
        normalScale: new THREE.Vector2(0.88, 0.88),
        transparent: true,
        alphaTest: 0.04,
        roughness: product.category === 'jacket' ? 0.5 : 0.82,
        metalness: product.category === 'jacket' ? 0.08 : 0.02,
      });

      const backMat = new THREE.MeshStandardMaterial({
        map: backMap,
        normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        transparent: true,
        alphaTest: 0.04,
        roughness: product.category === 'jacket' ? 0.52 : 0.85,
        metalness: product.category === 'jacket' ? 0.06 : 0.02,
      });

      const frontMesh = new THREE.Mesh(this.sharedFrontGeom, frontMat);
      frontMesh.position.set(0, -0.77, 0);

      const backMesh = new THREE.Mesh(this.sharedBackGeom, backMat);
      backMesh.position.set(0, -0.77, 0);
      backMesh.rotation.y = Math.PI;

      garmentPivot.add(frontMesh, backMesh);

      // Swinging luxury hang-tag attached near collar in front of chest contour
      const tagPivot = new THREE.Group();
      tagPivot.position.set(0.16, -0.3, 0.135);

      const cordMat = new THREE.MeshStandardMaterial({
        color: 0x0f1115,
        roughness: 0.7,
      });
      const cordMesh = new THREE.Mesh(this.sharedCordGeom, cordMat);
      cordMesh.position.set(0, -0.07, 0);

      const tagMat = new THREE.MeshStandardMaterial({
        map: getHangTagTexture(product, colorHex),
        roughness: 0.36,
        metalness: 0.1,
        transparent: true,
      });
      const tagSideMat = new THREE.MeshStandardMaterial({
        color: 0x121419,
        roughness: 0.45,
        transparent: true,
      });
      const tagCard = new THREE.Mesh(this.sharedTagGeom, [
        tagSideMat,
        tagSideMat,
        tagSideMat,
        tagSideMat,
        tagMat,
        tagMat,
      ]);
      tagCard.position.set(0, -0.24, 0);
      tagPivot.add(cordMesh, tagCard);
      garmentPivot.add(tagPivot);

      // Invisible hit plane for smooth raycast clicking & hover detection
      const hitMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const hitMesh = new THREE.Mesh(this.sharedHitGeom, hitMat);
      hitMesh.position.set(0, -0.77, 0.14);
      hitMesh.userData.garmentIndex = idx;
      garmentPivot.add(hitMesh);

      // Soft studio floor shadow
      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const shadowMesh = new THREE.Mesh(this.sharedShadowGeom, shadowMat);
      shadowMesh.rotation.x = -Math.PI / 2;
      shadowMesh.position.set(0, -0.92, 0);

      slotGroup.add(garmentPivot, shadowMesh);
      this.scene.add(slotGroup);

      this.rigs.push({
        product,
        colorHex,
        slotGroup,
        garmentPivot,
        frontMat,
        backMat,
        tagPivot,
        tagMat,
        shadowMesh,
        hitMesh,
        collarRing,
        currentX: idx * this.railSpacing,
        currentY: 0,
        currentZ: idx === 0 ? 0.36 : -0.16,
        currentScale: idx === 0 ? 1.15 : 0.91,
        currentOpacity: 1,
        currentDim: idx === 0 ? 1 : 0.68,
        spinAngleY: 0,
        spinVelocityY: 0,
        swingAngleZ: 0,
        swingVelocityZ: 0,
        tagAngleZ: 0,
        tagVelocityZ: 0,
        phaseOffset: idx * 1.45,
      });
    });
  }

  refreshAllTextures(): void {
    for (const rig of this.rigs) {
      rig.frontMat.map = getThreeGarmentTexture(
        rig.product.category,
        rig.colorHex,
        true,
        rig.product.imageUrl,
        Boolean(rig.product.preserveOriginalColor)
      );
      rig.frontMat.needsUpdate = true;

      rig.backMat.map = getThreeBackGarmentTexture(
        rig.product.category,
        rig.colorHex,
        true,
        rig.product.imageUrl,
        Boolean(rig.product.preserveOriginalColor)
      );
      rig.backMat.needsUpdate = true;
    }
  }

  setProducts(
    products: Product[],
    selectedColors: Record<string, { name: string; hex: string }>
  ): void {
    const sameProducts =
      products.length === this.rigs.length &&
      products.every((p, i) => {
        const r = this.rigs[i].product;
        return (
          p.id === r.id &&
          p.imageUrl === r.imageUrl &&
          p.name === r.name &&
          p.price === r.price &&
          p.category === r.category &&
          p.sleeve_type === r.sleeve_type &&
          Boolean(p.preserveOriginalColor) === Boolean(r.preserveOriginalColor)
        );
      });

    if (sameProducts) {
      products.forEach((p, i) => {
        const nextHex =
          selectedColors[p.id]?.hex ?? p.colors[0]?.hex ?? '#18181B';
        if (nextHex !== this.rigs[i].colorHex) {
          this.updateGarmentColor(p.id, nextHex);
        }
      });
      return;
    }

    for (const rig of this.rigs) {
      this.scene.remove(rig.slotGroup);
      rig.frontMat.dispose();
      rig.backMat.dispose();
      rig.tagMat.dispose();
      (rig.shadowMesh.material as THREE.Material).dispose();
      (rig.hitMesh.material as THREE.Material).dispose();
    }
    this.rigs = [];
    this.activeIndex = Math.min(
      this.activeIndex,
      Math.max(0, products.length - 1)
    );
    this.hoveredIndex = null;
    this.railScrollX = -this.activeIndex * this.railSpacing;
    this.buildGarments(products, selectedColors);
  }

  updateGarmentColor(productId: string, colorHex: string): void {
    for (const rig of this.rigs) {
      if (rig.product.id === productId) {
        rig.colorHex = colorHex;
        rig.frontMat.map = getThreeGarmentTexture(
          rig.product.category,
          colorHex,
          false,
          rig.product.imageUrl,
          Boolean(rig.product.preserveOriginalColor)
        );
        rig.frontMat.needsUpdate = true;
        rig.backMat.map = getThreeBackGarmentTexture(
          rig.product.category,
          colorHex,
          false,
          rig.product.imageUrl,
          Boolean(rig.product.preserveOriginalColor)
        );
        rig.backMat.needsUpdate = true;
        rig.tagMat.map = getHangTagTexture(rig.product, colorHex);
        rig.tagMat.needsUpdate = true;
        rig.tagVelocityZ += 0.16;
      }
    }
  }

  setActiveIndex(index: number): void {
    if (this.rigs.length === 0) return;
    const clamped = clamp(index, 0, this.rigs.length - 1);
    if (clamped !== this.activeIndex) {
      const prevRig = this.rigs[this.activeIndex];
      if (prevRig) prevRig.spinAngleY = 0;
      const dir = clamped > this.activeIndex ? -1 : 1;
      this.activeIndex = clamped;
      const nextRig = this.rigs[this.activeIndex];
      if (nextRig) {
        nextRig.swingVelocityZ += dir * 0.22;
        nextRig.tagVelocityZ += dir * 0.26;
      }
      if (!this.reducedMotion) {
        this.cameraSwoopVel = clamp(this.cameraSwoopVel + 0.62, -0.5, 0.9);
      }
    }
  }

  setMode(mode: StorefrontViewMode): void {
    if (this.mode !== mode) {
      this.mode = mode;
      const activeRig = this.rigs[this.activeIndex];
      if (activeRig) {
        if (mode === 'rail') {
          activeRig.spinVelocityY = 0;
        } else {
          activeRig.tagVelocityZ += 0.18;
        }
      }
    }
  }

  setGridTransitionMix(mix: number): void {
    this.gridTransitionMix = clamp(mix, 0, 1);
  }

  resetInspectorRotation(): void {
    const activeRig = this.rigs[this.activeIndex];
    if (activeRig) {
      activeRig.spinAngleY = 0;
      activeRig.spinVelocityY = 0;
    }
  }

  private resize(): void {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private attachEvents(): void {
    const el = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      this.isPointerDown = true;
      this.pointerLastX = e.clientX;
      this.pointerMovedDist = 0;
      this.railVelocityX = 0;
      el.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      this.pointerNormX =
        ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      this.pointerNormY =
        -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);

      if (!this.isPointerDown) {
        // Lightweight hover raycast in rail mode
        const now = performance.now();
        if (
          this.mode === 'rail' &&
          this.gridTransitionMix < 0.25 &&
          now - this.lastHoverCheckMs > 36
        ) {
          this.lastHoverCheckMs = now;
          this.pointerNdc.set(this.pointerNormX, this.pointerNormY);
          this.raycaster.setFromCamera(this.pointerNdc, this.camera);
          const hits = this.raycaster.intersectObjects(
            this.rigs.map((r) => r.hitMesh),
            false
          );
          const nextHover =
            hits.length > 0
              ? (hits[0].object.userData.garmentIndex as number)
              : null;
          if (nextHover !== this.hoveredIndex) {
            this.hoveredIndex = nextHover;
            if (nextHover !== null && this.rigs[nextHover]) {
              this.rigs[nextHover].swingVelocityZ +=
                (this.pointerNormX >= 0 ? -1 : 1) * 0.08;
            }
            this.callbacks.onHoverIndex?.(nextHover);
            el.style.cursor = nextHover !== null ? 'pointer' : 'grab';
          }
        }
        return;
      }

      const dx = e.clientX - this.pointerLastX;
      this.pointerLastX = e.clientX;
      this.pointerMovedDist += Math.abs(dx);

      if (this.mode === 'inspector') {
        const activeRig = this.rigs[this.activeIndex];
        if (activeRig) {
          const rotDelta = (dx / Math.max(240, this.width)) * Math.PI * 2.25;
          activeRig.spinAngleY += rotDelta;
          activeRig.spinVelocityY = rotDelta * 0.5;
          activeRig.tagVelocityZ -= rotDelta * 0.35;
        }
      } else {
        const deltaX = dx * 0.0062;
        this.railOffsetDelta += deltaX;
        this.railVelocityX = deltaX;
        for (const rig of this.rigs) {
          rig.swingVelocityZ = clamp(
            rig.swingVelocityZ - deltaX * 0.9,
            -0.45,
            0.45
          );
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      if (el.hasPointerCapture(e.pointerId)) {
        el.releasePointerCapture(e.pointerId);
      }

      if (this.mode === 'rail') {
        const totalMove = this.railOffsetDelta + this.railVelocityX * 3.2;
        if (Math.abs(totalMove) > 0.22) {
          const step = Math.round(-totalMove / (this.railSpacing * 0.45));
          const clampedStep = clamp(
            step === 0 ? (totalMove > 0 ? -1 : 1) : step,
            -2,
            2
          );
          const nextIdx = clamp(
            this.activeIndex + clampedStep,
            0,
            this.rigs.length - 1
          );
          this.railOffsetDelta = 0;
          this.railVelocityX = 0;
          this.setActiveIndex(nextIdx);
          this.callbacks.onSelectIndex?.(nextIdx);
          return;
        }
        this.railOffsetDelta = 0;
        this.railVelocityX = 0;
      }

      // Click hit detection
      if (this.pointerMovedDist < 9 && this.mode === 'rail') {
        const rect = el.getBoundingClientRect();
        this.pointerNdc.x =
          ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        this.pointerNdc.y =
          -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
        this.raycaster.setFromCamera(this.pointerNdc, this.camera);

        const hits = this.raycaster.intersectObjects(
          this.rigs.map((r) => r.hitMesh),
          false
        );
        if (hits.length > 0) {
          const hitIdx = hits[0].object.userData.garmentIndex as number;
          if (hitIdx === this.activeIndex) {
            this.callbacks.onInspectIndex?.(hitIdx);
          } else {
            this.setActiveIndex(hitIdx);
            this.callbacks.onSelectIndex?.(hitIdx);
          }
        }
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (this.mode !== 'rail' || this.gridTransitionMix > 0.2) return;
      const delta =
        Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 10) return;
      e.preventDefault();
      const step = delta > 0 ? 1 : -1;
      const nextIdx = clamp(
        this.activeIndex + step,
        0,
        this.rigs.length - 1
      );
      if (nextIdx !== this.activeIndex) {
        this.setActiveIndex(nextIdx);
        this.callbacks.onSelectIndex?.(nextIdx);
      }
    };

    const onPointerLeave = () => {
      if (this.hoveredIndex !== null) {
        this.hoveredIndex = null;
        this.callbacks.onHoverIndex?.(null);
      }
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    el.addEventListener('pointerleave', onPointerLeave);
    el.addEventListener('wheel', onWheel, { passive: false });

    this.detachEvents = () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      el.removeEventListener('pointerleave', onPointerLeave);
      el.removeEventListener('wheel', onWheel);
    };
  }

  private detachEvents: () => void = () => {};

  private animate = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTimeMs) / 1000);
    this.lastTimeMs = now;
    const t = now * 0.001;

    const targetMix = this.mode === 'inspector' ? 1 : 0;
    const smoothRate = this.reducedMotion ? 24 : 8.5;
    this.focusMix += (targetMix - this.focusMix) * (1 - Math.exp(-smoothRate * dt));

    const isNarrow = this.width < 820;
    const aspect = this.width / Math.max(1, this.height);
    const portraitBoost =
      aspect < 1.0 ? clamp((1.0 - aspect) * 3.1, 0, 1.55) : 0;
    const gridMix = this.gridTransitionMix;

    // Gentle spring camera depth swoop on active garment switch + subtle lighting breath
    if (!this.reducedMotion) {
      const swoopForce =
        -this.cameraSwoopOffset * 20 - this.cameraSwoopVel * 7.2;
      this.cameraSwoopVel += swoopForce * dt;
      this.cameraSwoopOffset = clamp(
        this.cameraSwoopOffset + this.cameraSwoopVel * dt,
        -0.08,
        0.22
      );
      this.warmAlcoveRimLight.intensity = 0.95 + Math.sin(t * 0.72) * 0.16;
      this.windowKeyLight.intensity = 1.35 + Math.cos(t * 0.54) * 0.09;
    } else {
      this.cameraSwoopOffset = 0;
      this.cameraSwoopVel = 0;
    }

    // Smooth camera position across Rail, Inspector, and Grid transition (adapts cleanly for portrait phones)
    const parallaxFactor = this.reducedMotion ? 0 : 1 - this.focusMix;
    const idleCamY = this.reducedMotion
      ? 0
      : Math.sin(t * 0.55) * 0.018 * parallaxFactor;
    const idleCamX = this.reducedMotion
      ? 0
      : Math.cos(t * 0.38) * 0.024 * parallaxFactor;
    const targetCamZ =
      (4.5 + portraitBoost) * (1 - this.focusMix) +
      (isNarrow ? 3.55 + portraitBoost * 0.65 : 2.95) * this.focusMix +
      this.cameraSwoopOffset * (1 - this.focusMix) +
      gridMix * 1.1;
    const targetCamY =
      (0.08 + this.pointerNormY * 0.035 * parallaxFactor + idleCamY) *
        (1 - this.focusMix) +
      0.02 * this.focusMix +
      gridMix * 0.25;
    const targetCamX = this.pointerNormX * 0.09 * parallaxFactor + idleCamX;
    this.camera.position.set(targetCamX, targetCamY, targetCamZ);
    const lookAtY = isNarrow
      ? -0.23 - 0.1 * this.focusMix
      : -0.04;
    this.camera.lookAt(0, lookAtY, 0);

    // Inertial rail offset & counter-parallax emission
    const targetScrollX =
      -this.activeIndex * this.railSpacing + this.railOffsetDelta;
    this.railScrollX +=
      (targetScrollX - this.railScrollX) *
      (1 - Math.exp(-(this.reducedMotion ? 25 : 10.5) * dt));
    this.callbacks.onRailPan?.(this.railScrollX);

    // Update 3D floating champagne dust motes
    if (this.dustPoints && !this.reducedMotion) {
      const posAttr = this.dustPoints.geometry.getAttribute(
        'position'
      ) as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < this.dustCount; i++) {
        const i3 = i * 3;
        const phase = this.dustSeeds[i * 2];
        const speed = this.dustSeeds[i * 2 + 1];
        arr[i3] += Math.sin(t * 0.55 + phase) * 0.028 * dt;
        arr[i3 + 1] += speed * dt;
        if (arr[i3 + 1] > 2.2) {
          arr[i3 + 1] = -2.2;
        }
      }
      posAttr.needsUpdate = true;
      const dustMat = this.dustPoints.material as THREE.PointsMaterial;
      dustMat.opacity = clamp((1 - gridMix * 1.15) * 0.24, 0, 0.24);
      this.dustPoints.visible = dustMat.opacity > 0.01;
    }

    // Rail bar rises gently in inspector or during Rail -> Catalog transition
    this.railGroup.position.y = this.focusMix * 0.14 + gridMix * 0.72;
    this.railBarMesh.position.z = -this.focusMix * 0.04 - gridMix * 0.4;
    this.railGroup.visible = gridMix < 0.96;

    const inspectorOffsetX = isNarrow ? 0 : -0.48;

    this.rigs.forEach((rig, idx) => {
      const isActive = idx === this.activeIndex;
      const isHovered = idx === this.hoveredIndex && this.mode === 'rail';
      const baseRailX = idx * this.railSpacing + this.railScrollX;

      let targetX = baseRailX;
      let targetY = gridMix * (0.48 + (idx % 2) * 0.12);
      let targetZ = isActive ? 0.38 : isHovered ? 0.1 : -0.18;
      let targetScale = isActive ? 1.15 : isHovered ? 1.02 : 0.91;
      let targetOpacity = (isActive ? 1 : isHovered ? 0.94 : 0.8) * (1 - gridMix * 1.15);
      let targetDim = isActive ? 1 : isHovered ? 0.92 : 0.68;

      if (gridMix > 0.001) {
        targetX += (idx - this.activeIndex) * gridMix * 0.45;
        targetZ -= gridMix * 0.85;
        targetScale *= 1 - gridMix * 0.18;
      }

      if (this.focusMix > 0.001) {
        if (isActive) {
          targetX =
            baseRailX * (1 - this.focusMix) + inspectorOffsetX * this.focusMix;
          targetZ = 0.38 * (1 - this.focusMix) + 0.46 * this.focusMix;
          targetScale = 1.15 * (1 - this.focusMix) + 1.24 * this.focusMix;
          targetDim = 1;
        } else {
          const pushDir = idx < this.activeIndex ? -1 : 1;
          targetX = baseRailX + pushDir * 2.3 * this.focusMix;
          targetZ = -0.18 - 0.5 * this.focusMix;
          targetScale = 0.91 * (1 - 0.2 * this.focusMix);
          targetOpacity = Math.max(0, targetOpacity * (1 - this.focusMix * 1.5));
        }
      }

      const lerpAlpha = 1 - Math.exp(-(this.reducedMotion ? 24 : 10.5) * dt);
      rig.currentX += (targetX - rig.currentX) * lerpAlpha;
      rig.currentY += (targetY - rig.currentY) * lerpAlpha;
      rig.currentZ += (targetZ - rig.currentZ) * lerpAlpha;
      rig.currentScale += (targetScale - rig.currentScale) * lerpAlpha;
      rig.currentOpacity +=
        (clamp(targetOpacity, 0, 1) - rig.currentOpacity) * lerpAlpha;
      rig.currentDim += (targetDim - rig.currentDim) * lerpAlpha;

      rig.slotGroup.position.set(rig.currentX, rig.currentY, rig.currentZ);
      rig.slotGroup.scale.setScalar(rig.currentScale);
      rig.slotGroup.visible = rig.currentOpacity > 0.02;

      rig.frontMat.opacity = rig.currentOpacity;
      rig.frontMat.color.setRGB(rig.currentDim, rig.currentDim, rig.currentDim);
      rig.backMat.opacity = rig.currentOpacity;
      rig.backMat.color.setRGB(
        rig.currentDim * 0.94,
        rig.currentDim * 0.94,
        rig.currentDim * 0.94
      );
      rig.tagMat.opacity = rig.currentOpacity;
      rig.collarRing.visible = this.focusMix < 0.5 && gridMix < 0.5;
      (rig.shadowMesh.material as THREE.MeshBasicMaterial).opacity =
        0.85 * rig.currentOpacity * (isActive ? 1 : 0.6);

      // Pendulum garment swing physics
      if (!this.reducedMotion) {
        const swingForce = -rig.swingAngleZ * 22 - rig.swingVelocityZ * 4.8;
        rig.swingVelocityZ += swingForce * dt;
        rig.swingAngleZ += rig.swingVelocityZ * dt;
      } else {
        rig.swingAngleZ = 0;
        rig.swingVelocityZ = 0;
      }

      if (this.mode === 'inspector' && isActive) {
        if (!this.isPointerDown) {
          rig.spinAngleY += rig.spinVelocityY;
          rig.spinVelocityY *= Math.exp(-4.5 * dt);
        }
        const idleTiltX = this.reducedMotion
          ? 0
          : Math.sin(t * 1.3 + rig.phaseOffset) * 0.018;
        rig.garmentPivot.rotation.set(
          idleTiltX,
          rig.spinAngleY + (this.reducedMotion ? 0 : this.pointerNormX * 0.14),
          rig.swingAngleZ * 0.5
        );
      } else {
        rig.spinAngleY *= Math.exp(-7 * dt);
        const hoverYaw = this.reducedMotion
          ? 0
          : isActive
            ? this.pointerNormX * 0.2
            : isHovered
              ? this.pointerNormX * 0.26
              : 0;
        const idleSwayZ = this.reducedMotion
          ? 0
          : Math.sin(t * 1.3 + rig.phaseOffset) * 0.016;
        const idleSwayY = this.reducedMotion
          ? 0
          : Math.cos(t * 1.05 + rig.phaseOffset) * 0.04;
        rig.garmentPivot.rotation.set(
          0,
          rig.spinAngleY + hoverYaw + idleSwayY,
          rig.swingAngleZ + idleSwayZ
        );
      }

      // Secondary spring physics for dangling luxury hang-tag
      if (!this.reducedMotion) {
        const springForce = -rig.tagAngleZ * 26 - rig.tagVelocityZ * 5.2;
        rig.tagVelocityZ += springForce * dt;
        rig.tagAngleZ += rig.tagVelocityZ * dt;
        rig.tagPivot.rotation.z =
          rig.tagAngleZ + Math.sin(t * 2.0 + rig.phaseOffset) * 0.03;
        rig.tagPivot.rotation.x = Math.cos(t * 1.6 + rig.phaseOffset) * 0.035;
      } else {
        rig.tagPivot.rotation.set(0, 0, 0);
      }
    });

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.detachEvents();
    this.resizeObserver.disconnect();
    this.unsubscribePhotos?.();

    for (const rig of this.rigs) {
      rig.frontMat.dispose();
      rig.backMat.dispose();
      rig.tagMat.dispose();
      (rig.shadowMesh.material as THREE.Material).dispose();
      (rig.hitMesh.material as THREE.Material).dispose();
    }
    this.sharedFrontGeom.dispose();
    this.sharedBackGeom.dispose();
    this.sharedTagGeom.dispose();
    this.sharedCordGeom.dispose();
    this.sharedShadowGeom.dispose();
    this.sharedHitGeom.dispose();
    this.sharedCollarGeom.dispose();
    this.collarMat.dispose();
    this.railBarMesh.geometry.dispose();
    (this.railBarMesh.material as THREE.Material).dispose();
    if (this.dustPoints) {
      this.dustPoints.geometry.dispose();
      (this.dustPoints.material as THREE.Material).dispose();
    }
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
