import * as THREE from 'three';
import type { GraphicsTier } from '../graphicsQuality';

/**
 * Atmosphère physique partagée par le mode solo et la carte réelle :
 * ciel (Rayleigh/Mie approché + soleil HDR + nuages procéduraux),
 * éclairage d'environnement (IBL) généré à partir de ce même ciel,
 * et réglages de lumière / brouillard / étalonnage cohérents entre eux.
 *
 * Toutes les couleurs sont en RVB linéaire (radiance), le tone mapping
 * se fait à la fin (renderer ou PostPipeline).
 */

export type SkyMode = 'day' | 'golden';

export interface GradeSettings {
  /** Relève les noirs (≈ teinte des ombres) */
  lift: THREE.Vector3;
  /** Multiplie les hautes lumières (≈ balance des blancs) */
  gain: THREE.Vector3;
  gamma: number;
  saturation: number;
  /** 0 = linéaire, 1 = courbe en S complète */
  contrast: number;
  vignette: number;
  grain: number;
}

export interface AtmosphereSettings {
  mode: SkyMode;
  /** Direction normalisée vers le soleil (monde) */
  sunDir: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  /** Radiance du sol vu dans l'environnement (rebond) */
  ground: THREE.Color;
  cloudLit: THREE.Color;
  cloudShade: THREE.Color;
  cloudCover: number;
  halo: number;
  sunDisc: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  ambientIntensity: number;
  envIntensity: number;
  exposure: number;
  fogColor: THREE.Color;
  /** Densité « exp² » par mètre */
  fogDensity: number;
  /** Décroissance de la brume avec l'altitude (1/m) */
  fogFalloff: number;
  /** Altitude (y monde) où la brume est la plus dense */
  fogBaseY: number;
  /** Diffusion du soleil dans la brume (contre-jour) */
  inscatter: number;
  bloom: number;
  bloomThreshold: number;
  grade: GradeSettings;
}

export interface AtmosphereOptions {
  /** Albédo du sol (hex sRGB) pour le rebond de lumière */
  groundHex?: string;
  fogDensity?: number;
  fogFalloff?: number;
  fogBaseY?: number;
}

const lin = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);

/** Vitre ou lampe à deux teintes, jour et couchant (voir setGlow) */
export function glowMaterial(day: number, dusk: number): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({ color: day });
  mat.userData.glow = [day, dusk];
  return mat;
}

/** Allume ou éteint les vitres et lampes créées par glowMaterial */
export function setGlow(scene: THREE.Scene, golden: boolean): void {
  scene.traverse((obj) => {
    const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
    if (mat?.userData?.glow) mat.color.setHex(mat.userData.glow[golden ? 1 : 0]);
  });
}

/** Direction du soleil depuis un azimut (0 = +z, 90° = +x) et une hauteur en degrés */
export function sunDirection(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).normalize();
}

