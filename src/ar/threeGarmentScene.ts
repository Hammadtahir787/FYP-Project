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
import type { TrackedPose } from './poseTracker';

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
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private width = 640;
  private height = 480;

  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;

  private activeGroup: THREE.Group | null = null;
  private activeBuiltInType: GarmentType | null = null;
  private isCustomModel = false;
  private tintCustomModel = false;
  private bakedAiLayer: BakedAiGarmentLayer | null = null;
  private bakedAiGroup: THREE.Group | null = null;
  private builtInCache = new Map<GarmentType, THREE.Group>();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    this.camera = new THREE.OrthographicCamera(
      -this.width / 2,
      this.width / 2,
      this.height / 2,
      -this.height / 2,
      -1000,
      1000
    );
    this.camera.position.z = 500;

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x475569, 1.55);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 0.85);
    this.keyLight.position.set(160, 240, 420);
    this.rimLight = new THREE.DirectionalLight(0xe2e8f0, 0.45);
    this.rimLight.position.set(-200, -80, 260);

    this.scene.add(this.hemiLight, this.keyLight, this.rimLight);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.width = w;
    this.height = h;

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);

    this.camera.left = -w / 2;
    this.camera.right = w / 2;
    this.camera.top = h / 2;
    this.camera.bottom = -h / 2;
    this.camera.updateProjectionMatrix();
  }

  updateAmbientLighting(r: number, g: number, b: number): void {
    const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const tint = new THREE.Color(r / 255, g / 255, b / 255).lerp(
      new THREE.Color(0xffffff),
      0.65
    );
    this.hemiLight.color.lerp(tint, 0.25);
    const targetHemi = 1.25 + luma * 0.55;
    const targetKey = 0.65 + luma * 0.4;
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

  setBuiltInGarment(
    type: GarmentType,
    colorHex: string,
    forceRefresh = false
  ): void {
    if (this.isCustomModel || this.bakedAiLayer) {
      return;
    }

    if (this.activeBuiltInType !== type || !this.activeGroup) {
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
      this.scene.add(cached);
    }

    applyGarmentColor(this.activeGroup, colorHex, false, forceRefresh);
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
    forceRefresh = false
  ): void {
    if (typeof tintCustomGlb === 'boolean') {
      this.tintCustomModel = tintCustomGlb;
    }
    if (!this.activeGroup || this.bakedAiLayer) return;
    if (this.isCustomModel && !this.tintCustomModel) return;

    applyGarmentColor(
      this.activeGroup,
      colorHex,
      this.isCustomModel,
      forceRefresh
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

  updatePose(pose: TrackedPose | null, options: PoseRenderOptions): void {
    if (!this.activeGroup) {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (!pose || !pose.detected || !options.visible) {
      this.activeGroup.visible = false;
      this.renderer.render(this.scene, this.camera);
      return;
    }

    this.activeGroup.visible = true;

    const anchor = pose.neckAnchor;
    const worldX = anchor.x - this.width / 2;
    const worldY = this.height / 2 - (anchor.y + options.yOffsetPx);
    this.activeGroup.position.set(worldX, worldY, 0);

    const widthMul = options.fitProfile?.widthScale ?? 1.08;
    const dropMul = options.fitProfile?.torsoDropScale ?? 1.0;

    if (this.bakedAiLayer && this.bakedAiGroup === this.activeGroup) {
      this.deformBakedMesh(this.activeGroup, pose);

      const refSwPx = Math.max(
        20,
        this.bakedAiLayer.refShoulderWidthNorm * this.width
      );
      const ratio =
        (pose.shoulderWidth / refSwPx) *
        (widthMul / 1.08) *
        1.05 *
        options.scaleAdjust;
      const s = this.width * ratio;
      this.activeGroup.scale.set(s, s * dropMul, s);

      const dRoll = pose.rollAngle - this.bakedAiLayer.refRollAngle;
      const dYaw = pose.yawAngle - this.bakedAiLayer.refYawAngle;
      this.activeGroup.rotation.set(0, dYaw * 0.45, -dRoll);
    } else if (this.isCustomModel) {
      const scaleX =
        pose.shoulderWidth * 1.38 * (widthMul / 1.08) * options.scaleAdjust;
      const scaleY =
        pose.torsoHeight * 1.15 * dropMul * options.scaleAdjust;
      const scaleZ = scaleX * 0.65;
      this.activeGroup.scale.set(scaleX, scaleY, scaleZ);
      this.activeGroup.rotation.set(0, pose.yawAngle * 0.55, -pose.rollAngle);
    } else {
      if (this.activeBuiltInType) {
        deformGarmentMesh(
          this.activeGroup,
          pose,
          this.activeBuiltInType,
          options.sleeveType
        );
      }
      const scaleX = (pose.shoulderWidth * widthMul / 0.48) * options.scaleAdjust;
      const torsoTarget =
        Math.max(pose.shoulderWidth * 1.38, pose.torsoHeight * 1.12) * dropMul;
      const scaleY = (torsoTarget / 0.77) * options.scaleAdjust;
      const scaleZ =
        pose.shoulderWidth * (widthMul / 1.08) * 0.92 * options.scaleAdjust;
      this.activeGroup.scale.set(scaleX, scaleY, scaleZ);
      this.activeGroup.rotation.set(0, pose.yawAngle * 0.55, -pose.rollAngle);
    }

    this.renderer.render(this.scene, this.camera);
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
    for (const group of this.builtInCache.values()) {
      this.disposeGroupResources(group);
    }
    this.builtInCache.clear();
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
