import * as THREE from 'three';

/**
 * Sol du terrain : herbe rase des Hautes Terres et latérite mêlées. La part de terre nue
 * vient de l'attribut de sommet `earth` (0 = herbe, 1 = latérite) calculé avec le relief ;
 * un bruit en coordonnées monde découpe des bords de plaques irréguliers, à toutes les
 * échelles, pour que la grille du maillage ne se voie jamais.
 */

const PARS_V = /* glsl */ `
attribute float earth;
varying float vEarth;
varying vec3 vTerrW;
`;

const MAIN_V = /* glsl */ `
#include <project_vertex>
vEarth = earth;
vTerrW = (modelMatrix * vec4(transformed, 1.0)).xyz;
`;

const PARS_F = /* glsl */ `
uniform sampler2D grassMap;
varying float vEarth;
varying vec3 vTerrW;
float tHash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}
float tNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const MAP_F = /* glsl */ `
#ifdef USE_MAP
  vec4 earthCol = texture2D(map, vMapUv);
  vec4 grassCol = texture2D(grassMap, vMapUv * 0.93 + vec2(0.37, 0.11));
  float tn = tNoise(vTerrW.xz * 0.08) * 0.5 + tNoise(vTerrW.xz * 0.29) * 0.32 + tNoise(vTerrW.xz * 1.15) * 0.18;
  float ew = smoothstep(0.4, 0.6, vEarth + (tn - 0.5) * 0.95);
  vec4 groundCol = mix(grassCol, earthCol, ew);
  // Grandes variations douces (ombre des nuages, humidité, herbe plus ou moins sèche)
  float macro = tNoise(vTerrW.xz * 0.011) * 0.65 + tNoise(vTerrW.xz * 0.037) * 0.35;
  groundCol.rgb *= 0.84 + macro * 0.3;
  groundCol.rgb = mix(groundCol.rgb, groundCol.rgb * vec3(1.08, 1.02, 0.86), (1.0 - ew) * (1.0 - macro) * 0.5);
  diffuseColor *= groundCol;
#endif
`;

export function applyTerrainBlend(mat: THREE.MeshStandardMaterial, grassMap: THREE.Texture): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.grassMap = { value: grassMap };
    shader.vertexShader = PARS_V + shader.vertexShader.replace('#include <project_vertex>', MAIN_V);
    shader.fragmentShader = PARS_F + shader.fragmentShader.replace('#include <map_fragment>', MAP_F);
  };
  mat.customProgramCacheKey = () => 'terrainBlend1';
  mat.needsUpdate = true;
}

/** Bruit de valeur 2D (JS) pour répartir herbe et terre nue sur le maillage */
export function valueNoise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fz = z - zi;
  const h = (a: number, b: number) => {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = h(xi, zi);
  const b = h(xi + 1, zi);
  const c = h(xi, zi + 1);
  const d = h(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
