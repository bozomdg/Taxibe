import * as THREE from 'three';

const WIPE_BINS = 64;
const MAX_WIPE_ANGLE = 1.95;

const WS_RAIN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WS_RAIN_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uRain;
  uniform float uSpeed;
  uniform vec2 uSize;
  uniform vec2 uPivot0;
  uniform vec2 uPivot1;
  uniform vec2 uBladeRange;
  uniform sampler2D uWipeTex;
  uniform vec3 uSkyColor;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  // Goutte mobile avec traînée humide
  vec3 rainLayer(vec2 uv, float scale, float speedFactor, float seedOffset) {
    vec2 aspect = vec2(uSize.x / max(0.2, uSize.y), 1.0);
    vec2 st = uv * aspect * scale;
    // À haute vitesse, les gouttes filent vers le haut/extérieur ; à l'arrêt, elles coulent vers le bas
    float flowDir = mix(-0.18, 0.42, clamp(uSpeed / 22.0, 0.0, 1.0));
    float t = uTime * (0.45 + uRain * 0.65) * speedFactor;

    vec2 cellId = floor(st);
    vec2 cellUv = fract(st) - 0.5;

    float dropMask = 0.0;
    float trailMask = 0.0;
    vec2 normalOffset = vec2(0.0);

    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec2 neighbor = vec2(float(dx), float(dy));
        vec2 id = cellId + neighbor;
        vec2 rnd = hash22(id + seedOffset);
        if (rnd.x > 0.25 + uRain * 0.72) continue;

        float phase = fract(t * (0.35 + rnd.y * 0.45) + rnd.x * 6.28);
        float driftY = flowDir * (phase - 0.5) * 0.95;
        float wobbleX = sin(phase * 12.56 + rnd.x * 6.28) * 0.08;
        vec2 center = neighbor + vec2((rnd.x - 0.5) * 0.68 + wobbleX, (rnd.y - 0.5) * 0.68 + driftY) - cellUv;

        // Légère élongation verticale
        vec2 d = center * vec2(1.0, 0.84);
        float dist = length(d);
        float rad = mix(0.09, 0.19, rnd.y) * (0.55 + 0.45 * uRain);
        float drop = smoothstep(rad, rad * 0.42, dist);
        if (drop > dropMask) {
          dropMask = drop;
          normalOffset = d / max(0.001, rad);
        }

        // Traînée laissée derrière la goutte qui glisse
        float trailLen = 0.45;
        float behind = -center.y * sign(flowDir + 0.0001);
        if (behind > 0.0 && behind < trailLen) {
          float trRad = rad * 0.42 * (1.0 - behind / trailLen);
          float tr = smoothstep(trRad, trRad * 0.2, abs(center.x));
          trailMask = max(trailMask, tr * 0.55);
        }
      }
    }
    return vec3(dropMask, trailMask, length(normalOffset));
  }

  float wipeWetnessAt(vec2 posMeters, vec2 pivotMeters) {
    vec2 rel = posMeters - pivotMeters;
    float r = length(rel);
    if (r < uBladeRange.x || r > uBladeRange.y) return 1.0;
    // Le balai s'étend vers +X (angle = 0) et balaie vers +Y (angle > 0)
    float ang = atan(rel.y, rel.x);
    if (ang < -0.08 || ang > MAX_WIPE_ANGLE) return 1.0;
    float u = clamp(ang / MAX_WIPE_ANGLE, 0.0, 1.0);
    return u;
  }

  void main() {
    if (uRain < 0.02) discard;

    // Position en mètres par rapport au centre du pare-brise
    vec2 posM = (vUv - 0.5) * uSize;

    // État d'essuyage des deux balais via uWipeTex (ligne 0 = balai 0, ligne 1 = balai 1)
    float wipeFactor = 1.0;
    float u0 = wipeWetnessAt(posM, uPivot0);
    if (u0 <= 1.0 && u0 >= 0.0 && (posM.x - uPivot0.x) >= -0.05) {
      float w0 = texture2D(uWipeTex, vec2(u0, 0.25)).r;
      wipeFactor = min(wipeFactor, w0);
    }
    float u1 = wipeWetnessAt(posM, uPivot1);
    if (u1 <= 1.0 && u1 >= 0.0 && (posM.x - uPivot1.x) >= -0.05) {
      float w1 = texture2D(uWipeTex, vec2(u1, 0.75)).r;
      wipeFactor = min(wipeFactor, w1);
    }

    // Une seule couche : la seconde (petites gouttes) donnait un effet de neige et coûtait 9 tours de boucle par pixel
    vec3 l1 = rainLayer(vUv, 13.0, 1.0, 1.3);

    float drops = l1.x;
    float trails = l1.y;

    // Goutte = lentille presque transparente : centre clair, bord sombre (réfraction), pas un disque blanc
    float edge = smoothstep(0.45, 1.0, l1.z) * drops;
    float wetGlass = smoothstep(0.04, 0.55, wipeFactor);
    float dropAlpha = drops * (0.1 + 0.22 * uRain) * (0.08 + 0.92 * wetGlass) * (0.6 + 0.9 * edge);
    float trailAlpha = trails * 0.14 * uRain * wetGlass;
    float mistAlpha = 0.09 * uRain * (0.12 + 0.88 * wetGlass);

    float totalAlpha = clamp(dropAlpha + trailAlpha + mistAlpha, 0.0, 0.55);
    if (totalAlpha < 0.005) discard;

    vec3 col = mix(uSkyColor * 1.08 + vec3(0.04), uSkyColor * 0.38, edge);

    gl_FragColor = vec4(col, totalAlpha);
  }
