import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import type { GraphicsTier } from '../graphicsQuality';
import type { Atmosphere } from './atmosphere';

/**
 * Chaîne de post-traitement HDR, volontairement compacte (pas d'EffectComposer :
 * on garde la main sur la profondeur et sur le nombre de passes) :
 *
 *   scène → RT HDR (MSAA ×4 + profondeur)
 *        → GTAO (occlusion ambiante, depuis la profondeur seule)       [high / ultra]
 *        → bloom « dual Kawase » (chaîne de demi-résolutions)
 *        → composite : AO · brume en altitude + diffusion solaire · bloom
 *                      · exposition · ACES · étalonnage · vignette · grain
 *
 * Le niveau « low » n'utilise pas de post-traitement (rendu direct).
 */

export interface PostPipelineOptions {
  tier: GraphicsTier;
}

const FS_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const DOWNSAMPLE_FRAGMENT = /* glsl */ `
  uniform sampler2D tSrc;
  uniform vec2 uTexel;
  uniform float uThreshold;
  uniform float uKnee;
  varying vec2 vUv;
  void main() {
    vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
    s += texture2D(tSrc, vUv - uTexel).rgb;
    s += texture2D(tSrc, vUv + uTexel).rgb;
    s += texture2D(tSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb;
    s += texture2D(tSrc, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
    vec3 c = s / 8.0;
    #ifdef PREFILTER
      c = min(c, vec3(48.0)); // anti « lucioles »
      float br = max(c.r, max(c.g, c.b));
      float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
      soft = soft * soft / (4.0 * uKnee + 1e-4);
      c *= max(soft, br - uThreshold) / max(br, 1e-4);
    #endif
    gl_FragColor = vec4(c, 1.0);
  }
`;

const UPSAMPLE_FRAGMENT = /* glsl */ `
  uniform sampler2D tSrc;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec2 h = uTexel;
    vec3 s = texture2D(tSrc, vUv + vec2(-h.x * 2.0, 0.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(-h.x, h.y)).rgb * 2.0;
    s += texture2D(tSrc, vUv + vec2(0.0, h.y * 2.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(h.x, h.y)).rgb * 2.0;
    s += texture2D(tSrc, vUv + vec2(h.x * 2.0, 0.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(h.x, -h.y)).rgb * 2.0;
    s += texture2D(tSrc, vUv + vec2(0.0, -h.y * 2.0)).rgb;
    s += texture2D(tSrc, vUv + vec2(-h.x, -h.y)).rgb * 2.0;
    gl_FragColor = vec4(s / 12.0, 1.0);
  }
`;