export function createAtmosphereSettings(
  mode: SkyMode,
  sunDir: THREE.Vector3,
  opts: AtmosphereOptions = {}
): AtmosphereSettings {
  const golden = mode === 'golden';
  const albedo = new THREE.Color(opts.groundHex ?? (golden ? '#8a5a3c' : '#7d6a58'));
  // Radiance approximative du sol éclairé (albédo × éclairement), bornée pour rester sobre
  const ground = albedo.clone().multiplyScalar(golden ? 0.42 : 0.62);
  ground.r = Math.min(ground.r, 0.32);
  ground.g = Math.min(ground.g, 0.26);
  ground.b = Math.min(ground.b, 0.22);

  if (golden) {
    return {
      mode,
      sunDir: sunDir.clone().normalize(),
      sunColor: lin(1.0, 0.58, 0.28),
      sunIntensity: 3.3,
      zenith: lin(0.04, 0.07, 0.18),
      horizon: lin(0.6, 0.34, 0.19),
      ground,
      cloudLit: lin(1.5, 0.8, 0.42),
      cloudShade: lin(0.11, 0.08, 0.12),
      cloudCover: 0.5,
      halo: 0.95,
      sunDisc: 30,
      hemiSky: lin(0.4, 0.38, 0.52),
      hemiGround: albedo.clone(),
      hemiIntensity: 0.75,
      ambientIntensity: 0,
      envIntensity: 1.45,
      exposure: 1.18,
      fogColor: lin(0.58, 0.36, 0.22),
      fogDensity: opts.fogDensity ?? 0.0026,
      fogFalloff: opts.fogFalloff ?? 0.012,
      fogBaseY: opts.fogBaseY ?? 0,
      inscatter: 0.9,
      bloom: 0.16,
      bloomThreshold: 1.25,
      grade: {
        lift: new THREE.Vector3(0.0, 0.006, 0.022),
        gain: new THREE.Vector3(1.03, 1.0, 0.95),
        gamma: 1.0,
        saturation: 1.0,
        contrast: 0.26,
        vignette: 0.24,
        grain: 0.022
      }
    };
  }

  return {
    mode,
    sunDir: sunDir.clone().normalize(),
    sunColor: lin(1.0, 0.95, 0.87),
    sunIntensity: 3.4,
    zenith: lin(0.065, 0.16, 0.44),
    horizon: lin(0.42, 0.52, 0.64),
    ground,
    cloudLit: lin(1.15, 1.13, 1.1),
    cloudShade: lin(0.34, 0.38, 0.46),
    cloudCover: 0.34,
    halo: 0.5,
    sunDisc: 34,
    hemiSky: lin(0.5, 0.6, 0.78),
    hemiGround: albedo.clone(),
    hemiIntensity: 0.26,
    ambientIntensity: 0,
    envIntensity: 0.85,
    exposure: 0.95,
    fogColor: lin(0.45, 0.53, 0.64),
    fogDensity: opts.fogDensity ?? 0.0022,
    fogFalloff: opts.fogFalloff ?? 0.012,
    fogBaseY: opts.fogBaseY ?? 0,
    inscatter: 0.45,
    bloom: 0.12,
    bloomThreshold: 1.4,
    grade: {
      lift: new THREE.Vector3(0.0, 0.004, 0.014),
      gain: new THREE.Vector3(1.015, 1.0, 0.985),
      gamma: 1.0,
      saturation: 1.06,
      contrast: 0.22,
      vignette: 0.2,
      grain: 0.018
    }
  };
}

// --------------------------------------------------------------------------- Ciel

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vDir = wp.xyz - cameraPosition;
    gl_Position = projectionMatrix * viewMatrix * wp;
    gl_Position.z = gl_Position.w; // toujours au plan lointain
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform float uCloudCover;
  uniform float uHalo;
  uniform float uSunDisc;
  uniform float uTime;
  varying vec3 vDir;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
               mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    const mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
    for (int i = 0; i < CLOUD_OCTAVES; i++) {
      s += a * vnoise(p);
      p = m * p;
      a *= 0.5;
    }
    return s;
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float up = max(h, 0.0);
    float mu = dot(d, uSunDir);
    float m = max(mu, 0.0);

    // Diffusion de Rayleigh approchée : zénith profond, horizon laiteux
    vec3 col = mix(uHorizon, uZenith, pow(up, 0.5));
    col = mix(col, uHorizon, exp(-up * 9.0) * 0.55);

    // Diffusion de Mie : halo large + auréole serrée autour du soleil
    col += uSunColor * (uHalo * (0.45 * pow(m, 5.0) + 0.9 * pow(m, 32.0)) * (0.35 + 0.65 * exp(-up * 3.0))
                        + 0.85 * pow(m, 220.0));

    // Disque solaire HDR (le bloom le fera rayonner)
    float disc = smoothstep(0.99990, 0.99996, mu);
    col += uSunColor * disc * uSunDisc;

    // Sous l'horizon : sol voilé par la brume
    col = mix(col, uGround, 1.0 - smoothstep(-0.2, 0.0, h));

    #if CLOUD_OCTAVES > 0
    if (h > 0.0 && uCloudCover > 0.0) {
      vec2 uv = d.xz / (h + 0.07) * 0.42 + vec2(uTime * 0.0045, uTime * 0.0017);
      float n = fbm(uv);
      float dens = smoothstep(1.0 - uCloudCover, 1.0 - uCloudCover + 0.3, n);
      dens *= smoothstep(0.0, 0.14, h);
      // Ombre propre : on compare la densité vers le soleil
      float n2 = fbm(uv + uSunDir.xz * 0.11);
      float lit = clamp(0.5 + (n - n2) * 4.0, 0.0, 1.0);
      vec3 cc = mix(uCloudShade, uCloudLit, lit);
      // Liseré argenté en contre-jour sur les bords fins
      cc += uSunColor * pow(m, 5.0) * 1.1 * (1.0 - dens);
      // Les nuages lointains se fondent dans la brume
      cc = mix(cc, uHorizon, exp(-h * 7.0) * 0.45);
      col = mix(col, cc, dens * 0.94);
    }
    #endif

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function createSkyMaterial(octaves: number, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'AtmosphereSky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    defines: { CLOUD_OCTAVES: octaves },
    uniforms,
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT
  });
}

