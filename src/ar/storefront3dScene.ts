import * as THREE from 'three';
import type { GarmentType, Product } from '../types/product';
import { getThreeGarmentTexture } from './garmentMeshes';
import {
  getPhotographicGarmentCanvas,
  isGarmentPhotoLoaded,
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
  currentX: number;
  currentZ: number;
  currentScale: number;
  currentOpacity: number;
  spinAngleY: number;
  spinVelocityY: number;
  tagAngleZ: number;
  tagVelocityZ: number;
  phaseOffset: number;
}

const backTextureCache = new Map<string, THREE.CanvasTexture>();
const tagTextureCache = new Map<string, THREE.CanvasTexture>();
const normalMapCache = new Map<GarmentType, THREE.Texture>();
const textureLoader = new THREE.TextureLoader();

let floorShadowTexture: THREE.CanvasTexture | null = null;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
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
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 120);
  grad.addColorStop(0, 'rgba(15, 23, 42, 0.24)');
  grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.09)');
  grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  floorShadowTexture = new THREE.CanvasTexture(canvas);
  return floorShadowTexture;
}

function getBackGarmentTexture(
  type: GarmentType,
  colorHex: string,
  forceRefresh = false
): THREE.CanvasTexture {
  const loadedFlag = isGarmentPhotoLoaded(type) ? '1' : '0';
  const key = `${type}:${colorHex.toLowerCase()}:${loadedFlag}`;
  const existing = backTextureCache.get(key);
  if (existing && !forceRefresh) return existing;

  const frontCanvas = getPhotographicGarmentCanvas(type, colorHex);
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Mirror horizontally for back silhouette, then softly cover center chest details
  ctx.save();
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frontCanvas, 0, 0, size, size);
  ctx.restore();

  // Sample clean upper-chest fabric patch from left chest and blend over neckline/placket/zipper
  const patch = document.createElement('canvas');
  patch.width = 64;
  patch.height = 64;
  const pctx = patch.getContext('2d')!;
  pctx.drawImage(
    frontCanvas,
    frontCanvas.width * 0.31,
    frontCanvas.height * 0.28,
    frontCanvas.width * 0.14,
    frontCanvas.height * 0.16,
    0,
    0,
    64,
    64
  );

  // Fill scooped front neck opening on back view with raised collar fabric
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(size * 0.5, size * 0.165, size * 0.135, size * 0.085, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(patch, size * 0.34, size * 0.07, size * 0.32, size * 0.2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.fillRect(size * 0.34, size * 0.07, size * 0.32, size * 0.2);
  ctx.restore();

  if (type === 'polo' || type === 'jacket' || type === 'hoodie') {
    // Smooth center vertical placket/zipper/drawstrings on back view
    const centerStrip = ctx.createLinearGradient(size * 0.41, 0, size * 0.59, 0);
    centerStrip.addColorStop(0, 'rgba(0,0,0,0)');
    centerStrip.addColorStop(0.25, 'rgba(0,0,0,1)');
    centerStrip.addColorStop(0.75, 'rgba(0,0,0,1)');
    centerStrip.addColorStop(1, 'rgba(0,0,0,0)');

    const stripCanvas = document.createElement('canvas');
    stripCanvas.width = size;
    stripCanvas.height = size;
    const sctx = stripCanvas.getContext('2d')!;
    sctx.drawImage(patch, size * 0.41, size * 0.16, size * 0.18, size * 0.78);
    sctx.globalCompositeOperation = 'destination-in';
    sctx.fillStyle = centerStrip;
    sctx.fillRect(size * 0.41, size * 0.16, size * 0.18, size * 0.78);

    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.drawImage(stripCanvas, 0, 0);
    ctx.restore();

    // Subtle back collar/hood shading
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = 'rgba(235, 238, 242, 1)';
    ctx.fillRect(0, 0, size, size);
    ctx.restore();
  }

  // Mask strictly to mirrored silhouette alpha (plus closed back collar top)
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  ctx.translate(size, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(frontCanvas, 0, 0, size, size);
  ctx.restore();

  const tex = existing ?? new THREE.CanvasTexture(canvas);
  tex.image = canvas;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;

  backTextureCache.set(key, tex);
  return tex;
}

function getHangTagTexture(product: Product, colorHex: string): THREE.CanvasTexture {
  const key = `${product.id}:${colorHex.toLowerCase()}`;
  const existing = tagTextureCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 420;
  const ctx = canvas.getContext('2d')!;

  // Matte black streetwear hang-tag
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 256, 420);

  // Inner subtle border
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, 236, 400);

  // Hole punch eyelet at top
  ctx.beginPath();
  ctx.arc(128, 34, 11, 0, Math.PI * 2);
  ctx.fillStyle = '#E2E8F0';
  ctx.fill();
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Acid-lime brand pill
  ctx.save();
  ctx.translate(128, 96);
  ctx.rotate(-0.08);
  ctx.fillStyle = '#C8F904';
  ctx.beginPath();
  ctx.ellipse(0, 0, 74, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#090D16';
  ctx.font = '900 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VTON', 0, 2);
  ctx.restore();

  // Category label
  ctx.fillStyle = '#94A3B8';
  ctx.font = '700 18px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(product.categoryLabel.toUpperCase(), 128, 164);

  // Price
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 32px system-ui, sans-serif';
  ctx.fillText(`PKR ${product.price.toLocaleString()}`, 128, 214);

  // Color dot + Sleeve badge
  ctx.beginPath();
  ctx.arc(128, 266, 16, 0, Math.PI * 2);
  ctx.fillStyle = colorHex;
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 15px ui-monospace, monospace';
  ctx.fillText(
    product.sleeve_type === 'half' ? 'HALF SLEEVE' : 'FULL SLEEVE',
    128,
    316
  );

  // Barcode-style footer graphic
  ctx.fillStyle = '#E2E8F0';
  let bx = 38;
  for (let i = 0; i < 24; i++) {
    const bw = i % 3 === 0 ? 5 : i % 2 === 0 ? 3 : 2;
    ctx.fillRect(bx, 344, bw, 36);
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

  // Curved matte black hanger body
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.31, -0.08, 0),
    new THREE.Vector3(-0.16, 0.02, 0.015),
    new THREE.Vector3(0, 0.075, 0.02),
    new THREE.Vector3(0.16, 0.02, 0.015),
    new THREE.Vector3(0.31, -0.08, 0),
  ]);
  const bodyGeom = new THREE.TubeGeometry(curve, 28, 0.016, 10, false);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x111827,
    roughness: 0.45,
    metalness: 0.25,
  });
  const bodyMesh = new THREE.Mesh(bodyGeom, bodyMat);
  hanger.add(bodyMesh);

  // Brushed chrome hook gripping the rail bar
  const hookCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.07, 0.01),
    new THREE.Vector3(0, 0.21, 0.01),
    new THREE.Vector3(0.028, 0.27, 0.01),
    new THREE.Vector3(0, 0.305, -0.015),
    new THREE.Vector3(-0.026, 0.275, -0.025),
  ]);
  const hookGeom = new THREE.TubeGeometry(hookCurve, 22, 0.0085, 8, false);
  const hookMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.16,
    metalness: 0.92,
  });
  const hookMesh = new THREE.Mesh(hookGeom, hookMat);
  hanger.add(hookMesh);

  return hanger;
}