const COMPOSITE_FRAGMENT = /* glsl */ `
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform sampler2D tBloom;
  uniform sampler2D tAO;
  uniform float uBloom;
  uniform float uAOIntensity;
  uniform float uExposure;
  uniform vec2 uResolution;
  uniform float uTime;

  uniform mat4 uProjInv;
  uniform mat4 uCamWorld;
  uniform vec3 uCamPos;
  uniform float uFar;
  uniform vec3 uFogColor;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uFogDensity;
  uniform float uFogFalloff;
  uniform float uFogBaseY;
  uniform float uInscatter;

  uniform vec3 uLift;
  uniform vec3 uGain;
  uniform float uGamma;
  uniform float uSaturation;
  uniform float uContrast;
  uniform float uVignette;
  uniform float uGrain;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  // ACES « fitted » (même courbe que THREE.ACESFilmicToneMapping)
  vec3 rrtOdtFit(vec3 v) {
    vec3 a = v * (v + 0.0245786) - 0.000090537;
    vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
    return a / b;
  }
  vec3 acesFilmic(vec3 color) {
    const mat3 inMat = mat3(
      vec3(0.59719, 0.07600, 0.02840),
      vec3(0.35458, 0.90834, 0.13383),
      vec3(0.04823, 0.01566, 0.83777));
    const mat3 outMat = mat3(
      vec3(1.60475, -0.10208, -0.00327),
      vec3(-0.53108, 1.10813, -0.07276),
      vec3(-0.07367, -0.00605, 1.07602));
    color = inMat * (color / 0.6);
    color = rrtOdtFit(color);
    return clamp(outMat * color, 0.0, 1.0);
  }
  vec3 toSRGB(vec3 c) {
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }

  void main() {
    vec3 col = texture2D(tColor, vUv).rgb;
    float depth = texture2D(tDepth, vUv).x;
    bool sky = depth >= 1.0;

    #ifdef USE_AO
      if (!sky) col *= mix(1.0, texture2D(tAO, vUv).r, uAOIntensity);
    #endif

    #ifdef USE_FOG
    if (!sky) {
      vec4 vp = uProjInv * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vp.xyz /= vp.w;
      vec3 wp = (uCamWorld * vec4(vp.xyz, 1.0)).xyz;
      vec3 ray = wp - uCamPos;
      float dist = length(ray);
      vec3 rd = ray / max(dist, 1e-4);
      // Brume plus dense dans les creux (vallées, bas-fonds)
      float hf = exp(-uFogFalloff * max(0.5 * (uCamPos.y + wp.y) - uFogBaseY, 0.0));
      float od = uFogDensity * dist;
      float fogAmt = 1.0 - exp(-od * od * hf);
      fogAmt = max(fogAmt, smoothstep(uFar * 0.8, uFar * 0.985, dist));
      float m = max(dot(rd, uSunDir), 0.0);
      vec3 fogCol = uFogColor + uSunColor * (pow(m, 8.0) * uInscatter);
      col = mix(col, fogCol, fogAmt);
    }
    #endif

    #ifdef USE_BLOOM
      col += texture2D(tBloom, vUv).rgb * uBloom;
    #endif

    col = acesFilmic(col * uExposure);
    col = toSRGB(col);

    // Étalonnage (espace affiché) : lift / gamma / gain, contraste, saturation
    col = col * uGain + uLift * (1.0 - col);
    col = pow(max(col, 0.0), vec3(1.0 / uGamma));
    col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);
    float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(l), col, uSaturation);

    // Vignette optique
    vec2 q = vUv - 0.5;
    q.x *= uResolution.x / uResolution.y;
    float v = 1.0 - smoothstep(0.3, 1.05, length(q));
    col *= mix(1.0 - uVignette, 1.0, v);

    // Grain argentique (plus visible dans les tons moyens) + tramage anti-banding
    vec2 px = vUv * uResolution;
    float g = hash12(px + fract(uTime * 7.31) * 911.0) - 0.5;
    col += g * uGrain * (1.0 - abs(l - 0.45) * 1.4);
    col += (hash12(px * 1.37 + 17.0) - 0.5) / 255.0;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

interface BloomLevel {
  rt: THREE.WebGLRenderTarget;
}

export class PostPipeline {
  private readonly sceneRT: THREE.WebGLRenderTarget;
  private readonly bloomLevels: BloomLevel[] = [];
  private readonly quad = new FullScreenQuad();
  private readonly prefilterMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly gtao: GTAOPass | null = null;
  private readonly aoScale: number;
  private atmosphere: Atmosphere | null = null;
  private exposureBoost = 0;
  private time = 0;
  private readonly size = new THREE.Vector2();

  static create(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    opts: PostPipelineOptions
  ): PostPipeline | null {
    if (opts.tier === 'low') return null;
    if (!renderer.capabilities.isWebGL2) return null;
    try {
      return new PostPipeline(renderer, scene, camera, opts);
    } catch (err) {
      console.warn('[rendu] post-traitement indisponible, rendu direct', err);
      return null;
    }
  }

  private constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    opts: PostPipelineOptions
  ) {
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x);
    const h = Math.max(1, this.size.y);
    const hdrOK = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
    const type = hdrOK ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const samples = Math.min(4, renderer.capabilities.maxSamples);

    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {
      type,
      samples,
      depthTexture: new THREE.DepthTexture(w, h)
    });
    this.sceneRT.texture.name = 'PostPipeline.scene';

    const levels = opts.tier === 'medium' ? 4 : 5;
    for (let i = 0; i < levels; i++) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
      rt.texture.name = `PostPipeline.bloom${i}`;
      this.bloomLevels.push({ rt });
    }

    const fsBase = { vertexShader: FS_VERTEX, depthTest: false, depthWrite: false, toneMapped: false };
    const downUniforms = () => ({
      tSrc: { value: null as THREE.Texture | null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 1.3 },
      uKnee: { value: 0.6 }
    });
    this.prefilterMat = new THREE.ShaderMaterial({
      ...fsBase,
      defines: { PREFILTER: 1 },
      uniforms: downUniforms(),
      fragmentShader: DOWNSAMPLE_FRAGMENT
    });
    this.downMat = new THREE.ShaderMaterial({ ...fsBase, uniforms: downUniforms(), fragmentShader: DOWNSAMPLE_FRAGMENT });
    this.upMat = new THREE.ShaderMaterial({
      ...fsBase,
      uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
      fragmentShader: UPSAMPLE_FRAGMENT,
      blending: THREE.AdditiveBlending,
      transparent: true
    });

    // Occlusion ambiante : profondeur MSAA résolue, normales reconstruites
    if (opts.tier === 'high' || opts.tier === 'ultra') {
      this.aoScale = opts.tier === 'ultra' ? 1 : 0.5;
      const gtao = new GTAOPass(scene, camera, Math.ceil(w * this.aoScale), Math.ceil(h * this.aoScale), {
        depthTexture: this.sceneRT.depthTexture as THREE.DepthTexture
      });
      gtao.output = GTAOPass.OUTPUT.Off;
      gtao.updateGtaoMaterial({
        radius: 1.6,
        distanceExponent: 1.6,
        thickness: 3,
        scale: 1.15,
        samples: opts.tier === 'ultra' ? 16 : 10,
        distanceFallOff: 1,
        screenSpaceRadius: false
      });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: opts.tier === 'ultra' ? 16 : 10 });
      this.gtao = gtao;
    } else {
      this.aoScale = 0;
    }

    const defines: Record<string, number> = { USE_FOG: 1, USE_BLOOM: 1 };
    if (this.gtao) defines.USE_AO = 1;
    this.compositeMat = new THREE.ShaderMaterial({
      ...fsBase,
      defines,
      uniforms: {
        tColor: { value: this.sceneRT.texture },
        tDepth: { value: this.sceneRT.depthTexture },
        tBloom: { value: this.bloomLevels[0].rt.texture },
        tAO: { value: this.gtao ? this.gtao.pdRenderTarget.texture : null },
        uBloom: { value: 0.12 },
        uAOIntensity: { value: 0.85 },
        uExposure: { value: 1 },
        uResolution: { value: new THREE.Vector2(w, h) },
        uTime: { value: 0 },
        uProjInv: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uFar: { value: 1000 },
        uFogColor: { value: new THREE.Color(0.7, 0.75, 0.8) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uFogDensity: { value: 0.002 },
        uFogFalloff: { value: 0.01 },
        uFogBaseY: { value: 0 },
        uInscatter: { value: 0.5 },
        uLift: { value: new THREE.Vector3() },
        uGain: { value: new THREE.Vector3(1, 1, 1) },
        uGamma: { value: 1 },
        uSaturation: { value: 1 },
        uContrast: { value: 0.2 },
        uVignette: { value: 0.2 },
        uGrain: { value: 0.02 }
      },
      fragmentShader: COMPOSITE_FRAGMENT
    });

    this.resizeTargets(w, h);
  }

  /** La brume et l'étalonnage suivent l'atmosphère courante (relu à chaque image) */
  setAtmosphere(atmosphere: Atmosphere | null, exposureBoost = 0): void {
    this.atmosphere = atmosphere;
    this.exposureBoost = exposureBoost;
  }

  /** À appeler après renderer.setSize / setPixelRatio */
  setSize(): void {
    this.renderer.getDrawingBufferSize(this.size);
    this.resizeTargets(Math.max(1, this.size.x), Math.max(1, this.size.y));
  }

  private resizeTargets(w: number, h: number): void {
    this.sceneRT.setSize(w, h);
    let bw = Math.max(1, Math.floor(w / 2));
    let bh = Math.max(1, Math.floor(h / 2));
    for (const level of this.bloomLevels) {
      level.rt.setSize(bw, bh);
      bw = Math.max(1, Math.floor(bw / 2));
      bh = Math.max(1, Math.floor(bh / 2));
    }
    if (this.gtao) this.gtao.setSize(Math.ceil(w * this.aoScale), Math.ceil(h * this.aoScale));
    (this.compositeMat.uniforms.uResolution.value as THREE.Vector2).set(w, h);
  }

  private blit(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  render(dt: number): void {
    const renderer = this.renderer;
    const camera = this.camera;
    const atm = this.atmosphere?.settings ?? null;
    this.time += dt;

    // 1. Scène en HDR linéaire
    renderer.setRenderTarget(this.sceneRT);
    renderer.render(this.scene, camera);

    // 2. Occlusion ambiante
    if (this.gtao) this.gtao.render(renderer, this.sceneRT, this.sceneRT, dt, false);

    // 3. Bloom : seuil + chaîne descendante, puis remontée additive
    const prevAutoClear = renderer.autoClear;
    const threshold = atm ? atm.bloomThreshold : 1.3;
    let src: THREE.Texture = this.sceneRT.texture;
    let srcW = this.sceneRT.width;
    let srcH = this.sceneRT.height;
    this.bloomLevels.forEach((level, i) => {
      const mat = i === 0 ? this.prefilterMat : this.downMat;
      mat.uniforms.tSrc.value = src;
      (mat.uniforms.uTexel.value as THREE.Vector2).set(1 / srcW, 1 / srcH);
      mat.uniforms.uThreshold.value = threshold;
      this.blit(mat, level.rt);
      src = level.rt.texture;
      srcW = level.rt.width;
      srcH = level.rt.height;
    });
    renderer.autoClear = false;
    for (let i = this.bloomLevels.length - 1; i > 0; i--) {
      const lower = this.bloomLevels[i].rt;
      this.upMat.uniforms.tSrc.value = lower.texture;
      (this.upMat.uniforms.uTexel.value as THREE.Vector2).set(1 / lower.width, 1 / lower.height);
      this.blit(this.upMat, this.bloomLevels[i - 1].rt);
    }
    renderer.autoClear = prevAutoClear;

    // 4. Composite final à l'écran
    const u = this.compositeMat.uniforms;
    (u.uProjInv.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
    (u.uCamWorld.value as THREE.Matrix4).copy(camera.matrixWorld);
    (u.uCamPos.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld);
    u.uFar.value = camera.far;
    u.uTime.value = this.time;
    if (atm) {
      (u.uFogColor.value as THREE.Color).copy(atm.fogColor);
      (u.uSunDir.value as THREE.Vector3).copy(atm.sunDir);
      (u.uSunColor.value as THREE.Color).copy(atm.sunColor);
      u.uFogDensity.value = atm.fogDensity;
      u.uFogFalloff.value = atm.fogFalloff;
      u.uFogBaseY.value = atm.fogBaseY;
      u.uInscatter.value = atm.inscatter;
      u.uBloom.value = atm.bloom;
      u.uExposure.value = atm.exposure + this.exposureBoost;
      (u.uLift.value as THREE.Vector3).copy(atm.grade.lift);
      (u.uGain.value as THREE.Vector3).copy(atm.grade.gain);
      u.uGamma.value = atm.grade.gamma;
      u.uSaturation.value = atm.grade.saturation;
      u.uContrast.value = atm.grade.contrast;
      u.uVignette.value = atm.grade.vignette;
      u.uGrain.value = atm.grade.grain;
    }
    this.blit(this.compositeMat, null);
  }

  dispose(): void {
    this.sceneRT.depthTexture?.dispose();
    this.sceneRT.dispose();
    this.bloomLevels.forEach((l) => l.rt.dispose());
    this.prefilterMat.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.compositeMat.dispose();
    this.quad.dispose();
    this.gtao?.dispose();
  }
}