export interface AtmosphereLights {
  sun: THREE.DirectionalLight;
  hemi?: THREE.HemisphereLight;
  ambient?: THREE.AmbientLight;
}

export interface AtmosphereInit {
  tier: GraphicsTier;
  /**
   * true : brouillard classique (FogExp2) dans les matériaux.
   * false : la brume est calculée par la PostPipeline à partir de la profondeur.
   */
  sceneFog: boolean;
  /** Supplément d'exposition du profil graphique */
  exposureBoost?: number;
}

/**
 * Ciel + IBL + réglage des lumières. Le ciel se dessine au plan lointain :
 * sa position n'a pas d'importance tant que la caméra est dedans.
 */
export class Atmosphere {
  readonly sky: THREE.Mesh;
  settings: AtmosphereSettings | null = null;
  private readonly uniforms: Record<string, THREE.IUniform>;
  private readonly pmrem: THREE.PMREMGenerator;
  private readonly envScene = new THREE.Scene();
  private envRT: THREE.WebGLRenderTarget | null = null;
  private readonly fog: THREE.FogExp2 | null;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly init: AtmosphereInit
  ) {
    this.uniforms = {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color() },
      uZenith: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uGround: { value: new THREE.Color() },
      uCloudLit: { value: new THREE.Color() },
      uCloudShade: { value: new THREE.Color() },
      uCloudCover: { value: 0.4 },
      uHalo: { value: 1 },
      uSunDisc: { value: 20 },
      uTime: { value: 0 }
    };
    const octaves = init.tier === 'low' ? 3 : 5;
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), createSkyMaterial(octaves, this.uniforms));
    this.sky.name = 'AtmosphereSky';
    this.sky.frustumCulled = false;
    // Dessiné après les opaques : les pixels déjà couverts sont rejetés par le test de profondeur
    this.sky.renderOrder = 1000;
    scene.add(this.sky);

    // Version « environnement » : même ciel sans disque solaire (le soleil direct
    // donne déjà ses reflets) et moins de détail.
    const envUniforms = { ...this.uniforms, uSunDisc: { value: 0 } };
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), createSkyMaterial(3, envUniforms));
    envSky.frustumCulled = false;
    this.envScene.add(envSky);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.fog = init.sceneFog ? new THREE.FogExp2(0xffffff, 0.002) : null;
    scene.fog = this.fog;
  }

  apply(settings: AtmosphereSettings, lights: AtmosphereLights): void {
    this.settings = settings;
    const u = this.uniforms;
    (u.uSunDir.value as THREE.Vector3).copy(settings.sunDir);
    (u.uSunColor.value as THREE.Color).copy(settings.sunColor);
    (u.uZenith.value as THREE.Color).copy(settings.zenith);
    (u.uHorizon.value as THREE.Color).copy(settings.horizon);
    (u.uGround.value as THREE.Color).copy(settings.ground);
    (u.uCloudLit.value as THREE.Color).copy(settings.cloudLit);
    (u.uCloudShade.value as THREE.Color).copy(settings.cloudShade);
    u.uCloudCover.value = settings.cloudCover;
    u.uHalo.value = settings.halo;
    u.uSunDisc.value = settings.sunDisc;

    // IBL cohérent avec le ciel visible
    this.envRT?.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0.02, 0.1, 200);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = settings.envIntensity;
    this.scene.background = null;

    if (this.fog) {
      this.fog.color.copy(settings.fogColor);
      this.fog.density = settings.fogDensity;
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = settings.exposure + (this.init.exposureBoost ?? 0);

    const { sun, hemi, ambient } = lights;
    sun.color.copy(settings.sunColor);
    sun.intensity = settings.sunIntensity;
    if (hemi) {
      hemi.color.copy(settings.hemiSky);
      hemi.groundColor.copy(settings.hemiGround);
      hemi.intensity = settings.hemiIntensity;
    }
    if (ambient) ambient.intensity = settings.ambientIntensity;
  }

  /** Anime les nuages */
  update(dt: number): void {
    this.uniforms.uTime.value += dt;
  }

  dispose(): void {
    this.scene.remove(this.sky);
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    this.envScene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
    });
    if (this.envRT && this.scene.environment === this.envRT.texture) this.scene.environment = null;
    this.envRT?.dispose();
    this.envRT = null;
    this.pmrem.dispose();
    if (this.scene.fog === this.fog) this.scene.fog = null;
  }
}