function createSculptedGarmentGeometry(isBack = false): THREE.PlaneGeometry {
  const geom = new THREE.PlaneGeometry(1.32, 1.32, 42, 42);
  const pos = geom.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const nx = clamp(vx / 0.52, -1.35, 1.35);
    const ny = clamp(vy / 0.66, -1, 1);

    const chestBell = Math.cos(clamp(nx * 1.35, -1.5, 1.5)) * 0.082;
    const upperFullness = Math.exp(-Math.pow((ny - 0.25) / 0.45, 2)) * 0.032;
    const foldWave = Math.sin(vx * 16 + vy * 5) * 0.0055;
    const zVal = 0.016 + chestBell + upperFullness + foldWave;

    pos.setZ(i, isBack ? -zVal * 0.8 : zVal);
  }
  geom.computeVertexNormals();
  return geom;
}

export interface StorefrontSceneCallbacks {
  onSelectIndex?: (index: number) => void;
  onInspectIndex?: (index: number) => void;
}

export class Storefront3DScene {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private railGroup: THREE.Group;
  private railBarMesh: THREE.Mesh;

  private rigs: GarmentRig[] = [];
  private sharedFrontGeom: THREE.PlaneGeometry;
  private sharedBackGeom: THREE.PlaneGeometry;
  private sharedTagGeom: THREE.BoxGeometry;
  private sharedCordGeom: THREE.CylinderGeometry;
  private sharedShadowGeom: THREE.PlaneGeometry;
  private sharedHitGeom: THREE.PlaneGeometry;

  private width = 1280;
  private mode: StorefrontViewMode = 'rail';
  private activeIndex = 0;
  private railSpacing = 1.68;

  private focusMix = 0; // 0 = rail, 1 = inspector
  private railScrollX = 0;
  private dragOffsetX = 0;