`.replace(/MAX_WIPE_ANGLE/g, MAX_WIPE_ANGLE.toFixed(4));

export interface WindshieldRainSystem {
  mesh: THREE.Mesh;
  update: (
    dt: number,
    rainIntensity: number,
    speedMs: number,
    wiperAngle0: number,
    wiperAngle1: number,
    skyColor: THREE.Color,
    sheltered?: boolean
  ) => void;
  dispose: () => void;
}

export function createWindshieldRain(
  wsWidth: number,
  wsHeight: number,
  pivot0X: number,
  pivot1X: number,
  bladeInnerR: number,
  bladeOuterR: number
): WindshieldRainSystem {
  const wipeData = new Uint8Array(WIPE_BINS * 2);
  wipeData.fill(255);
  const wipeTex = new THREE.DataTexture(wipeData, WIPE_BINS, 2, THREE.RedFormat, THREE.UnsignedByteType);
  wipeTex.minFilter = THREE.LinearFilter;
  wipeTex.magFilter = THREE.LinearFilter;
  wipeTex.wrapS = THREE.ClampToEdgeWrapping;
  wipeTex.wrapT = THREE.ClampToEdgeWrapping;
  wipeTex.needsUpdate = true;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uRain: { value: 0 },
      uSpeed: { value: 0 },
      uSize: { value: new THREE.Vector2(wsWidth, wsHeight) },
      uPivot0: { value: new THREE.Vector2(pivot0X, -wsHeight * 0.48) },
      uPivot1: { value: new THREE.Vector2(pivot1X, -wsHeight * 0.48) },
      uBladeRange: { value: new THREE.Vector2(bladeInnerR, bladeOuterR) },
      uWipeTex: { value: wipeTex },
      uSkyColor: { value: new THREE.Color(0x9cb3c9) }
    },
    vertexShader: WS_RAIN_VERT,
    fragmentShader: WS_RAIN_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  });

  const geo = new THREE.PlaneGeometry(wsWidth, wsHeight);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 12;
  mesh.visible = false;

  let prevA0 = 0;
  let prevA1 = 0;
  let time = 0;
  let effectiveRain = 0;

  const clearSweep = (rowOffset: number, fromAng: number, toAng: number) => {
    const aMin = Math.max(0, Math.min(fromAng, toAng) - 0.04);
    const aMax = Math.min(MAX_WIPE_ANGLE, Math.max(fromAng, toAng) + 0.04);
    const b0 = Math.max(0, Math.floor((aMin / MAX_WIPE_ANGLE) * (WIPE_BINS - 1)));
    const b1 = Math.min(WIPE_BINS - 1, Math.ceil((aMax / MAX_WIPE_ANGLE) * (WIPE_BINS - 1)));
    for (let b = b0; b <= b1; b++) {
      wipeData[rowOffset + b] = 0;
    }
  };

  const update = (
    dt: number,
    rainIntensity: number,
    speedMs: number,
    wiperAngle0: number,
    wiperAngle1: number,
    skyColor: THREE.Color,
    sheltered = false
  ) => {
    const targetRain = sheltered ? 0 : rainIntensity;
    if (sheltered) {
      effectiveRain = Math.max(0, Math.min(effectiveRain, rainIntensity) - dt * 0.28);
    } else {
      const rate = targetRain > effectiveRain ? 3.5 : 1.5;
      effectiveRain = THREE.MathUtils.lerp(effectiveRain, targetRain, Math.min(1, dt * rate));
    }

    mesh.visible = effectiveRain > 0.02;
    if (!mesh.visible) {
      wipeData.fill(255);
      prevA0 = wiperAngle0;
      prevA1 = wiperAngle1;
      return;
    }

    let wipeDirty = false;
    time += dt * (sheltered ? 0.25 : 1);
    if (!sheltered && rainIntensity > 0.02) {
      const accum = Math.max(1, Math.round(rainIntensity * dt * 65));
      for (let i = 0; i < wipeData.length; i++) {
        const next = wipeData[i] + accum;
        wipeData[i] = next > 255 ? 255 : next;
      }
      wipeDirty = true;
    }

    // Essuyage synchronisé avec les 2 balais physiques
    if (Math.abs(wiperAngle0 - prevA0) > 0.002) {
      clearSweep(0, prevA0, wiperAngle0);
      wipeDirty = true;
    }
    if (Math.abs(wiperAngle1 - prevA1) > 0.002) {
      clearSweep(WIPE_BINS, prevA1, wiperAngle1);
      wipeDirty = true;
    }
    prevA0 = wiperAngle0;
    prevA1 = wiperAngle1;
    if (wipeDirty) wipeTex.needsUpdate = true;

    mat.uniforms.uTime.value = time;
    mat.uniforms.uRain.value = effectiveRain;
    mat.uniforms.uSpeed.value = Math.abs(speedMs);
    (mat.uniforms.uSkyColor.value as THREE.Color).copy(skyColor);
  };

  const dispose = () => {
    geo.dispose();
    mat.dispose();
    wipeTex.dispose();
  };

  return { mesh, update, dispose };
}
