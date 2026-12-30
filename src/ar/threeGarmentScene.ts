import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GarmentType, SleeveType } from '../types/product';
import type { BakedAiGarmentLayer } from './aiGarmentExtractor';
import type { FitProfile } from './garmentFitting';
import {
  applyGarmentColor,
  createBuiltInGarment,
  deformGarmentMesh,
  normalizeLoadedGltf,
} from './garmentMeshes';
import {
  getGarmentDominantFabricRgb,
  preloadGarmentPhotos,
  subscribeGarmentPhotosLoaded,
} from './garmentPhotoAssets';
import {
  PhotometricClothPass,
  type PhotometricBlendOptions,
} from './photometricClothBlender';
import {
  applyRiggedGarmentColor,
  createRiggedGarment3D,
  updateRiggedGarment3D,
} from './riggedGarment3d';
import type { TrackedPose } from './poseTracker';

export type LiveGarmentEngine = 'rigged3d' | 'photo2d';

export interface PoseRenderOptions {
  visible: boolean;
  scaleAdjust: number;
  yOffsetPx: number;
  sleeveType?: SleeveType;
  fitProfile?: FitProfile;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export class ThreeGarmentScene {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private width = 640;
  private height = 480;
  private fovDeg = 38;

  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;

  private activeGroup: THREE.Group | null = null;
  private activeBuiltInType: GarmentType | null = null;
  private activeColorHex = '#18181B';
  private activeImageUrl: string | undefined = undefined;
  private activePreserveOriginalColor = false;
  private isCustomModel = false;
  private tintCustomModel = false;
  private bakedAiLayer: BakedAiGarmentLayer | null = null;
  private bakedAiGroup: THREE.Group | null = null;
  private builtInCache = new Map<GarmentType, THREE.Group>();
  private riggedCache = new Map<GarmentType, THREE.Group>();
  private liveEngine: LiveGarmentEngine = 'rigged3d';
  private activeRiggedType: GarmentType | null = null;
  private unsubscribePhotos: (() => void) | null = null;
  private photometricPass: PhotometricClothPass | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.sortObjects = true;

    this.scene = new THREE.Scene();

    const camZ =
      this.height / 2 / Math.tan(THREE.MathUtils.degToRad(this.fovDeg / 2));
    this.camera = new THREE.PerspectiveCamera(
      this.fovDeg,
      this.width / this.height,
      10,
      4000
    );
    this.camera.position.set(0, 0, camZ);

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x334155, 1.35);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
    this.keyLight.position.set(180, 260, 520);
    this.rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.35);
    this.rimLight.position.set(-220, -60, 320);

    this.scene.add(this.hemiLight, this.keyLight, this.rimLight);

    preloadGarmentPhotos();
    this.unsubscribePhotos = subscribeGarmentPhotosLoaded(() => {
      if (this.activeGroup && !this.isCustomModel && !this.bakedAiLayer) {
        if (this.isUsingRigged3d() && this.activeRiggedType) {
          applyRiggedGarmentColor(
            this.activeGroup,
            this.activeRiggedType,
            this.activeColorHex,
            this.activeImageUrl,
            this.activePreserveOriginalColor
          );
        } else {
          applyGarmentColor(
            this.activeGroup,
            this.activeColorHex,
            false,
            true,
            this.activeImageUrl,
            this.activePreserveOriginalColor
          );
        }
      }
    });
  }

  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.width = w;
    this.height = h;

    // Cap DPR at 1.0 (internal render target <= 640x480) to keep Intel HD 520 smooth at 15–25+ FPS
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.photometricPass?.resize(w, h);

    const camZ = h / 2 / Math.tan(THREE.MathUtils.degToRad(this.fovDeg / 2));
    this.camera.aspect = w / h;
    this.camera.position.set(0, 0, camZ);
    this.camera.updateProjectionMatrix();
  }

  updateAmbientLighting(r: number, g: number, b: number): void {
    const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const tint = new THREE.Color(r / 255, g / 255, b / 255).lerp(
      new THREE.Color(0xffffff),
      0.65
    );
    this.hemiLight.color.lerp(tint, 0.25);
    const targetHemi = 1.18 + luma * 0.42;
    const targetKey = 0.98 + luma * 0.34;
    this.hemiLight.intensity += (targetHemi - this.hemiLight.intensity) * 0.25;
    this.keyLight.intensity += (targetKey - this.keyLight.intensity) * 0.25;
  }

  setBakedAiGarment(layer: BakedAiGarmentLayer): void {
    if (this.bakedAiGroup) {
      this.scene.remove(this.bakedAiGroup);
      this.disposeGroupResources(this.bakedAiGroup, true);
      this.bakedAiGroup = null;
    }

    if (this.activeGroup && this.activeGroup !== this.bakedAiGroup) {
      this.scene.remove(this.activeGroup);
    }

    const planeH = 1 / Math.max(0.2, layer.aspectRatio);
    const geom = new THREE.PlaneGeometry(1, planeH, 36, 27);
    geom.translate(
      -(layer.uAnchor - 0.5),
      -((0.5 - layer.vAnchor) * planeH),
      0
    );

    const pos = geom.attributes.position;
    const restPositions = new Float32Array(pos.array.length);
    const invNorm = 1 / Math.max(layer.refShoulderWidthNorm, 0.2);

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = Math.cos(clamp(vx * invNorm * 0.9, -1.5, 1.5)) * 0.03;
      pos.setZ(i, vz);
      restPositions[i * 3] = vx;
      restPositions[i * 3 + 1] = vy;
      restPositions[i * 3 + 2] = vz;
    }
    geom.computeVertexNormals();
    geom.userData.restPositions = restPositions;

    const tex = new THREE.CanvasTexture(layer.canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      alphaTest: 0.02,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const mesh = new THREE.Mesh(geom, mat);
    mesh.userData.isBakedAiMesh = true;

    const group = new THREE.Group();
    group.add(mesh);

    this.bakedAiLayer = layer;
    this.bakedAiGroup = group;
    this.activeGroup = group;
    this.scene.add(group);
  }

  clearBakedAiGarment(type: GarmentType, colorHex: string): void {
    if (this.bakedAiGroup) {
      this.scene.remove(this.bakedAiGroup);
      this.disposeGroupResources(this.bakedAiGroup, true);
      this.bakedAiGroup = null;
    }
    this.bakedAiLayer = null;
    if (this.activeGroup && !this.isCustomModel) {
      this.activeGroup = null;
      this.activeBuiltInType = null;
    }
    this.setBuiltInGarment(type, colorHex);
  }

  setLiveEngine(engine: LiveGarmentEngine): void {
    if (this.liveEngine === engine) return;
    this.liveEngine = engine;
    if (this.isCustomModel || this.bakedAiLayer) return;
    const type = this.activeBuiltInType ?? this.activeRiggedType ?? 'tshirt';
    this.activeBuiltInType = null;
    this.activeRiggedType = null;
    if (this.activeGroup) {
      this.scene.remove(this.activeGroup);
      this.activeGroup = null;
    }
    this.setBuiltInGarment(
      type,
      this.activeColorHex,
      false,
      this.activeImageUrl,
      this.activePreserveOriginalColor
    );
  }

  private isUsingRigged3d(): boolean {
    return (
      !this.isCustomModel &&
      !this.bakedAiLayer &&
      this.liveEngine === 'rigged3d' &&
      !this.activePreserveOriginalColor
    );
  }

  setBuiltInGarment(
    type: GarmentType,
    colorHex: string,
    forceRefresh = false,
    imageUrl?: string,
    preserveOriginalColor = false
  ): void {
    if (this.isCustomModel || this.bakedAiLayer) {
      return;
    }

    this.activeColorHex = colorHex;
    this.activeImageUrl = imageUrl;
    this.activePreserveOriginalColor = preserveOriginalColor;

    if (this.isUsingRigged3d()) {
      if (this.activeRiggedType !== type || !this.activeGroup?.userData.isRiggedGarment3D) {
        if (this.activeGroup) {
          this.scene.remove(this.activeGroup);
        }
        let cached = this.riggedCache.get(type);
        if (!cached) {
          cached = createRiggedGarment3D(type, colorHex, imageUrl, preserveOriginalColor);
          this.riggedCache.set(type, cached);
        }
        this.activeGroup = cached;
        this.activeRiggedType = type;
        this.activeBuiltInType = type;
        this.scene.add(cached);
      }
      applyRiggedGarmentColor(
        this.activeGroup,
        type,
        colorHex,
        imageUrl,
        preserveOriginalColor
      );
      return;
    }

    if (this.activeBuiltInType !== type || !this.activeGroup || this.activeGroup.userData.isRiggedGarment3D) {
      if (this.activeGroup) {
        this.scene.remove(this.activeGroup);
      }
      let cached = this.builtInCache.get(type);
      if (!cached) {
        cached = createBuiltInGarment(type, colorHex);
        this.builtInCache.set(type, cached);
      }
      this.activeGroup = cached;
      this.activeBuiltInType = type;
      this.activeRiggedType = null;
      this.scene.add(cached);
    }

    applyGarmentColor(
      this.activeGroup,
      colorHex,
      false,
      forceRefresh,
      imageUrl,
      preserveOriginalColor
    );
  }

  async loadCustomGlb(
    file: File,
    colorHex: string,
    tintGlb: boolean
  ): Promise<void> {
    this.tintCustomModel = tintGlb;

    const loader = new GLTFLoader();
    const objectUrl = URL.createObjectURL(file);

    try {
      const gltf = await loader.loadAsync(objectUrl);
      const normalized = normalizeLoadedGltf(gltf.scene);

      if (this.bakedAiGroup) {
        this.scene.remove(this.bakedAiGroup);
        this.disposeGroupResources(this.bakedAiGroup, true);
        this.bakedAiGroup = null;
        this.bakedAiLayer = null;
      }

      if (this.activeGroup) {
        this.scene.remove(this.activeGroup);
        if (this.isCustomModel) {
          this.disposeGroupResources(this.activeGroup);
        }
      }

      this.isCustomModel = true;
      this.activeBuiltInType = null;
      this.activeGroup = normalized;
      this.scene.add(normalized);

      if (tintGlb) {
        applyGarmentColor(normalized, colorHex, true);
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  clearCustomGlb(type: GarmentType, colorHex: string): void {
    if (this.isCustomModel && this.activeGroup) {
      this.scene.remove(this.activeGroup);
      this.disposeGroupResources(this.activeGroup);
      this.activeGroup = null;
    }
    this.isCustomModel = false;
    this.activeBuiltInType = null;
    this.setBuiltInGarment(type, colorHex);
  }

  setColor(
    colorHex: string,
    tintCustomGlb?: boolean,
    forceRefresh = false,
    imageUrl?: string,
    preserveOriginalColor = false
  ): void {
    if (typeof tintCustomGlb === 'boolean') {
      this.tintCustomModel = tintCustomGlb;
    }
    if (!this.activeGroup || this.bakedAiLayer) return;
    if (this.isCustomModel && !this.tintCustomModel) return;

    this.activeColorHex = colorHex;
    if (typeof imageUrl !== 'undefined') {
      this.activeImageUrl = imageUrl;
    }
    this.activePreserveOriginalColor = preserveOriginalColor;
    if (this.isUsingRigged3d() && this.activeRiggedType) {
      applyRiggedGarmentColor(
        this.activeGroup,
        this.activeRiggedType,
        colorHex,
        this.activeImageUrl,
        preserveOriginalColor
      );
      return;
    }
    applyGarmentColor(
      this.activeGroup,
      colorHex,
      this.isCustomModel,
      forceRefresh,
      this.activeImageUrl,
      this.activePreserveOriginalColor
    );
  }

  private deformBakedMesh(group: THREE.Group, pose: TrackedPose): void {
    const hipSway = clamp(
      (pose.hipCenter.x - pose.neckAnchor.x) / Math.max(pose.shoulderWidth, 1) +
        Math.sin(pose.rollAngle) * 0.35,
      -0.14,
      0.14
    );

    for (const child of group.children) {
      if (!(child instanceof THREE.Mesh) || !child.userData.isBakedAiMesh) {
        continue;
      }
      const geom = child.geometry as THREE.BufferGeometry;
      const rest = geom.userData.restPositions as Float32Array | undefined;
      if (!rest) continue;

      const posAttr = geom.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const count = posAttr.count;

      for (let i = 0; i < count; i++) {
        const idx = i * 3;
        const rx = rest[idx];
        const ry = rest[idx + 1];
        const rz = rest[idx + 2];

        const swayW = ry < -0.08 ? smoothstep(-0.08, -0.55, ry) : 0;
        arr[idx] = rx + hipSway * 0.16 * swayW;
        arr[idx + 1] = ry;
        arr[idx + 2] = rz;
      }
      posAttr.needsUpdate = true;
    }
  }

  hasBakedAiGarment(): boolean {
    return Boolean(this.bakedAiLayer && this.bakedAiGroup);
  }

  private positionAndDeform(
    pose: TrackedPose | null,
    options: PoseRenderOptions
  ): boolean {
    if (!this.activeGroup) {
      return false;
    }

    if (!pose || !pose.detected || !options.visible) {
      this.activeGroup.visible = false;
      return false;
    }

    this.activeGroup.visible = true;
    this.activeGroup.rotation.order = 'YXZ';

    const isBuiltIn =
      !(this.bakedAiLayer && this.bakedAiGroup === this.activeGroup) &&
      !this.isCustomModel;

    const isRigged = this.isUsingRigged3d() && Boolean(this.activeGroup.userData.isRiggedGarment3D);
    // Anchor built-in/rigged garments flush with top shoulder seam using rotation-invariant body width
    let anchorX = pose.neckAnchor.x;
    let anchorY = pose.neckAnchor.y;
    if (isBuiltIn) {
      const lift =
        Math.max(pose.shoulderWidth, pose.bodyWidthPx) * (isRigged ? 0.09 : 0.085);
      anchorX = pose.shoulderCenter.x + Math.sin(pose.rollAngle) * lift;
      anchorY = pose.shoulderCenter.y - Math.cos(pose.rollAngle) * lift;
    }

    const worldX = anchorX - this.width / 2;
    const worldY = this.height / 2 - (anchorY + options.yOffsetPx);
    this.activeGroup.position.set(worldX, worldY, 0);

    const widthMul = options.fitProfile?.widthScale ?? 1.08;
    const dropMul = options.fitProfile?.torsoDropScale ?? 1.0;

    // Rotation-invariant body width survives 90° side profiles and 180° back turns without collapsing
    const trueShoulderWidth3D = Math.max(pose.shoulderWidth, pose.bodyWidthPx);
    const outerShoulderWidth3D = trueShoulderWidth3D * 1.14;

    if (this.bakedAiLayer && this.bakedAiGroup === this.activeGroup) {
      this.deformBakedMesh(this.activeGroup, pose);

      const refSwPx = Math.max(
        20,
        this.bakedAiLayer.refShoulderWidthNorm * this.width
      );
      const ratio =
        (outerShoulderWidth3D / refSwPx) *
        (widthMul / 1.08) *
        1.05 *
        options.scaleAdjust;
      const s = this.width * ratio;
      this.activeGroup.scale.set(s, s * dropMul, s);

      const dRoll = pose.rollAngle - this.bakedAiLayer.refRollAngle;
      const dYaw = pose.yawAngle - this.bakedAiLayer.refYawAngle;
      this.activeGroup.rotation.set(pose.pitchAngle, dYaw, -dRoll);
    } else if (this.isCustomModel) {
      const scaleX =
        outerShoulderWidth3D * 1.32 * (widthMul / 1.08) * options.scaleAdjust;
      const scaleY =
        pose.torsoHeight * 1.15 * dropMul * options.scaleAdjust;
      const scaleZ = scaleX * 0.72;
      this.activeGroup.scale.set(scaleX, scaleY, scaleZ);
      this.activeGroup.rotation.set(
        pose.pitchAngle,
        pose.yawAngle,
        -pose.rollAngle
      );
    } else if (isRigged) {
      updateRiggedGarment3D(
        this.activeGroup,
        pose,
        options.sleeveType ?? 'half'
      );
      const fitWidthMul = clamp(widthMul, 0.98, 1.14);
      const builtInOuterSw = trueShoulderWidth3D * 1.08;
      const scaleX = ((builtInOuterSw * fitWidthMul) / 0.51) * options.scaleAdjust;
      const torsoTarget =
        Math.max(builtInOuterSw * 1.28, pose.torsoHeight * 1.12) * dropMul;
      const scaleY = (torsoTarget / 0.78) * options.scaleAdjust;
      const scaleZ = builtInOuterSw * 0.96 * options.scaleAdjust;
      this.activeGroup.scale.set(scaleX, scaleY, scaleZ);
      this.activeGroup.rotation.set(
        pose.pitchAngle,
        pose.yawAngle,
        -pose.rollAngle
      );
    } else {
      if (this.activeBuiltInType) {
        deformGarmentMesh(
          this.activeGroup,
          pose,
          this.activeBuiltInType,
          options.sleeveType
        );
      }
      const fitWidthMul = clamp(widthMul, 0.98, 1.14);
      const builtInOuterSw = trueShoulderWidth3D * 1.1;
      const scaleX =
        ((builtInOuterSw * fitWidthMul) / 0.53) * options.scaleAdjust;
      const torsoTarget =
        Math.max(builtInOuterSw * 1.28, pose.torsoHeight * 1.12) * dropMul;
      const scaleY = (torsoTarget / 0.75) * options.scaleAdjust;
      const scaleZ = builtInOuterSw * 0.95 * options.scaleAdjust;
      this.activeGroup.scale.set(scaleX, scaleY, scaleZ);
      this.activeGroup.rotation.set(
        pose.pitchAngle,
        pose.yawAngle,
        -pose.rollAngle
      );
    }

    return true;
  }

  updatePose(pose: TrackedPose | null, options: PoseRenderOptions): void {
    this.positionAndDeform(pose, options);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Single-context GPU live blend: renders the active 3D/AI-baked garment into an offscreen
   * render target, then composites it directly with the live webcam video and continuous
   * MediaPipe confidence masks via the WebGL photometric shader.
   */
  renderPhotometricFrame(
    source: HTMLVideoElement | HTMLCanvasElement,
    pose: TrackedPose | null,
    poseOptions: PoseRenderOptions,
    blendOptions: Omit<
      PhotometricBlendOptions,
      'isBakedAi' | 'isRigged3d' | 'widthScale' | 'yOffsetPx' | 'garmentSwatchRgb'
    >
  ): void {
    if (!this.photometricPass) {
      this.photometricPass = new PhotometricClothPass(this.width, this.height);
    } else {
      this.photometricPass.resize(this.width, this.height);
    }

    if (blendOptions.maskFrame) {
      const [ar, ag, ab] = blendOptions.maskFrame.telemetry.ambientRgb;
      this.updateAmbientLighting(ar, ag, ab);
    }

    const garmentVisible = this.positionAndDeform(pose, poseOptions);

    // 1. Render active garment mesh into offscreen transparent render target
    this.renderer.setRenderTarget(this.photometricPass.garmentTarget);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    if (garmentVisible) {
      this.renderer.render(this.scene, this.camera);
    }

    const garmentSwatchRgb = getGarmentDominantFabricRgb(
      this.activeBuiltInType ?? this.activeRiggedType ?? 'tshirt',
      this.activeColorHex,
      this.activeImageUrl,
      this.activePreserveOriginalColor
    );

    // 2. Composite frame-locked source + 360° original-shirt vanishing + relighting + arm/neck matting
    this.photometricPass.render(
      this.renderer,
      source,
      this.width,
      this.height,
      pose,
      {
        ...blendOptions,
        enabled: blendOptions.enabled && garmentVisible,
        widthScale: poseOptions.fitProfile?.widthScale ?? 1.08,
        yOffsetPx: poseOptions.yOffsetPx,
        isBakedAi: this.hasBakedAiGarment(),
        isRigged3d:
          this.isUsingRigged3d() &&
          Boolean(this.activeGroup?.userData.isRiggedGarment3D),
        garmentSwatchRgb,
      }
    );
  }

  clear(): void {
    if (this.activeGroup) {
      this.activeGroup.visible = false;
    }
    this.renderer.render(this.scene, this.camera);
  }

  private disposeGroupResources(
    group: THREE.Object3D,
    disposeTextures = false
  ): void {
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (
          disposeTextures &&
          m instanceof THREE.MeshBasicMaterial &&
          m.map
        ) {
          m.map.dispose();
        }
        m.dispose();
      }
    });
  }

  dispose(): void {
    this.unsubscribePhotos?.();
    this.photometricPass?.dispose();
    this.photometricPass = null;
    for (const group of this.builtInCache.values()) {
      this.disposeGroupResources(group);
    }
    this.builtInCache.clear();
    for (const group of this.riggedCache.values()) {
      this.disposeGroupResources(group);
    }
    this.riggedCache.clear();
    if (this.bakedAiGroup) {
      this.disposeGroupResources(this.bakedAiGroup, true);
      this.bakedAiGroup = null;
      this.bakedAiLayer = null;
    }
    if (this.isCustomModel && this.activeGroup) {
      this.disposeGroupResources(this.activeGroup);
    }
    this.activeGroup = null;
    this.renderer.dispose();
  }
}