  private pointerNormX = 0;
  private pointerNormY = 0;
  private isPointerDown = false;
  private pointerLastX = 0;
  private pointerMovedDist = 0;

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

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 40);
    this.camera.position.set(0, 0.08, 4.55);

    // Gallery studio lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.45);
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(2.4, 3.8, 4.2);
    const fill = new THREE.DirectionalLight(0xe0f2fe, 0.55);
    fill.position.set(-3.2, 1.5, 2.5);
    const rim = new THREE.DirectionalLight(0xfef9c3, 0.35);
    rim.position.set(0.5, 2.5, -3.5);
    this.scene.add(hemi, key, fill, rim);

    // Shared geometries
    this.sharedFrontGeom = createSculptedGarmentGeometry(false);
    this.sharedBackGeom = createSculptedGarmentGeometry(true);
    this.sharedTagGeom = new THREE.BoxGeometry(0.16, 0.26, 0.012);
    this.sharedCordGeom = new THREE.CylinderGeometry(0.0025, 0.0025, 0.14, 6);
    this.sharedShadowGeom = new THREE.PlaneGeometry(1.15, 0.42);
    this.sharedHitGeom = new THREE.PlaneGeometry(1.15, 1.38);

    // Chrome clothing rail bar
    this.railGroup = new THREE.Group();
    const railBarGeom = new THREE.CylinderGeometry(0.022, 0.022, 24, 24);
    railBarGeom.rotateZ(Math.PI / 2);
    const railBarMat = new THREE.MeshStandardMaterial({
      color: 0xdbe2ea,
      metalness: 0.92,
      roughness: 0.16,
    });
    this.railBarMesh = new THREE.Mesh(railBarGeom, railBarMat);
    this.railBarMesh.position.set(0, 0.72, 0);
    this.railGroup.add(this.railBarMesh);

    // Subtle brushed rack collars along the bar
    this.scene.add(this.railGroup);

    // Build garment rigs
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
      garmentPivot.position.set(0, 0.72, 0); // Pivot right at rail hook!

      const hanger = createHangerMesh();
      hanger.position.set(0, -0.295, 0);
      garmentPivot.add(hanger);

      const frontMap = getThreeGarmentTexture(product.category, colorHex);
      const backMap = getBackGarmentTexture(product.category, colorHex);
      const normalMap = getNormalMap(product.category);

      const frontMat = new THREE.MeshStandardMaterial({
        map: frontMap,
        normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        transparent: true,
        alphaTest: 0.04,
        roughness: product.category === 'jacket' ? 0.52 : 0.84,
        metalness: product.category === 'jacket' ? 0.08 : 0.02,
      });

      const backMat = new THREE.MeshStandardMaterial({
        map: backMap,
        normalMap,
        normalScale: new THREE.Vector2(0.7, 0.7),
        transparent: true,
        alphaTest: 0.04,
        roughness: product.category === 'jacket' ? 0.54 : 0.86,
        metalness: product.category === 'jacket' ? 0.06 : 0.02,
      });

      const frontMesh = new THREE.Mesh(this.sharedFrontGeom, frontMat);
      frontMesh.position.set(0, -0.77, 0);

      const backMesh = new THREE.Mesh(this.sharedBackGeom, backMat);
      backMesh.position.set(0, -0.77, 0);
      backMesh.rotation.y = Math.PI;

      garmentPivot.add(frontMesh, backMesh);

      // Swinging 3D hang-tag attached near right collar in front of chest contour
      const tagPivot = new THREE.Group();
      tagPivot.position.set(0.16, -0.30, 0.135);

      const cordMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.7,
      });
      const cordMesh = new THREE.Mesh(this.sharedCordGeom, cordMat);
      cordMesh.position.set(0, -0.07, 0);

      const tagMat = new THREE.MeshStandardMaterial({
        map: getHangTagTexture(product, colorHex),
        roughness: 0.38,
        metalness: 0.08,
        transparent: true,
      });
      const tagSideMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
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

      // Invisible hit plane for smooth raycast clicking
      const hitMat = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const hitMesh = new THREE.Mesh(this.sharedHitGeom, hitMat);
      hitMesh.position.set(0, -0.77, 0.12);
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
        currentX: idx * this.railSpacing,
        currentZ: 0,
        currentScale: idx === 0 ? 1.12 : 0.94,
        currentOpacity: 1,
        spinAngleY: 0,
        spinVelocityY: 0,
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
        true
      );
      rig.frontMat.needsUpdate = true;

      rig.backMat.map = getBackGarmentTexture(
        rig.product.category,
        rig.colorHex,
        true
      );
      rig.backMat.needsUpdate = true;
    }
  }

  setProducts(
    products: Product[],
    selectedColors: Record<string, { name: string; hex: string }>
  ): void {
    // Update existing colors when product list matches; rebuild if filtered list changed
    const sameIds =
      products.length === this.rigs.length &&
      products.every((p, i) => p.id === this.rigs[i].product.id);

    if (sameIds) {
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
    this.activeIndex = 0;
    this.railScrollX = 0;
    this.buildGarments(products, selectedColors);
  }

  updateGarmentColor(productId: string, colorHex: string): void {
    for (const rig of this.rigs) {
      if (rig.product.id === productId) {
        rig.colorHex = colorHex;
        rig.frontMat.map = getThreeGarmentTexture(rig.product.category, colorHex);
        rig.frontMat.needsUpdate = true;
        rig.backMat.map = getBackGarmentTexture(rig.product.category, colorHex);
        rig.backMat.needsUpdate = true;
        rig.tagMat.map = getHangTagTexture(rig.product, colorHex);
        rig.tagMat.needsUpdate = true;
        // Little celebratory tag swing when color changes
        rig.tagVelocityZ += 0.14;
      }
    }
  }

  setActiveIndex(index: number): void {
    if (this.rigs.length === 0) return;
    const clamped = clamp(index, 0, this.rigs.length - 1);
    if (clamped !== this.activeIndex) {
      const prevRig = this.rigs[this.activeIndex];
      if (prevRig) prevRig.spinAngleY = 0;
      this.activeIndex = clamped;
      const nextRig = this.rigs[this.activeIndex];
      if (nextRig) nextRig.tagVelocityZ += 0.12;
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
          activeRig.tagVelocityZ += 0.16;
        }
      }
    }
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
      el.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      this.pointerNormX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      this.pointerNormY = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);

      if (!this.isPointerDown) return;

      const dx = e.clientX - this.pointerLastX;
      this.pointerLastX = e.clientX;
      this.pointerMovedDist += Math.abs(dx);

      if (this.mode === 'inspector') {
        const activeRig = this.rigs[this.activeIndex];
        if (activeRig) {
          const rotDelta = (dx / Math.max(240, this.width)) * Math.PI * 2.2;
          activeRig.spinAngleY += rotDelta;
          activeRig.spinVelocityY = rotDelta * 0.45;
          activeRig.tagVelocityZ -= rotDelta * 0.35;
        }
      } else {
        this.dragOffsetX += dx * 0.0055;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.isPointerDown) return;
      this.isPointerDown = false;
      if (el.hasPointerCapture(e.pointerId)) {
        el.releasePointerCapture(e.pointerId);
      }

      if (this.mode === 'rail' && Math.abs(this.dragOffsetX) > 0.25) {
        const step = this.dragOffsetX > 0 ? -1 : 1;
        const nextIdx = clamp(this.activeIndex + step, 0, this.rigs.length - 1);
        this.dragOffsetX = 0;
        this.setActiveIndex(nextIdx);
        this.callbacks.onSelectIndex?.(nextIdx);
        return;
      }
      this.dragOffsetX = 0;

      // Treat short press as click -> raycast hit garment
      if (this.pointerMovedDist < 8 && this.mode === 'rail') {
        const rect = el.getBoundingClientRect();
        this.pointerNdc.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
        this.pointerNdc.y = -(((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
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
      if (this.mode !== 'rail') return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 12) return;
      e.preventDefault();
      const step = delta > 0 ? 1 : -1;
      const nextIdx = clamp(this.activeIndex + step, 0, this.rigs.length - 1);
      if (nextIdx !== this.activeIndex) {
        this.setActiveIndex(nextIdx);
        this.callbacks.onSelectIndex?.(nextIdx);
      }
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    el.addEventListener('wheel', onWheel, { passive: false });

    this.detachEvents = () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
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

    // Smoothly transition between Rail View (0) and Piece Inspector View (1)
    const targetMix = this.mode === 'inspector' ? 1 : 0;
    this.focusMix += (targetMix - this.focusMix) * (1 - Math.exp(-8 * dt));

    // Smooth camera glide
    const isNarrow = this.width < 820;
    const targetCamZ =
      4.55 * (1 - this.focusMix) + (isNarrow ? 3.55 : 2.92) * this.focusMix;
    const targetCamY =
      (0.08 + this.pointerNormY * 0.04) * (1 - this.focusMix) +
      0.02 * this.focusMix;
    const targetCamX = this.pointerNormX * 0.08 * (1 - this.focusMix);
    this.camera.position.set(targetCamX, targetCamY, targetCamZ);
    this.camera.lookAt(0, -0.04, 0);

    // Rail horizontal scroll offset
    const targetScrollX = -this.activeIndex * this.railSpacing + this.dragOffsetX;
    this.railScrollX += (targetScrollX - this.railScrollX) * (1 - Math.exp(-10 * dt));

    // Rail bar subtly recedes in inspector view while keeping hook anchored
    this.railGroup.position.y = this.focusMix * 0.14;
    this.railBarMesh.position.z = -this.focusMix * 0.04;

    const inspectorOffsetX = isNarrow ? 0 : -0.48;

    this.rigs.forEach((rig, idx) => {
      const isActive = idx === this.activeIndex;
      const baseRailX = idx * this.railSpacing + this.railScrollX;

      let targetX = baseRailX;
      let targetZ = isActive ? 0.24 : -0.08;
      let targetScale = isActive ? 1.13 : 0.92;
      let targetOpacity = 1;

      if (this.focusMix > 0.001) {
        if (isActive) {
          targetX =
            baseRailX * (1 - this.focusMix) + inspectorOffsetX * this.focusMix;
          targetZ = 0.24 * (1 - this.focusMix) + 0.42 * this.focusMix;
          targetScale = 1.13 * (1 - this.focusMix) + 1.24 * this.focusMix;
        } else {
          const pushDir = idx < this.activeIndex ? -1 : 1;
          targetX = baseRailX + pushDir * 2.2 * this.focusMix;
          targetZ = -0.08 - 0.5 * this.focusMix;
          targetScale = 0.92 * (1 - 0.2 * this.focusMix);
          targetOpacity = Math.max(0, 1 - this.focusMix * 1.45);
        }
      }

      const lerpAlpha = 1 - Math.exp(-10 * dt);
      rig.currentX += (targetX - rig.currentX) * lerpAlpha;
      rig.currentZ += (targetZ - rig.currentZ) * lerpAlpha;
      rig.currentScale += (targetScale - rig.currentScale) * lerpAlpha;
      rig.currentOpacity += (targetOpacity - rig.currentOpacity) * lerpAlpha;

      rig.slotGroup.position.set(rig.currentX, 0, rig.currentZ);
      rig.slotGroup.scale.setScalar(rig.currentScale);
      rig.slotGroup.visible = rig.currentOpacity > 0.02;

      rig.frontMat.opacity = rig.currentOpacity;
      rig.backMat.opacity = rig.currentOpacity;
      rig.tagMat.opacity = rig.currentOpacity;
      (rig.shadowMesh.material as THREE.MeshBasicMaterial).opacity =
        0.85 * rig.currentOpacity * (isActive ? 1 : 0.65);

      // Rotational sway & 360° drag spin inertia
      if (this.mode === 'inspector' && isActive) {
        if (!this.isPointerDown) {
          rig.spinAngleY += rig.spinVelocityY;
          rig.spinVelocityY *= Math.exp(-4.5 * dt);
        }
        const idleTiltX = Math.sin(t * 1.35 + rig.phaseOffset) * 0.02;
        rig.garmentPivot.rotation.set(
          idleTiltX,
          rig.spinAngleY + this.pointerNormX * 0.14,
          Math.sin(t * 1.1 + rig.phaseOffset) * 0.014
        );
      } else {
        // Smoothly unwind spin back to front-facing when returning to rail
        rig.spinAngleY *= Math.exp(-7 * dt);
        const hoverYaw = isActive ? this.pointerNormX * 0.22 : 0;
        const gentleSwayZ = Math.sin(t * 1.4 + rig.phaseOffset) * 0.022;
        const gentleSwayY = Math.cos(t * 1.1 + rig.phaseOffset) * 0.05;
        rig.garmentPivot.rotation.set(
          0,
          rig.spinAngleY + hoverYaw + gentleSwayY,
          gentleSwayZ
        );
      }

      // Secondary spring physics for dangling hang-tag
      const springForce = -rig.tagAngleZ * 26 - rig.tagVelocityZ * 5.2;
      rig.tagVelocityZ += springForce * dt;
      rig.tagAngleZ += rig.tagVelocityZ * dt;
      rig.tagPivot.rotation.z =
        rig.tagAngleZ + Math.sin(t * 2.1 + rig.phaseOffset) * 0.035;
      rig.tagPivot.rotation.x = Math.cos(t * 1.7 + rig.phaseOffset) * 0.04;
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
    this.railBarMesh.geometry.dispose();
    (this.railBarMesh.material as THREE.Material).dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
