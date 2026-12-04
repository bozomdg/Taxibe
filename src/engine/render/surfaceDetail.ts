import * as THREE from 'three';
import type { GraphicsTier } from '../graphicsQuality';

/**
 * Finition des surfaces, appliquée une fois la scène construite :
 *  - filtrage anisotrope maximal (sol et routes nets en vue rasante) ;
 *  - normal maps générées à partir des textures procédurales marquées
 *    `texture.userData.relief = force` (joints de pavés, tuiles, briques, grain du bitume) ;
 *  - « patine » : légère variation d'albédo et de rugosité en coordonnées monde
 *    pour casser l'aspect plastique des couleurs unies (pas sur le niveau low).
 */

const normalCanvasCache = new WeakMap<object, HTMLCanvasElement>();
const normalTextureCache = new WeakMap<THREE.Texture, THREE.Texture>();

type SizedImage = CanvasImageSource & { width: number; height: number };

function isSizedImage(img: unknown): img is SizedImage {
  return (
    typeof img === 'object' &&
    img !== null &&
    typeof (img as { width?: unknown }).width === 'number' &&
    typeof (img as { height?: unknown }).height === 'number' &&
    (img instanceof HTMLCanvasElement || img instanceof HTMLImageElement || (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap))
  );
}

/** Hauteur = luminance ; Sobel bouclé (les textures se répètent) */
function buildNormalCanvas(image: SizedImage): HTMLCanvasElement | null {
  const cached = normalCanvasCache.get(image);
  if (cached) return cached;
  const w = image.width;
  const h = image.height;
  if (!w || !h) return null;
  const src = document.createElement('canvas');
  src.width = w;
  src.height = h;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  if (!sctx) return null;
  sctx.drawImage(image, 0, 0);
  const pixels = sctx.getImageData(0, 0, w, h).data;
  const height = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    height[i] = (pixels[i * 4] * 0.2126 + pixels[i * 4 + 1] * 0.7152 + pixels[i * 4 + 2] * 0.0722) / 255;
  }
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  if (!octx) return null;
  const img = octx.createImageData(w, h);
  const k = 2.2;
  const at = (x: number, y: number) => height[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx =
        at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const dy =
        at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      // Canvas : y vers le bas ; texture : v vers le haut (flipY)
      let nx = -dx * k;
      let ny = dy * k;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;
      const o = (y * w + x) * 4;
      img.data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[o + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  normalCanvasCache.set(image, out);
  return out;
}

function normalMapFor(map: THREE.Texture, maxAniso: number): THREE.Texture | null {
  let nt = normalTextureCache.get(map);
  if (!nt) {
    if (!isSizedImage(map.image)) return null;
    const canvas = buildNormalCanvas(map.image);
    if (!canvas) return null;
    nt = new THREE.CanvasTexture(canvas);
    nt.name = `${map.name || 'surface'}.normal`;
    normalTextureCache.set(map, nt);
  }
  nt.wrapS = map.wrapS;
  nt.wrapT = map.wrapT;
  nt.repeat.copy(map.repeat);
  nt.offset.copy(map.offset);
  nt.center.copy(map.center);
  nt.rotation = map.rotation;
  nt.flipY = map.flipY;
  nt.anisotropy = maxAniso;
  nt.needsUpdate = true;
  return nt;
}

// ---------------------------------------------------------------- Patine

const WEATHER_VERTEX = /* glsl */ `
#include <project_vertex>
{
  vec4 wPos = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
    wPos = batchingMatrix * wPos;
  #endif
  #ifdef USE_INSTANCING
    wPos = instanceMatrix * wPos;
  #endif
  vWeatherPos = (modelMatrix * wPos).xyz;
}
`;

const WEATHER_PARS = /* glsl */ `
varying vec3 vWeatherPos;
float wHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float wNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(wHash(i), wHash(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(wHash(i + vec3(0.0, 1.0, 0.0)), wHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(wHash(i + vec3(0.0, 0.0, 1.0)), wHash(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(wHash(i + vec3(0.0, 1.0, 1.0)), wHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
`;

const WEATHER_COLOR = /* glsl */ `
#include <color_fragment>
float wFine = wNoise(vWeatherPos * 0.9) * 0.55 + wNoise(vWeatherPos * 3.1) * 0.45;
float wMacro = wNoise(vWeatherPos * 0.07);
diffuseColor.rgb *= 1.0 + ((wFine - 0.5) * 0.14 + (wMacro - 0.5) * 0.16) * WEATHER_AMOUNT;
`;

const WEATHER_ROUGHNESS = /* glsl */ `
#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + (wFine - 0.5) * 0.16 * WEATHER_AMOUNT, 0.03, 1.0);
`;

function weatheringPatch(amount: number) {
  const amountStr = amount.toFixed(2);
  return (shader: THREE.WebGLProgramParametersWithUniforms) => {
    if (!shader.fragmentShader.includes('#include <roughnessmap_fragment>')) return;
    shader.vertexShader = 'varying vec3 vWeatherPos;\n' + shader.vertexShader.replace('#include <project_vertex>', WEATHER_VERTEX);
    shader.fragmentShader =
      `#define WEATHER_AMOUNT ${amountStr}\n` +
      WEATHER_PARS +
      shader.fragmentShader
        .replace('#include <color_fragment>', WEATHER_COLOR)
        .replace('#include <roughnessmap_fragment>', WEATHER_ROUGHNESS);
  };
}

const patches = new Map<string, (shader: THREE.WebGLProgramParametersWithUniforms) => void>();

export interface SurfaceDetailOptions {
  tier: GraphicsTier;
}

export function enhanceSurfaces(root: THREE.Object3D, renderer: THREE.WebGLRenderer, opts: SurfaceDetailOptions): void {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const weatherAmount = opts.tier === 'low' ? 0 : opts.tier === 'medium' ? 0.8 : 1;
  const patchKey = weatherAmount.toFixed(2);
  let patch = patches.get(patchKey);
  if (!patch && weatherAmount > 0) {
    patch = weatheringPatch(weatherAmount);
    patches.set(patchKey, patch);
  }
  const seen = new Set<THREE.Material>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      const std = mat as THREE.MeshStandardMaterial;
      if (!std.isMeshStandardMaterial) continue;

      const map = std.map;
      if (map) {
        if (map.anisotropy < maxAniso) {
          map.anisotropy = maxAniso;
          map.needsUpdate = true;
        }
        const relief = (map.userData as { relief?: number }).relief;
        if (relief && !std.normalMap && opts.tier !== 'low') {
          const nt = normalMapFor(map, maxAniso);
          if (nt) {
            std.normalMap = nt;
            std.normalScale.set(relief, relief);
            std.needsUpdate = true;
          }
        }
      }

      const ownCompile = Object.prototype.hasOwnProperty.call(std, 'onBeforeCompile');
      if (patch && !ownCompile && !std.transparent && !(std.userData as { noWeathering?: boolean }).noWeathering) {
        std.onBeforeCompile = patch;
        std.customProgramCacheKey = () => `weather${patchKey}`;
        std.needsUpdate = true;
      }
    }
  });
}
