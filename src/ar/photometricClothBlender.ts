import * as THREE from 'three';
import type { SleeveType } from '../types/product';
import { computeSleeveTargets } from './garmentFitting';
import type { ConfidenceMaskFrame } from './liveClothReplacer';
import { getObjectCoverRect, type TrackedPose } from './poseTracker';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform sampler2D uVideoTex;
  uniform sampler2D uGarmentTex;
  uniform sampler2D uMaskTex;
  uniform float uHasMask;

  uniform vec2 uStageSize;
  uniform vec2 uVideoScale;
  uniform float uMirrored;
  uniform float uEnabled;

  uniform vec3 uGarmentSwatchRgb;
  uniform vec3 uNeckSkinRgb;
  uniform float uDetailMeshFade;
  uniform float uBaseRelight;
  uniform float uEdgeRelight;

  uniform float uCamBlackFloor;
  uniform float uCamWhiteCeil;
  uniform vec3 uCamTint;
  uniform float uRefClothLuma;

  uniform float uNeckY;
  uniform float uChinY;
  uniform float uCollarBottomY;
  uniform float uHemBottomY;
  uniform float uFrontFacing;
  uniform float uShoulderWidthUvX;
  uniform float uSleeveCuffY;
  uniform vec2 uTorsoCenter;
  uniform vec2 uTorsoHalf;
  uniform float uIsHalfSleeve;
  uniform float uLArmForward;
  uniform float uRArmForward;
  uniform float uArmRadius;

  uniform vec2 uLShoulder;
  uniform vec2 uRShoulder;
  uniform vec2 uLElbow;
  uniform vec2 uLWrist;
  uniform vec2 uLSleeveEnd;
  uniform vec2 uRElbow;
  uniform vec2 uRWrist;
  uniform vec2 uRSleeveEnd;

  vec3 linToSrgb(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
  }

  vec3 srgbToLin(vec3 c) {
    return pow(max(c, vec3(0.0)), vec3(2.2));
  }

  float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  vec2 toVideoUv(vec2 screenUv) {
    vec2 uv = (screenUv - 0.5) * uVideoScale + 0.5;
    if (uMirrored > 0.5) {
      uv.x = 1.0 - uv.x;
    }
    return clamp(uv, vec2(0.0), vec2(1.0));
  }

  float distToSegmentAspect(vec2 p, vec2 a, vec2 b, float aspect) {
    vec2 pa = vec2((p.x - a.x) * aspect, p.y - a.y);
    vec2 ba = vec2((b.x - a.x) * aspect, b.y - a.y);
    float denom = max(dot(ba, ba), 1e-6);
    float h = clamp(dot(pa, ba) / denom, 0.0, 1.0);
    return length(pa - ba * h);
  }

  vec4 sampleMaskFast(vec2 uv) {
    // Fast 4-tap diagonal hardware-bilinear filter (±1.3px) for smooth edges at 15–25+ FPS
    vec2 d = vec2(1.3) / max(uStageSize, vec2(1.0));
    return (
      texture2D(uMaskTex, uv + vec2(d.x, d.y)) +
      texture2D(uMaskTex, uv + vec2(-d.x, d.y)) +
      texture2D(uMaskTex, uv + vec2(d.x, -d.y)) +
      texture2D(uMaskTex, uv + vec2(-d.x, -d.y))
    ) * 0.25;
  }

  void main() {
    vec2 vidUv = toVideoUv(vUv);
    vec3 videoSrgb = linToSrgb(texture2D(uVideoTex, vidUv).rgb);

    if (uEnabled < 0.5) {
      gl_FragColor = vec4(srgbToLin(videoSrgb), 1.0);
      #include <colorspace_fragment>
      return;
    }

    float aspect = uStageSize.x / max(uStageSize.y, 1.0);
    vec4 maskBlur = uHasMask > 0.5
      ? sampleMaskFast(vUv)
      : vec4(0.0, 0.0, 0.0, 1.0);

    float clothesP = maskBlur.r;
    float bodySkinP = maskBlur.g;
    float headFgP = maskBlur.b;
    float personP = maskBlur.a;

    // Fast 4-tap diagonal luminance sample (±13px) for real-world lighting & wrinkle transfer
    vec2 lr = vec2(13.0) / max(uStageSize, vec2(1.0));
    float videoLuma = luma(videoSrgb);
    float blurLuma = (
      luma(linToSrgb(texture2D(uVideoTex, toVideoUv(vUv + vec2(lr.x, lr.y))).rgb)) +
      luma(linToSrgb(texture2D(uVideoTex, toVideoUv(vUv + vec2(-lr.x, lr.y))).rgb)) +
      luma(linToSrgb(texture2D(uVideoTex, toVideoUv(vUv + vec2(lr.x, -lr.y))).rgb)) +
      luma(linToSrgb(texture2D(uVideoTex, toVideoUv(vUv + vec2(-lr.x, -lr.y))).rgb))
    ) * 0.25;

    float refLuma = max(uRefClothLuma, 0.12);
    float macroShade = clamp(blurLuma / refLuma, 0.66, 1.12);
    float fineWrinkle = clamp(1.0 + (videoLuma - blurLuma) * 0.78, 0.88, 1.12);

    // Single hardware-bilinear garment fetch (un-premultiplied)
    vec4 gPremul = texture2D(uGarmentTex, vUv);
    float rawGAlpha = gPremul.a * uDetailMeshFade;
    vec3 garmentSrgb = gPremul.a > 0.004
      ? clamp(linToSrgb(gPremul.rgb / gPremul.a), 0.0, 1.0)
      : vec3(0.0);

    // Silhouette conforming: strictly 0.0 on background walls, solid on backlit shoulders
    float personEdge = smoothstep(0.28, 0.56, personP);
    float gAlpha = rawGAlpha * (uHasMask > 0.5 ? personEdge : 1.0);

    // Full 360° original-shirt vanishing restricted strictly to the anatomical torso + sleeves
    vec3 videoBase = videoSrgb;
    float vanishAlpha = 0.0;
    if (uHasMask > 0.5 && personEdge > 0.01) {
      float upperBodyZone = smoothstep(uHemBottomY - 0.04, uHemBottomY + 0.04, vUv.y);
      float torsoInScale = mix(1.22, 1.12, uFrontFacing);
      float torsoOutScale = mix(1.50, 1.38, uFrontFacing);
      float torsoZoneX = 1.0 - smoothstep(
        uTorsoHalf.x * torsoInScale,
        uTorsoHalf.x * torsoOutScale,
        abs(vUv.x - uTorsoCenter.x)
      );
      float torsoZoneY = 1.0 - smoothstep(
        uTorsoHalf.y * 0.96,
        uTorsoHalf.y * 1.14,
        abs(vUv.y - uTorsoCenter.y)
      );
      float torsoZone = torsoZoneX * torsoZoneY;

      float dLSh = distToSegmentAspect(vUv, uLShoulder, uLSleeveEnd, aspect);
      float dRSh = distToSegmentAspect(vUv, uRShoulder, uRSleeveEnd, aspect);
      float sleeveRad = uArmRadius * 1.9;
      float sleeveZone = max(
        1.0 - smoothstep(sleeveRad * 0.72, sleeveRad * 1.12, dLSh),
        1.0 - smoothstep(sleeveRad * 0.72, sleeveRad * 1.12, dRSh)
      );
      float bodyShirtZone = max(torsoZone, sleeveZone) * upperBodyZone;

      float nonSkinMask = 1.0 - smoothstep(0.45, 0.75, bodySkinP);
      float realShirtMask = smoothstep(0.38, 0.66, clothesP) * nonSkinMask * personEdge * bodyShirtZone;

      float collarConeX = 1.0 - smoothstep(
        uShoulderWidthUvX * 0.16,
        uShoulderWidthUvX * 0.26,
        abs(vUv.x - uTorsoCenter.x)
      );
      float collarConeY = smoothstep(
        uCollarBottomY - 0.03,
        uCollarBottomY + 0.03,
        vUv.y
      );
      float frontCollarHole = collarConeX * collarConeY * uFrontFacing;

      // Fast 3-tap live vertical neck-skin extension inside front open V-neck collar
      if (frontCollarHole > 0.01 && realShirtMask > 0.01 && gAlpha < 0.85) {
        float invH = 1.0 / max(uStageSize.y, 1.0);
        vec2 t1 = clamp(vUv + vec2(0.0, 14.0 * invH), vec2(0.0), vec2(1.0));
        vec2 t2 = clamp(vUv + vec2(0.0, 32.0 * invH), vec2(0.0), vec2(1.0));
        vec2 t3 = clamp(vUv + vec2(0.0, 54.0 * invH), vec2(0.0), vec2(1.0));

        float w1 = smoothstep(0.35, 0.75, texture2D(uMaskTex, t1).g) * 1.0;
        float w2 = smoothstep(0.35, 0.75, texture2D(uMaskTex, t2).g) * 0.75;
        float w3 = smoothstep(0.35, 0.75, texture2D(uMaskTex, t3).g) * 0.50;
        float wSum = w1 + w2 + w3;

        vec3 sampledNeck = wSum > 0.05
          ? (
              linToSrgb(texture2D(uVideoTex, toVideoUv(t1)).rgb) * w1 +
              linToSrgb(texture2D(uVideoTex, toVideoUv(t2)).rgb) * w2 +
              linToSrgb(texture2D(uVideoTex, toVideoUv(t3)).rgb) * w3
            ) / wSum
          : uNeckSkinRgb;

        videoBase = mix(
          videoBase,
          clamp(sampledNeck * 0.95, 0.0, 1.0),
          realShirtMask * frontCollarHole * (1.0 - gAlpha)
        );
      }

      // Everywhere else on the upper-body shirt (0°–360°): vanish original shirt into woven garment fabric
      vanishAlpha = realShirtMask * (1.0 - frontCollarHole) * (1.0 - gAlpha);
      if (vanishAlpha > 0.005) {
        float weave = 1.0 + sin(gl_FragCoord.x * 2.0) * sin(gl_FragCoord.y * 2.0) * 0.014;
        vec3 vanishRgb = clamp(uGarmentSwatchRgb * weave, 0.0, 1.0);
        float totalAlpha = clamp(gAlpha + vanishAlpha, 0.0, 1.0);
        if (totalAlpha > 0.004) {
          garmentSrgb = (garmentSrgb * gAlpha + vanishRgb * vanishAlpha) / totalAlpha;
        }
        gAlpha = totalAlpha;
      }
    }

    // Real-world illumination & webcam wrinkle transfer matched closely between 3D mesh & edge fill
    float detailWeight = gAlpha > 0.004 ? clamp(vanishAlpha / gAlpha, 0.0, 1.0) : 0.0;
    float baseRelight = mix(uBaseRelight, uEdgeRelight, detailWeight);
    float relightBlend = uHasMask > 0.5
      ? baseRelight * smoothstep(0.18, 0.64, clothesP)
      : baseRelight * 0.35;
    vec3 litGarment = garmentSrgb * mix(1.0, macroShade * fineWrinkle, relightBlend);

    // Gentle optical webcam matching (white balance + clamped black floor to keep rich blacks/navies)
    float blackFloor = min(uCamBlackFloor, 0.05);
    litGarment *= mix(vec3(1.0), uCamTint, 0.22);
    litGarment = clamp(blackFloor + litGarment * (uCamWhiteCeil - blackFloor), 0.0, 1.0);

    // Composite seamlessly over videoBase
    vec3 composited = mix(videoBase, litGarment, gAlpha);

    // Clean foreground matting for head/hair/chin, bare neck, bare arms, and forward forearms
    if (uHasMask > 0.5) {
      float aboveChin = smoothstep(uChinY - 0.018, uChinY + 0.008, vUv.y) * smoothstep(0.35, 0.72, personP);
      float headFg = max(smoothstep(0.30, 0.70, headFgP), aboveChin);
      float neckFg = smoothstep(0.30, 0.68, bodySkinP) * smoothstep(uNeckY - 0.04, uNeckY + 0.03, vUv.y);

      float armSkinFg = 0.0;
      if (uIsHalfSleeve > 0.5) {
        float outsideChest = smoothstep(uTorsoHalf.x * 0.48, uTorsoHalf.x * 0.62, abs(vUv.x - uTorsoCenter.x));
        float belowCuff = 1.0 - smoothstep(uSleeveCuffY - 0.04, uSleeveCuffY + 0.04, vUv.y);
        float bareArmZone = max(outsideChest, belowCuff);

        float dLUpper = distToSegmentAspect(vUv, uLSleeveEnd, uLElbow, aspect);
        float dLFore = distToSegmentAspect(vUv, uLElbow, uLWrist, aspect);
        float dRUpper = distToSegmentAspect(vUv, uRSleeveEnd, uRElbow, aspect);
        float dRFore = distToSegmentAspect(vUv, uRElbow, uRWrist, aspect);
        float lMask = 1.0 - smoothstep(uArmRadius * 0.85, uArmRadius * 1.45, min(dLUpper, dLFore));
        float rMask = 1.0 - smoothstep(uArmRadius * 0.85, uArmRadius * 1.45, min(dRUpper, dRFore));

        armSkinFg = max(bareArmZone, max(lMask, rMask)) * smoothstep(0.34, 0.68, bodySkinP);
      }

      float fwdArmFg = 0.0;
      if (uLArmForward > 0.5) {
        float dLFwd = distToSegmentAspect(vUv, uLElbow, uLWrist, aspect);
        float lCap = 1.0 - smoothstep(uArmRadius * 0.72, uArmRadius * 1.32, dLFwd);
        fwdArmFg = max(fwdArmFg, lCap * smoothstep(0.28, 0.65, max(bodySkinP, clothesP)));
      }
      if (uRArmForward > 0.5) {
        float dRFwd = distToSegmentAspect(vUv, uRElbow, uRWrist, aspect);
        float rCap = 1.0 - smoothstep(uArmRadius * 0.72, uArmRadius * 1.32, dRFwd);
        fwdArmFg = max(fwdArmFg, rCap * smoothstep(0.28, 0.65, max(bodySkinP, clothesP)));
      }

      float collarBelowAlpha = texture2D(uGarmentTex, clamp(vUv - vec2(0.0, 0.012), vec2(0.0), vec2(1.0))).a * uDetailMeshFade;
      float neckAo = 1.0 - 0.14 * clamp(collarBelowAlpha, 0.0, 1.0) * neckFg * (1.0 - smoothstep(uNeckY + 0.015, uNeckY + 0.075, vUv.y));
      vec3 fgVideo = videoSrgb * neckAo;

      float totalFg = max(max(headFg, neckFg), max(armSkinFg, fwdArmFg));
      composited = mix(composited, fgVideo, clamp(totalFg, 0.0, 1.0));
    }

    gl_FragColor = vec4(srgbToLin(clamp(composited, 0.0, 1.0)), 1.0);
    #include <colorspace_fragment>
  }
