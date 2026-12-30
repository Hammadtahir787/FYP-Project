import type { BuiltGarmentMesh } from './garmentMeshBuilder';

export interface WebcamRoomLighting {
  leftRgb: [number, number, number];
  rightRgb: [number, number, number];
  ambientTintRgb: [number, number, number];
  blackFloor: number;
  lightDirX: number; // -1 (light from left) .. +1 (light from right)
}

const VERT_SHADER = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec2 a_bodyUv;
layout(location = 3) in float a_zone;

uniform vec2 u_resolution;

out vec2 v_uv;
out vec2 v_bodyUv;
out float v_zone;

void main() {
  vec2 zeroToOne = a_pos / u_resolution;
  vec2 clip = vec2(zeroToOne.x * 2.0 - 1.0, 1.0 - zeroToOne.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  v_uv = a_uv;
  v_bodyUv = a_bodyUv;
  v_zone = a_zone;
}
`;

const FRAG_SHADER = `#version 300 es
precision highp float;

in vec2 v_uv;
in vec2 v_bodyUv;
in float v_zone;

uniform sampler2D u_tex;
uniform sampler2D u_normalTex;
uniform float u_hasNormal;
uniform float u_isBackView;
uniform float u_roughness;
uniform vec3 u_leftLight;
uniform vec3 u_rightLight;
uniform vec3 u_ambientTint;
uniform float u_blackFloor;
uniform float u_lightDirX;
uniform float u_yawAngle;
uniform float u_timeSeed;

out vec4 outColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // 1. Sub-pixel 5-tap optical softening (~0.48px) so crisp studio PNGs match webcam optics
  vec2 uvDeriv = clamp(fwidth(v_uv) * 0.48, vec2(0.00035), vec2(0.0018));
  vec4 cCenter = texture(u_tex, v_uv);
  vec4 cL = texture(u_tex, v_uv - vec2(uvDeriv.x, 0.0));
  vec4 cR = texture(u_tex, v_uv + vec2(uvDeriv.x, 0.0));
  vec4 cU = texture(u_tex, v_uv - vec2(0.0, uvDeriv.y));
  vec4 cD = texture(u_tex, v_uv + vec2(0.0, uvDeriv.y));

  float wCenter = cCenter.a * 0.54;
  float wL = cL.a * 0.115;
  float wR = cR.a * 0.115;
  float wU = cU.a * 0.115;
  float wD = cD.a * 0.115;
  float wSum = max(1e-4, wCenter + wL + wR + wU + wD);

  vec3 baseRgb =
    (cCenter.rgb * wCenter + cL.rgb * wL + cR.rgb * wR + cU.rgb * wU + cD.rgb * wD) / wSum;

  float avgAlpha = cCenter.a * 0.54 + (cL.a + cR.a + cU.a + cD.a) * 0.115;
  if (avgAlpha < 0.05) {
    discard;
  }

  // Strictly 100% opaque interior core + ~1.5px smooth anti-aliased boundary feather
  float solidAlpha = avgAlpha >= 0.65 ? 1.0 : smoothstep(0.06, 0.65, avgAlpha);

  vec3 litRgb = baseRgb;
  if (u_isBackView < 0.5) {
    // 2. Volumetric 3D cylindrical torso/sleeve shading + normal-map crease depth
    float tx = clamp(v_bodyUv.x, -1.0, 1.0);
    float cylNx = sin(tx * 1.08) * 0.62;
    if (v_zone > 0.5) {
      // Blend sleeve-root normal seamlessly into the adjacent torso edge normal so armholes have zero lighting step
      float torsoEdgeNx = v_zone < 1.5 ? -0.55 : 0.55;
      float armBlend = smoothstep(0.10, 0.38, v_bodyUv.y);
      cylNx = mix(torsoEdgeNx, cylNx, armBlend);
    }
    float cylNz = sqrt(max(0.2, 1.0 - cylNx * cylNx * 0.82));
    float nyBase = v_zone < 0.5
      ? (-0.1 + 0.22 * clamp((v_bodyUv.y - 0.15) / 0.5, 0.0, 1.0))
      : 0.04;

    vec3 n = vec3(cylNx, nyBase, cylNz);
    if (u_hasNormal > 0.5) {
      vec4 ns = texture(u_normalTex, v_uv);
      if (ns.a > 0.08) {
        vec3 tn = ns.rgb * 2.0 - 1.0;
        n.x += tn.x * 0.54;
        n.y -= tn.y * 0.54;
        n.z *= 0.6 + 0.4 * max(0.2, tn.z);
      }
    }
    n = normalize(n);

    // Light direction driven by real webcam left-vs-right illumination
    vec3 lightDir = normalize(vec3(clamp(u_lightDirX * 0.42, -0.45, 0.45), -0.32, 0.88));
    vec3 viewDir = normalize(vec3(sin(u_yawAngle) * 0.25, 0.0, 1.0));
    vec3 halfVec = normalize(lightDir + viewDir);

    float ndotl = max(0.24, dot(n, lightDir));
    // Gentle ribcage contour falloff on torso (0.08) so sleeve-torso armhole transition has zero seam step
    float rimFalloff = v_zone < 0.5
      ? (1.0 - pow(max(0.0, (abs(tx) - 0.62) / 0.38), 1.8) * 0.08)
      : (1.0 - pow(max(0.0, (abs(tx) - 0.65) / 0.35), 1.8) * 0.10);
    float underarmShade = v_zone < 0.5
      ? 1.0
      : (1.0 - max(0.0, tx * (v_zone < 1.5 ? 0.08 : -0.08)));

    float shininess = mix(28.0, 10.0, clamp(u_roughness, 0.0, 1.0));
    float specScale = mix(0.09, 0.025, clamp(u_roughness, 0.0, 1.0));
    float spec = pow(max(0.0, dot(n, halfVec)), shininess) * specScale;

    float shadeMul = (0.68 + 0.38 * ndotl) * rimFalloff * mix(1.0, underarmShade, v_zone > 0.5 ? smoothstep(0.12, 0.38, v_bodyUv.y) : 1.0);
    float globalX = v_zone < 0.5
      ? clamp(tx * 0.5 + 0.5, 0.0, 1.0)
      : mix(v_zone < 1.5 ? 0.0 : 1.0, v_zone < 1.5 ? 0.12 : 0.88, smoothstep(0.10, 0.38, v_bodyUv.y));
    vec3 roomGrad = mix(u_leftLight, u_rightLight, globalX);
    vec3 tint = mix(u_ambientTint, roomGrad, 0.55);

    litRgb = clamp(baseRgb * shadeMul * tint + vec3(spec) * tint, 0.0, 1.0);
  } else {
    litRgb = clamp(baseRgb * u_ambientTint, 0.0, 1.0);
  }

  // 3. Webcam dynamic black-level lift (prevents fake #000000 cutout blacks)
  litRgb = max(litRgb, vec3(u_blackFloor) * (0.45 + 0.55 * litRgb));

  // 4. Subtle dynamic luminance noise matching webcam sensor grain (~+/-1.2%)
  float grain = (hash12(gl_FragCoord.xy + vec2(u_timeSeed, u_timeSeed * 0.37)) - 0.5) * 0.024;
  litRgb = clamp(litRgb + vec3(grain), 0.0, 1.0);

  outColor = vec4(litRgb * solidAlpha, solidAlpha);
}
`;

export class WebGLGarmentRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private textureCache = new WeakMap<HTMLCanvasElement, WebGLTexture>();
  private fallbackTexture: WebGLTexture | null = null;
  private contextLost = false;

  // Uniform locations
  private uResolution: WebGLUniformLocation | null = null;
  private uTex: WebGLUniformLocation | null = null;
  private uNormalTex: WebGLUniformLocation | null = null;
  private uHasNormal: WebGLUniformLocation | null = null;
  private uIsBackView: WebGLUniformLocation | null = null;
  private uRoughness: WebGLUniformLocation | null = null;
  private uLeftLight: WebGLUniformLocation | null = null;
  private uRightLight: WebGLUniformLocation | null = null;
  private uAmbientTint: WebGLUniformLocation | null = null;
  private uBlackFloor: WebGLUniformLocation | null = null;
  private uLightDirX: WebGLUniformLocation | null = null;
  private uYawAngle: WebGLUniformLocation | null = null;
  private uTimeSeed: WebGLUniformLocation | null = null;

  constructor(width = 640, height = 480) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = width;
    this.canvas.height = height;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.textureCache = new WeakMap<HTMLCanvasElement, WebGLTexture>();
      this.initContext();
    });
    this.initContext();
  }

  private initContext(): void {
    const gl = this.canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      this.gl = null;
      return;
    }

    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SHADER);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SHADER);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return;
    }

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }

    this.gl = gl;
    this.program = prog;
    this.vao = gl.createVertexArray();
    this.vbo = gl.createBuffer();

    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);

    const stride = 8 * 4; // 8 floats: x, y, u, v, bodyU, bodyV, edgeWeight, zone
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 28);
    gl.bindVertexArray(null);

    this.uResolution = gl.getUniformLocation(prog, 'u_resolution');
    this.uTex = gl.getUniformLocation(prog, 'u_tex');
    this.uNormalTex = gl.getUniformLocation(prog, 'u_normalTex');
    this.uHasNormal = gl.getUniformLocation(prog, 'u_hasNormal');
    this.uIsBackView = gl.getUniformLocation(prog, 'u_isBackView');
    this.uRoughness = gl.getUniformLocation(prog, 'u_roughness');
    this.uLeftLight = gl.getUniformLocation(prog, 'u_leftLight');
    this.uRightLight = gl.getUniformLocation(prog, 'u_rightLight');
    this.uAmbientTint = gl.getUniformLocation(prog, 'u_ambientTint');
    this.uBlackFloor = gl.getUniformLocation(prog, 'u_blackFloor');
    this.uLightDirX = gl.getUniformLocation(prog, 'u_lightDirX');
    this.uYawAngle = gl.getUniformLocation(prog, 'u_yawAngle');
    this.uTimeSeed = gl.getUniformLocation(prog, 'u_timeSeed');

    // 1x1 neutral normal fallback texture
    const fb = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, fb);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([128, 128, 255, 255])
    );
    this.fallbackTexture = fb;
  }

  isSupported(): boolean {
    return this.gl !== null && this.program !== null && !this.contextLost;
  }

  private getOrUploadTexture(sourceCanvas: HTMLCanvasElement): WebGLTexture | null {
    const gl = this.gl;
    if (!gl) return null;
    const cached = this.textureCache.get(sourceCanvas);
    if (cached) return cached;

    const tex = gl.createTexture();
    if (!tex) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      sourceCanvas
    );
    gl.generateMipmap(gl.TEXTURE_2D);

    this.textureCache.set(sourceCanvas, tex);
    return tex;
  }

  render(
    width: number,
    height: number,
    mesh: BuiltGarmentMesh,
    colorCanvas: HTMLCanvasElement,
    normalCanvas: HTMLCanvasElement | undefined,
    lighting: WebcamRoomLighting,
    yawAngle: number,
    isBackView: boolean,
    frameTick: number
  ): HTMLCanvasElement | null {
    const gl = this.gl;
    if (!gl || !this.program || !this.vao || !this.vbo) return null;

    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }

    const albedoTex = this.getOrUploadTexture(colorCanvas);
    if (!albedoTex) return null;

    const normalTex =
      normalCanvas && !isBackView
        ? this.getOrUploadTexture(normalCanvas)
        : this.fallbackTexture;

    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.packedVertices, gl.DYNAMIC_DRAW);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, albedoTex);
    gl.uniform1i(this.uTex, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, normalTex);
    gl.uniform1i(this.uNormalTex, 1);

    gl.uniform2f(this.uResolution, width, height);
    gl.uniform1f(this.uHasNormal, normalCanvas && !isBackView ? 1.0 : 0.0);
    gl.uniform1f(this.uIsBackView, isBackView ? 1.0 : 0.0);
    gl.uniform1f(this.uRoughness, mesh.calibration.fabricRoughness);
    gl.uniform3fv(this.uLeftLight, lighting.leftRgb);
    gl.uniform3fv(this.uRightLight, lighting.rightRgb);
    gl.uniform3fv(this.uAmbientTint, lighting.ambientTintRgb);
    gl.uniform1f(this.uBlackFloor, lighting.blackFloor);
    gl.uniform1f(this.uLightDirX, lighting.lightDirX);
    gl.uniform1f(this.uYawAngle, yawAngle);
    gl.uniform1f(this.uTimeSeed, (frameTick % 120) * 0.13);

    gl.drawArrays(gl.TRIANGLES, 0, mesh.vertexCount);
    gl.bindVertexArray(null);

    return this.canvas;
  }
}
