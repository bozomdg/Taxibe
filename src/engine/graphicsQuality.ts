import * as THREE from 'three';

/**
 * Niveau de qualité graphique. L'App.tsx le stocke, le canvas le lit au
 * montage ET en dérive un sous-ensemble appliqué dans la boucle (DPR,
 * densité trafic). Un changement de profil remonte le canvas via sa key.
 */
export type GraphicsTier = 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsQuality {
  tier: GraphicsTier;
  /** Densité trafic 0..1 relative à la valeur de la ligne */
  trafficDensity: number;
  /** Distance de rendu augmentée : utile pour le brouillard */
  drawDistance: number;
  /** Post-processing léger (bloom-like via tone mapping tweak) */
  postExposureBoost: number;
}

const DEFAULT_TIER: GraphicsTier = 'high';
const STORAGE_KEY = 'taxibe:graphics:v1';

const PROFILES: Record<GraphicsTier, GraphicsQuality> = {
  low: { tier: 'low', trafficDensity: 0.45, drawDistance: 420, postExposureBoost: 0 },
  medium: { tier: 'medium', trafficDensity: 0.7, drawDistance: 540, postExposureBoost: 0 },
  high: { tier: 'high', trafficDensity: 1.0, drawDistance: 650, postExposureBoost: 0.02 },
  ultra: { tier: 'ultra', trafficDensity: 1.25, drawDistance: 800, postExposureBoost: 0.05 }
};

export function getQualityProfile(tier: GraphicsTier): GraphicsQuality {
  return PROFILES[tier];
}

export function readGraphicsQuality(): GraphicsQuality {
  if (typeof window === 'undefined') return PROFILES[DEFAULT_TIER];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw && (raw === 'low' || raw === 'medium' || raw === 'high' || raw === 'ultra')) {
      return PROFILES[raw as GraphicsTier];
    }
  } catch {
    /* localStorage indisponible (iframe sandbox, mode privé Safari) */
  }
  return PROFILES[autoDetectTier()];
}

export function writeGraphicsQuality(tier: GraphicsTier): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, tier);
  } catch {
    /* ignore */
  }
}

/**
 * Détection auto du niveau recommandé. On croise :
 *  - navigator.hardwareConcurrency (threads CPU)
 *  - navigator.deviceMemory (RAM GPU indirect)
 *  - UNMASKED_RENDERER_WEBGL (nom GPU si exposé)
 *  - userAgent mobile
 *
 * Objectif : éviter de lancer "Ultra" sur un smartphone, et "Low" sur une 4080.
 */
export function autoDetectTier(): GraphicsTier {
  if (typeof navigator === 'undefined') return DEFAULT_TIER;

  const ua = navigator.userAgent || '';
  const isMobile = /Android|iPhone|iPad|iPod|IEMobile|Opera Mini/i.test(ua);

  const cores = (navigator as Navigator & { hardwareConcurrency?: number })
    .hardwareConcurrency ?? 4;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;

  let gpuScore = 0;
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl2') ||
      canvas.getContext('webgl')) as WebGLRenderingContext | null;
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg
        ? (gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) as string) || ''
        : '';
      const lower = renderer.toLowerCase();
      if (/rtx|radeon rx [6-9]|arc a7|apple m[1-9]/i.test(lower)) gpuScore = 3;
      else if (/gtx 1[0-9]|radeon rx 5|apple m1/i.test(lower)) gpuScore = 2;
      else if (/intel.*(hd|uhd|iris)/i.test(lower)) gpuScore = 1;
      else gpuScore = 1;
    }
  } catch {
    gpuScore = 1;
  }

  if (isMobile) {
    if (cores >= 8 && mem >= 6) return 'medium';
    return 'low';
  }
  if (gpuScore >= 3 && cores >= 8 && mem >= 8) return 'ultra';
  if (gpuScore >= 2 && cores >= 6) return 'high';
  if (cores >= 4) return 'medium';
  return 'low';
}

/**
 * Construit une mini-scène utilisée exclusivement par PMREMGenerator pour
 * produire une texture d'environnement cubique filtrée (reflets PBR).
 *
 * Pas de textures externes, tout procédural : on simule un ciel gradient,
 * un sol clair, et quelques plans colorés latéraux pour avoir une lumière
 * d'ambiance directionnelle et des reflets crédibles sur les carrosseries.
 *
 * Après génération l'appelant doit traverse + dispose chaque géométrie/matériau.
 */
export function buildPbrEnvironmentScene(isGolden: boolean): THREE.Scene {
  const envScene = new THREE.Scene();

  // Ciel : grand dôme intérieur avec gradient vertical
  const skyGeo = new THREE.SphereGeometry(100, 20, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      topColor: { value: new THREE.Color(isGolden ? 0xffc49b : 0xaad4ff) },
      horizonColor: { value: new THREE.Color(isGolden ? 0xffe7cc : 0xe9f3ff) },
      groundColor: { value: new THREE.Color(isGolden ? 0x8a6a4a : 0x6b7280) }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y;
        vec3 col = h > 0.0
          ? mix(horizonColor, topColor, smoothstep(0.0, 0.7, h))
          : mix(horizonColor, groundColor, smoothstep(0.0, -0.4, h));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  // Soleil (source brillante)
  const sunMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0xffd9a0 : 0xfffce8
  });
  const sun = new THREE.Mesh(new THREE.SphereGeometry(6, 10, 10), sunMat);
  sun.position.set(40, 55, -20);
  envScene.add(sun);

  // Réflecteurs latéraux pour animer les carrosseries métallisées
  const bounceMat = new THREE.MeshBasicMaterial({
    color: isGolden ? 0xffb080 : 0xbcd9ff
  });
  const left = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), bounceMat);
  left.position.set(-30, 10, 0);
  left.lookAt(0, 10, 0);
  envScene.add(left);
  const right = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), bounceMat);
  right.position.set(30, 10, 0);
  right.lookAt(0, 10, 0);
  envScene.add(right);

  // Sol clair pour le hemi
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshBasicMaterial({
      color: isGolden ? 0x9a7b55 : 0x707a84
    })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -10;
  envScene.add(ground);

  return envScene;
}