`;

export interface PhotometricBlendOptions {
  enabled: boolean;
  mirrored: boolean;
  sleeveType: SleeveType;
  widthScale: number;
  yOffsetPx: number;
  isBakedAi: boolean;
  isRigged3d?: boolean;
  garmentSwatchRgb: [number, number, number];
  maskFrame: ConfidenceMaskFrame | null;
}

export class PhotometricClothPass {
  readonly garmentTarget: THREE.WebGLRenderTarget;

  private quadScene: THREE.Scene;
  private quadCamera: THREE.OrthographicCamera;
  private quadGeom: THREE.PlaneGeometry;
  private material: THREE.ShaderMaterial;

  private boundSource: HTMLVideoElement | HTMLCanvasElement | null = null;
  private sourceTexture: THREE.VideoTexture | THREE.CanvasTexture | null = null;
  private placeholderVideoTex: THREE.DataTexture;

  private maskTexture: THREE.DataTexture | null = null;
  private maskTexW = 0;
  private maskTexH = 0;

  constructor(width = 640, height = 480) {
    this.garmentTarget = new THREE.WebGLRenderTarget(
      Math.max(1, width),
      Math.max(1, height),
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
        type: THREE.UnsignedByteType,
        depthBuffer: true,
        stencilBuffer: false,
      }
    );

    const black = new Uint8Array([0, 0, 0, 255]);
    this.placeholderVideoTex = new THREE.DataTexture(
      black,
      1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.placeholderVideoTex.needsUpdate = true;

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeom = new THREE.PlaneGeometry(2, 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uVideoTex: { value: this.placeholderVideoTex },
        uGarmentTex: { value: this.garmentTarget.texture },
        uMaskTex: { value: this.placeholderVideoTex },
        uHasMask: { value: 0.0 },
        uStageSize: { value: new THREE.Vector2(width, height) },
        uVideoScale: { value: new THREE.Vector2(1, 1) },
        uMirrored: { value: 1.0 },
        uEnabled: { value: 0.0 },
        uGarmentSwatchRgb: { value: new THREE.Vector3(0.22, 0.25, 0.34) },
        uNeckSkinRgb: { value: new THREE.Vector3(0.76, 0.64, 0.56) },
        uDetailMeshFade: { value: 1.0 },
        uBaseRelight: { value: 0.55 },
        uEdgeRelight: { value: 0.68 },
        uCamBlackFloor: { value: 0.04 },
        uCamWhiteCeil: { value: 0.96 },
        uCamTint: { value: new THREE.Vector3(1.0, 1.0, 1.0) },
        uRefClothLuma: { value: 0.45 },
        uNeckY: { value: 0.65 },
        uChinY: { value: 0.82 },
        uCollarBottomY: { value: 0.58 },
        uHemBottomY: { value: 0.1 },
        uFrontFacing: { value: 1.0 },
        uShoulderWidthUvX: { value: 0.35 },
        uSleeveCuffY: { value: 0.42 },
        uTorsoCenter: { value: new THREE.Vector2(0.5, 0.35) },
        uTorsoHalf: { value: new THREE.Vector2(0.25, 0.3) },
        uIsHalfSleeve: { value: 1.0 },
        uLArmForward: { value: 0.0 },
        uRArmForward: { value: 0.0 },
        uArmRadius: { value: 0.09 },
        uLShoulder: { value: new THREE.Vector2(0.3, 0.55) },
        uRShoulder: { value: new THREE.Vector2(0.7, 0.55) },
        uLElbow: { value: new THREE.Vector2(0.2, 0.35) },
        uLWrist: { value: new THREE.Vector2(0.18, 0.15) },
        uLSleeveEnd: { value: new THREE.Vector2(0.22, 0.4) },
        uRElbow: { value: new THREE.Vector2(0.8, 0.35) },
        uRWrist: { value: new THREE.Vector2(0.82, 0.15) },
        uRSleeveEnd: { value: new THREE.Vector2(0.78, 0.4) },
      },
    });

    const quad = new THREE.Mesh(this.quadGeom, this.material);
    this.quadScene.add(quad);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    if (this.garmentTarget.width !== w || this.garmentTarget.height !== h) {
      this.garmentTarget.setSize(w, h);
    }
    (this.material.uniforms.uStageSize.value as THREE.Vector2).set(w, h);
  }

  private ensureSourceTexture(
    source: HTMLVideoElement | HTMLCanvasElement
  ): THREE.VideoTexture | THREE.CanvasTexture {
    if (this.boundSource !== source || !this.sourceTexture) {
      this.sourceTexture?.dispose();
      const isCanvas =
        typeof HTMLCanvasElement !== 'undefined' &&
        source instanceof HTMLCanvasElement;
      const tex = isCanvas
        ? new THREE.CanvasTexture(source)
        : new THREE.VideoTexture(source as HTMLVideoElement);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      this.boundSource = source;
      this.sourceTexture = tex;
      this.material.uniforms.uVideoTex.value = tex;
    }
    return this.sourceTexture;
  }

  private syncMaskTexture(frame: ConfidenceMaskFrame | null): void {
    if (!frame) {
      this.material.uniforms.uHasMask.value = 0.0;
      return;
    }

    if (
      !this.maskTexture ||
      this.maskTexW !== frame.width ||
      this.maskTexH !== frame.height
    ) {
      this.maskTexture?.dispose();
      const tex = new THREE.DataTexture(
        frame.data,
        frame.width,
        frame.height,
        THREE.RGBAFormat,
        THREE.UnsignedByteType
      );
      tex.flipY = true;
      tex.colorSpace = THREE.NoColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      this.maskTexture = tex;
      this.maskTexW = frame.width;
      this.maskTexH = frame.height;
      this.material.uniforms.uMaskTex.value = tex;
    } else if (frame.updated) {
      this.maskTexture.image.data = frame.data;
      this.maskTexture.needsUpdate = true;
    }

    this.material.uniforms.uHasMask.value = 1.0;
  }

  render(
    renderer: THREE.WebGLRenderer,
    source: HTMLVideoElement | HTMLCanvasElement,
    stageW: number,
    stageH: number,
    pose: TrackedPose | null,
    opts: PhotometricBlendOptions
  ): void {
    const isVideo =
      typeof HTMLVideoElement !== 'undefined' &&
      source instanceof HTMLVideoElement;
    const srcW = isVideo ? source.videoWidth : source.width;
    const srcH = isVideo ? source.videoHeight : source.height;
    if ((!isVideo || source.readyState >= 2) && srcW > 0 && srcH > 0) {
      const st = this.ensureSourceTexture(source);
      st.needsUpdate = true;

      const { drawW, drawH } = getObjectCoverRect(srcW, srcH, stageW, stageH);
      (this.material.uniforms.uVideoScale.value as THREE.Vector2).set(
        stageW / Math.max(1, drawW),
        stageH / Math.max(1, drawH)
      );
    }

    this.syncMaskTexture(opts.maskFrame);

    const u = this.material.uniforms;
    u.uMirrored.value = opts.mirrored ? 1.0 : 0.0;

    const showCloth = Boolean(opts.enabled && pose && pose.detected);
    u.uEnabled.value = showCloth ? 1.0 : 0.0;

    if (showCloth && pose) {
      const swatchScale = opts.isRigged3d ? 0.86 : 1.0;
      (u.uGarmentSwatchRgb.value as THREE.Vector3).set(
        opts.garmentSwatchRgb[0] * swatchScale,
        opts.garmentSwatchRgb[1] * swatchScale,
        opts.garmentSwatchRgb[2] * swatchScale
      );

      // Smoothly fade flat 2D photo shells out during 55°–125° side profiles;
      // keep true 3D rigged garments at full 1.0 visibility across all 360° angles.
      const cosYaw = Math.cos(pose.yawAngle);
      const absCos = Math.abs(cosYaw);
      const df = Math.max(0, Math.min(1, (absCos - 0.32) / (0.68 - 0.32)));
      u.uDetailMeshFade.value = opts.isRigged3d
        ? 1.0
        : df * df * (3 - 2 * df);
      u.uBaseRelight.value = opts.isBakedAi
        ? 0.22
        : opts.isRigged3d
          ? 0.42
          : 0.55;
      u.uEdgeRelight.value = opts.isRigged3d ? 0.5 : 0.68;

      const ff = Math.max(0, Math.min(1, (cosYaw - 0.25) / (0.72 - 0.25)));
      u.uFrontFacing.value = ff * ff * (3 - 2 * ff);

      if (opts.maskFrame) {
        const t = opts.maskFrame.telemetry;
        u.uCamBlackFloor.value = t.camBlackFloor;
        u.uCamWhiteCeil.value = t.camWhiteCeil;
        (u.uCamTint.value as THREE.Vector3).set(
          t.camAmbientTint[0],
          t.camAmbientTint[1],
          t.camAmbientTint[2]
        );
        u.uRefClothLuma.value = t.refClothLuma;
        (u.uNeckSkinRgb.value as THREE.Vector3).set(
          t.neckSkinRgb[0],
          t.neckSkinRgb[1],
          t.neckSkinRgb[2]
        );
      }

      const toUv = (x: number, y: number): [number, number] => [
        x / Math.max(1, stageW),
        1.0 - y / Math.max(1, stageH),
      ];

      const shoulderUv = toUv(
        pose.shoulderCenter.x,
        pose.shoulderCenter.y + opts.yOffsetPx
      );
      u.uNeckY.value = shoulderUv[1];

      const bodyW = Math.max(pose.shoulderWidth, pose.bodyWidthPx);
      const chinPxY =
        pose.chinPoint?.y ?? pose.shoulderCenter.y - bodyW * 0.32;
      u.uChinY.value = 1.0 - chinPxY / Math.max(1, stageH);
      u.uCollarBottomY.value =
        1.0 -
        (pose.shoulderCenter.y + bodyW * 0.28 + opts.yOffsetPx) /
          Math.max(1, stageH);
      const hemPxY = pose.hipCenter.y + pose.torsoHeight * 0.22;
      u.uHemBottomY.value = 1.0 - hemPxY / Math.max(1, stageH);

      const swNormX = bodyW / Math.max(1, stageW);
      const swNormY = bodyW / Math.max(1, stageH);
      u.uShoulderWidthUvX.value = swNormX;

      const torsoTopUvY = shoulderUv[1] + swNormY * 0.22;
      const torsoBotUvY = 1.0 - hemPxY / Math.max(1, stageH);
      const sideWide = 0.72 + (1 - u.uFrontFacing.value) * 0.14;
      (u.uTorsoCenter.value as THREE.Vector2).set(
        shoulderUv[0],
        (torsoTopUvY + torsoBotUvY) * 0.5
      );
      (u.uTorsoHalf.value as THREE.Vector2).set(
        swNormX * sideWide * (opts.widthScale / 1.08),
        Math.max(0.14, (torsoTopUvY - torsoBotUvY) * 0.5)
      );

      const sleeveTargets = computeSleeveTargets(pose, opts.sleeveType);
      const lShUv = toUv(
        sleeveTargets.leftShoulder.x,
        sleeveTargets.leftShoulder.y
      );
      const rShUv = toUv(
        sleeveTargets.rightShoulder.x,
        sleeveTargets.rightShoulder.y
      );
      const lElUv = toUv(sleeveTargets.leftElbow.x, sleeveTargets.leftElbow.y);
      const rElUv = toUv(sleeveTargets.rightElbow.x, sleeveTargets.rightElbow.y);
      const lEndUv = toUv(
        sleeveTargets.leftSleeveEnd.x,
        sleeveTargets.leftSleeveEnd.y
      );
      const rEndUv = toUv(
        sleeveTargets.rightSleeveEnd.x,
        sleeveTargets.rightSleeveEnd.y
      );

      u.uSleeveCuffY.value = Math.max(lEndUv[1], rEndUv[1]);

      const lWrPt = pose.leftWrist ?? {
        x:
          sleeveTargets.leftElbow.x +
          (sleeveTargets.leftElbow.x - sleeveTargets.leftShoulder.x) * 0.85,
        y:
          sleeveTargets.leftElbow.y +
          (sleeveTargets.leftElbow.y - sleeveTargets.leftShoulder.y) * 0.85,
      };
      const rWrPt = pose.rightWrist ?? {
        x:
          sleeveTargets.rightElbow.x +
          (sleeveTargets.rightElbow.x - sleeveTargets.rightShoulder.x) * 0.85,
        y:
          sleeveTargets.rightElbow.y +
          (sleeveTargets.rightElbow.y - sleeveTargets.rightShoulder.y) * 0.85,
      };
      const lWrUv = toUv(lWrPt.x, lWrPt.y);
      const rWrUv = toUv(rWrPt.x, rWrPt.y);

      (u.uLShoulder.value as THREE.Vector2).set(lShUv[0], lShUv[1]);
      (u.uRShoulder.value as THREE.Vector2).set(rShUv[0], rShUv[1]);
      (u.uLElbow.value as THREE.Vector2).set(lElUv[0], lElUv[1]);
      (u.uRElbow.value as THREE.Vector2).set(rElUv[0], rElUv[1]);
      (u.uLSleeveEnd.value as THREE.Vector2).set(lEndUv[0], lEndUv[1]);
      (u.uRSleeveEnd.value as THREE.Vector2).set(rEndUv[0], rEndUv[1]);
      (u.uLWrist.value as THREE.Vector2).set(lWrUv[0], lWrUv[1]);
      (u.uRWrist.value as THREE.Vector2).set(rWrUv[0], rWrUv[1]);

      u.uIsHalfSleeve.value = opts.sleeveType === 'half' ? 1.0 : 0.0;
      u.uLArmForward.value =
        pose.leftWristZ > 0.22 && pose.leftElbow && pose.leftWrist ? 1.0 : 0.0;
      u.uRArmForward.value =
        pose.rightWristZ > 0.22 && pose.rightElbow && pose.rightWrist
          ? 1.0
          : 0.0;

      u.uArmRadius.value = Math.max(0.055, swNormY * 0.28);
    }

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(null);
    renderer.render(this.quadScene, this.quadCamera);
    renderer.setRenderTarget(prevTarget);
  }

  dispose(): void {
    this.garmentTarget.dispose();
    this.sourceTexture?.dispose();
    this.maskTexture?.dispose();
    this.placeholderVideoTex.dispose();
    this.quadGeom.dispose();
    this.material.dispose();
  }
}
