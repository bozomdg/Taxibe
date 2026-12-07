import * as THREE from 'three';

/**
 * Nids-de-poule (« lavaka ») réels :
 *  - la chaussée est découpée par le shader (discard) à l'intérieur de chaque trou ;
 *  - un cratère en relief (paroi de bitume, fond de gravier et de latérite, flaque parfois)
 *    est posé dessous, si bien que l'on voit vraiment le creux et ses bords ;
 *  - la physique interroge la même forme pour faire tomber la roue puis la faire
 *    cogner contre le bord opposé (voir `WheelHoleContact`).
 *
 * Tout est déterministe (graine) : en multijoueur, chacun voit les mêmes trous.
 */

export interface Pothole {
  /** Centre (monde) */
  x: number;
  z: number;
  /** Hauteur de la chaussée au centre */
  y: number;
  /** Demi-axes de l'ellipse de base (m) */
  rx: number;
  rz: number;
  /** Rotation de l'ellipse dans le plan (rad) */
  rot: number;
  /** Profondeur maximale sous la chaussée (m) */
  depth: number;
  /** Bord irrégulier : harmoniques 2, 3 et 5 */
  a1: number;
  a2: number;
  a3: number;
  p1: number;
  p2: number;
  p3: number;
  /** 0 = trou sec ; sinon profondeur de la surface de l'eau sous la chaussée (m) */
  water: number;
  /** Rayon englobant (m) */
  bound: number;
}

export interface HoleImpact {
  /** Indice de roue [AvG, AvD, ArG, ArD] */
  wheel: number;
  /**
   * 'edge' : gravité du choc contre le bord (≈ 1 léger, 3 franc, 5+ violent, 8+ jante) ;
   * 'drop' : vitesse de chute au fond du trou × 0,5 (ou 1 pour une entrée dans l'eau).
   */
  strength: number;
  /** 'edge' = la roue cogne le bord ; 'drop' = la roue tombe au fond */
  kind: 'edge' | 'drop';
  wet: boolean;
  /** Coup de jante (pneu écrasé à fond), en m/s encaissés ; 0 sinon */
  rim: number;
  x: number;
  y: number;
  z: number;
}

/** Hauteur de la surface roulable au point (x, z) — sert à poser les cratères. */
export type SurfaceHeightFn = (x: number, z: number) => number;

// ---------------------------------------------------------------- Forme

/** Contour irrégulier : rayon relatif selon l'angle (≈ 1 ± 0,25). */
export function holeBoundary(h: Pothole, theta: number): number {
  return (
    1 +
    h.a1 * Math.sin(2 * theta + h.p1) +
    h.a2 * Math.sin(3 * theta + h.p2) +
    h.a3 * Math.sin(5 * theta + h.p3)
  );
}

/**
 * Profil de profondeur (0..1) selon le rayon normalisé t (1 = bord).
 * Paroi raide sur les 12 % extérieurs (la couche de bitume cassée), puis cuvette.
 */
export function holeProfile(t: number): number {
  if (t >= 1) return 0;
  const wall = 0.5;
  if (t > 0.88) return (wall * (1 - t)) / 0.12;
  const s = t / 0.88;
  return wall + (1 - wall) * (1 - s * s);
}

/** Rayon normalisé (1 = bord du trou), Infinity si loin. */
export function holeT(h: Pothole, x: number, z: number): number {
  const dx = x - h.x;
  const dz = z - h.z;
  if (dx * dx + dz * dz > h.bound * h.bound * 1.9) return Infinity;
  const c = Math.cos(h.rot);
  const s = Math.sin(h.rot);
  const u = (dx * c + dz * s) / h.rx;
  const v = (-dx * s + dz * c) / h.rz;
  return Math.hypot(u, v) / holeBoundary(h, Math.atan2(v, u));
}

export function holeDepthAt(h: Pothole, x: number, z: number): number {
  const t = holeT(h, x, z);
  return t >= 1 ? 0 : h.depth * holeProfile(t);
}

// ---------------------------------------------------------------- Champ de trous

const POTHOLE_MAX = 32;
const CELL = 6;
/** Points d'appui du pneu : le long de la bande de roulement (× rayon) et en largeur (m) */
const WHEEL_SAMPLES = [-0.9, -0.675, -0.45, -0.225, 0, 0.225, 0.45, 0.675, 0.9];
const WHEEL_WIDTH = [-0.1, 0, 0.1];

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PotholeField {
  readonly holes: Pothole[];
  private grid = new Map<number, Pothole[]>();
  /** Uniforms partagés par tous les matériaux de chaussée découpés */
  readonly uniforms = {
    uHoleA: { value: Array.from({ length: POTHOLE_MAX }, () => new THREE.Vector4()) },
    uHoleB: { value: Array.from({ length: POTHOLE_MAX }, () => new THREE.Vector4()) },
    uHoleC: { value: Array.from({ length: POTHOLE_MAX }, () => new THREE.Vector4()) },
    uHoleCount: { value: 0 }
  };
  private order: { h: Pothole; d: number }[] = [];

  constructor(holes: Pothole[]) {
    this.holes = holes;
    for (const h of holes) {
      // Marge : rayon de roue + largeur de pneu, pour que la cellule du centre de roue
      // connaisse tous les trous que ses points d'appui peuvent toucher
      const r = h.bound + 0.6;
      const x0 = Math.floor((h.x - r) / CELL);
      const x1 = Math.floor((h.x + r) / CELL);
      const z0 = Math.floor((h.z - r) / CELL);
      const z1 = Math.floor((h.z + r) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = this.key(ix, iz);
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(h);
        }
      }
    }
  }

  private key(ix: number, iz: number) {
    return (ix + 40000) * 80000 + (iz + 40000);
  }

  /** Trous dont la zone peut contenir (x, z) */
  near(x: number, z: number): Pothole[] | undefined {
    return this.grid.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
  }

  /** Profondeur du sol sous la chaussée au point (0 hors des trous) et trou concerné */
  depthAt(x: number, z: number): { depth: number; hole: Pothole | null } {
    const list = this.near(x, z);
    if (!list) return { depth: 0, hole: null };
    let best = 0;
    let hole: Pothole | null = null;
    for (const h of list) {
      const d = holeDepthAt(h, x, z);
      if (d > best) {
        best = d;
        hole = h;
      }
    }
    return { depth: best, hole };
  }

  /** Vrai si une roue de rayon `radius` centrée en (x, z) peut toucher un trou */
  isNear(x: number, z: number, radius: number): boolean {
    const list = this.near(x, z);
    if (!list) return false;
    for (const h of list) {
      const dx = x - h.x;
      const dz = z - h.z;
      const r = h.bound + radius;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  private close: Pothole[] = [];

  /**
   * Enfoncement effectif d'une roue (≥ 0) : le pneu (rayon R, largeur ~0,2 m) ne descend
   * pas au fond d'un petit trou ; il s'appuie sur les bords. On prend l'enveloppe du sol
   * vue par un cercle de rayon R qui roule dans la direction (fx, fz) : 9 points d'appui
   * le long de la bande de roulement × 3 dans sa largeur.
   */
  wheelDrop(x: number, z: number, fx: number, fz: number, radius: number): { drop: number; hole: Pothole | null } {
    const list = this.near(x, z);
    if (!list) return { drop: 0, hole: null };
    const close = this.close;
    close.length = 0;
    for (const h of list) {
      const dx = x - h.x;
      const dz = z - h.z;
      const r = h.bound + radius;
      if (dx * dx + dz * dz < r * r) close.push(h);
    }
    if (close.length === 0) return { drop: 0, hole: null };
    const lx = fz;
    const lz = -fx;
    let height = -Infinity;
    let hole: Pothole | null = null;
    let holeDepth = 0;
    for (const s of WHEEL_SAMPLES) {
      const off = s * radius;
      const lift = Math.sqrt(radius * radius - off * off) - radius;
      for (const l of WHEEL_WIDTH) {
        const px = x + fx * off + lx * l;
        const pz = z + fz * off + lz * l;
        let depth = 0;
        for (const h of close) {
          const d = holeDepthAt(h, px, pz);
          if (d > depth) depth = d;
          if (d > holeDepth) {
            holeDepth = d;
            hole = h;
          }
        }
        const hgt = -depth + lift;
        if (hgt > height) height = hgt;
      }
    }
    return { drop: Math.max(0, -height), hole };
  }

  /** Charge dans les uniforms les trous les plus proches du point (x, z) */
  updateUniforms(x: number, z: number): void {
    const order = this.order;
    order.length = 0;
    for (const h of this.holes) {
      const dx = h.x - x;
      const dz = h.z - z;
      const d = dx * dx + dz * dz;
      if (d < 260 * 260) order.push({ h, d });
    }
    order.sort((a, b) => a.d - b.d);
    const n = Math.min(POTHOLE_MAX, order.length);
    const A = this.uniforms.uHoleA.value;
    const B = this.uniforms.uHoleB.value;
    const C = this.uniforms.uHoleC.value;
    for (let i = 0; i < n; i++) {
      const h = order[i].h;
      A[i].set(h.x, h.z, 1 / h.rx, 1 / h.rz);
      B[i].set(Math.cos(h.rot), Math.sin(h.rot), h.a1, h.a2);
      C[i].set(h.a3, h.p1, h.p2, h.p3);
    }
    this.uniforms.uHoleCount.value = n;
  }
}

// ---------------------------------------------------------------- Génération

export interface HoleSpec {
  x: number;
  z: number;
  y: number;
  radius: number;
  /** Allongement selon la rotation (rz / rx) */
  stretch: number;
  rot: number;
  depth: number;
  wet: boolean;
  seed: number;
}

export function makePothole(spec: HoleSpec): Pothole {
  const rng = mulberry32(spec.seed);
  const rx = spec.radius / Math.sqrt(spec.stretch);
  const rz = spec.radius * Math.sqrt(spec.stretch);
  const a1 = 0.05 + rng() * 0.09;
  const a2 = 0.03 + rng() * 0.07;
  const a3 = 0.02 + rng() * 0.04;
  return {
    x: spec.x,
    z: spec.z,
    y: spec.y,
    rx,
    rz,
    rot: spec.rot,
    depth: spec.depth,
    a1,
    a2,
    a3,
    p1: rng() * Math.PI * 2,
    p2: rng() * Math.PI * 2,
    p3: rng() * Math.PI * 2,
    water: spec.wet ? spec.depth * (0.34 + rng() * 0.16) : 0,
    bound: Math.max(rx, rz) * (1 + a1 + a2 + a3)
  };
}

export interface LineHoleOptions {
  routeLength: number;
  /** 0..1 : densité de la ligne (potholeDensity) */
  density: number;
  /** z à éviter (arrêts, passages piétons) */
  avoidZ: number[];
  avoidRadius?: number;
  seed: number;
  /** Position monde d'un point (z le long de la ligne, décalage latéral en x) */
  worldAt: (z: number, lane: number) => { x: number; z: number };
  surfaceY: SurfaceHeightFn;
  /** Part des trous remplis d'eau */
  wetRatio?: number;
  /** Multiplicateur de profondeur (pistes rurales) */
  depthScale?: number;
}

/**
 * Trous le long d'une ligne : des « sites » abîmés de 1 à 4 trous, surtout dans les
 * traces de roues (là où la chaussée casse vraiment), parfois au bord.
 */
export function generateLineHoles(opts: LineHoleOptions): Pothole[] {
  const rng = mulberry32(opts.seed);
  const holes: Pothole[] = [];
  const avoidR = opts.avoidRadius ?? 30;
  const density = Math.max(0.2, opts.density);
  // Traces de roues des deux voies (le taxibe roule à -2,6 m : roues à ≈ -3,5 et -1,7)
  const paths = [-3.55, -1.7, 1.7, 3.55, -3.55, -1.7, -5.05, 5.05];
  const depthScale = opts.depthScale ?? 1;
  const wetRatio = opts.wetRatio ?? 0.32;
  let z = 95 + rng() * 40;
  while (z < opts.routeLength - 70) {
    const blocked = opts.avoidZ.some((sz) => Math.abs(sz - z) < avoidR);
    if (!blocked) {
      const lane0 = paths[Math.floor(rng() * paths.length)] + (rng() - 0.5) * 0.6;
      const count = 1 + Math.floor(Math.pow(rng(), 1.6) * 3.6);
      const site: Pothole[] = [];
      for (let k = 0; k < count; k++) {
        const big = k === 0;
        const radius = big ? 0.42 + rng() * 0.62 : 0.24 + rng() * 0.36;
        const lane = k === 0 ? lane0 : lane0 + (rng() - 0.5) * 1.6;
        const hz = z + (k === 0 ? 0 : (rng() - 0.5) * 5.5);
        if (Math.abs(lane) > 5.45 - radius || Math.abs(lane) < 0.45 + radius) continue;
        const p = opts.worldAt(hz, lane);
        const spec: HoleSpec = {
          x: p.x,
          z: p.z,
          y: opts.surfaceY(p.x, p.z),
          radius,
          stretch: 0.85 + rng() * 0.75,
          rot: (rng() - 0.5) * 0.9,
          depth: (0.07 + rng() * 0.1 + (big ? 0.03 : 0)) * depthScale,
          wet: rng() < wetRatio,
          seed: Math.floor(rng() * 1e9)
        };
        const h = makePothole(spec);
        const overlaps = site.some((o) => Math.hypot(o.x - h.x, o.z - h.z) < o.bound + h.bound + 0.12);
        if (!overlaps) site.push(h);
      }
      holes.push(...site);
    }
    z += (48 + rng() * 70) / density;
  }
  return holes;
}

// ---------------------------------------------------------------- Maillages

/**
 * Fond de trou : grave concassée (pierres anguleuses de 1 à 3 cm, teintes grises à brunes),
 * terre fine dans les interstices. Une répétition ≈ 1,1 m (uv = position × 0,9).
 */
function gravelTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#5f574f';
  ctx.fillRect(0, 0, S, S);
  const rng = mulberry32(911);
  // Terre fine : marbrures
  for (let i = 0; i < 90; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 10 + rng() * 34;
    const warm = rng() < 0.4;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, warm ? 'rgba(120,70,45,0.22)' : 'rgba(140,130,118,0.18)');
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
  // Pierres anguleuses (polygones irréguliers), ombre portée dans les creux
  for (let i = 0; i < 1500; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const r = 1.6 + rng() * rng() * 6;
    const n = 5 + Math.floor(rng() * 3);
    const v = 92 + Math.floor(rng() * 96);
    const tint = rng() < 0.25 ? 14 : 0;
    const a0 = rng() * Math.PI * 2;
    const poly = (ox: number, oy: number, rr: number) => {
      ctx.beginPath();
      for (let k = 0; k < n; k++) {
        const a = a0 + (k / n) * Math.PI * 2;
        const rk = rr * (0.65 + rng() * 0.5);
        const px = x + ox + Math.cos(a) * rk;
        const py = y + oy + Math.sin(a) * rk;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    };
    for (const ox of x < 8 ? [0, S] : x > S - 8 ? [0, -S] : [0]) {
      for (const oy of y < 8 ? [0, S] : y > S - 8 ? [0, -S] : [0]) {
        ctx.fillStyle = 'rgba(20,16,12,0.45)';
        poly(ox + 0.8, oy + 1.0, r * 1.08);
        ctx.fillStyle = `rgb(${v + tint},${v - 3},${v - 9 - tint})`;
        poly(ox, oy, r);
      }
    }
  }
  // Fines : grains clairs et sombres
  for (let i = 0; i < 6000; i++) {
    const d = rng() < 0.5;
    ctx.fillStyle = d ? `rgba(0,0,0,${0.15 + rng() * 0.25})` : `rgba(200,190,175,${0.08 + rng() * 0.15})`;
    ctx.fillRect(Math.floor(rng() * S), Math.floor(rng() * S), 1, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.userData.relief = 0.9;
  return t;
}

const PUDDLE_WAVES = [
  [3, 1, 0.0, 1.0],
  [-2, 3, 1.7, 0.7],
  [5, -4, 0.6, 0.35],
  [-7, -2, 2.9, 0.25]
];

/** Rides d'eau : normal map douce, raccordable (somme d'ondes [kx, ky, phase, amplitude]) */
export function rippleNormalTexture(waves = PUDDLE_WAVES): THREE.DataTexture {
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, ph, amp] of waves) {
        const a = ((kx * x + ky * y) / S) * Math.PI * 2 + ph;
        const c = Math.cos(a) * amp;
        dx += c * kx;
        dy += c * ky;
      }
      const nx = -dx * 0.06;
      const ny = -dy * 0.06;
      const len = Math.hypot(nx, ny, 1);
      const o = (y * S + x) * 4;
      data[o] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * Anneaux du cratère (rayon normalisé). Au-delà du bord (t > 1) : un tablier presque
 * horizontal sous la chaussée, qui arrête les regards rasants entrant par le trou
 * (sinon on aperçoit le sol de la ville, bien plus bas, entre route et cratère).
 */
const RINGS = [0, 0.22, 0.45, 0.64, 0.78, 0.86, 0.9, 0.95, 1.0, 1.12, 1.32];
const SEGMENTS = 26;
/** Épaisseur de la couche de bitume (m) : au-dessous, la paroi montre la fondation */
const ASPHALT_LAYER = 0.055;

/**
 * Cratères fusionnés par tronçons (culling par tronçon) + surfaces d'eau.
 * `surfaceY` doit renvoyer la hauteur réelle de la chaussée (maillage) au point.
 */
export function buildPotholeMeshes(
  holes: Pothole[],
  surfaceY: SurfaceHeightFn,
  opts: { chunk?: number; cobble?: boolean } = {}
): THREE.Group {
  const chunk = opts.chunk ?? 240;
  const group = new THREE.Group();
  group.name = 'nids-de-poule';
  if (holes.length === 0) return group;
  const craterMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: gravelTexture(),
    roughness: 0.96,
    metalness: 0
  });
  craterMat.userData.noWeathering = true;
  // Eau boueuse : sombre, mais qui renvoie franchement le ciel en vue rasante
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x2b2119,
    roughness: 0.04,
    metalness: 0,
    ior: 1.7,
    specularIntensity: 1,
    envMapIntensity: 1.5,
    normalMap: rippleNormalTexture(),
    normalScale: new THREE.Vector2(0.18, 0.18)
  });
  waterMat.userData.noWeathering = true;

  const buckets = new Map<string, Pothole[]>();
  for (const h of holes) {
    const k = `${Math.floor(h.x / chunk)}:${Math.floor(h.z / chunk)}`;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(h);
  }

  const color = new THREE.Color();
  for (const list of buckets.values()) {
    const pos: number[] = [];
    const nor: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const wPos: number[] = [];
    const wUv: number[] = [];
    const wIdx: number[] = [];

    for (const h of list) {
      const rng = mulberry32(Math.floor(h.x * 131 + h.z * 977));
      const base = pos.length / 3;
      const c = Math.cos(h.rot);
      const s = Math.sin(h.rot);
      // Part de latérite rouge visible au fond (plus marquée sur les trous profonds)
      const latAmt = 0.15 + rng() * 0.45 + h.depth;
      const latA = rng() * 6.28;
      const latB = rng() * 6.28;
      const ringPts: THREE.Vector3[] = [];
      for (let r = 0; r < RINGS.length; r++) {
        const t = RINGS[r];
        for (let k = 0; k < SEGMENTS; k++) {
          const th = (k / SEGMENTS) * Math.PI * 2;
          const b = holeBoundary(h, th);
          // Bord légèrement déchiqueté
          const jag = t >= 0.86 && t <= 1 ? 1 + (rng() - 0.5) * 0.05 : 1;
          const u = Math.cos(th) * b * t * h.rx * jag;
          const v = Math.sin(th) * b * t * h.rz * jag;
          const x = h.x + u * c - v * s;
          const z = h.z + u * s + v * c;
          const ySurf = surfaceY(x, z);
          // Profondeur sous la chaussée
          const holeD = t >= 1 ? 0 : h.depth * holeProfile(t);
          const below =
            t > 1.05 ? 0.008 + (t - 1.12) * 0.005 : 0.011 + holeD + (t < 0.86 ? (rng() - 0.5) * 0.018 : 0);
          const y = ySurf - below;
          pos.push(x, y, z);
          ringPts.push(new THREE.Vector3(x, y, z));
          uv.push(x * 0.9, z * 0.9);
          // Couleurs : bitume cassé en haut de la paroi, fondation (grave, latérite) dessous,
          // plus sombre au fond ; dessous de chaussée noir
          if (t > 1.05) {
            color.setRGB(0.03, 0.029, 0.028);
          } else if (holeD < ASPHALT_LAYER && t >= 0.86) {
            const g = (opts.cobble ? 0.2 : 0.075) + rng() * 0.03;
            color.setRGB(g, g * 0.96, g * 0.92);
          } else {
            const n = rng();
            const latK = THREE.MathUtils.clamp(
              (0.5 + 0.6 * Math.sin(th * 2 + latA) * Math.cos(t * 3 + latB)) * latAmt,
              0,
              1
            );
            color.setRGB(
              0.3 + n * 0.07 + latK * 0.14,
              0.26 + n * 0.06 - latK * 0.05,
              0.21 + n * 0.05 - latK * 0.09
            );
            if (h.water > 0) color.multiplyScalar(0.6);
          }
          color.multiplyScalar(0.6 + 0.4 * (1 - (t >= 1 ? 0 : holeProfile(t))));
          col.push(color.r, color.g, color.b);
          nor.push(0, 1, 0);
        }
      }
      // Fond : triangles entre anneaux (anneau 0 dégénéré au centre)
      for (let r = 0; r < RINGS.length - 1; r++) {
        for (let k = 0; k < SEGMENTS; k++) {
          const k2 = (k + 1) % SEGMENTS;
          const a = base + r * SEGMENTS + k;
          const b = base + r * SEGMENTS + k2;
          const d = base + (r + 1) * SEGMENTS + k;
          const e = base + (r + 1) * SEGMENTS + k2;
          // Faces tournées vers le haut (sinon éliminées vues d'au-dessus)
          idx.push(a, b, d, b, e, d);
        }
      }
      // Normales lissées localement
      const tmpN = new THREE.Vector3();
      const ab = new THREE.Vector3();
      const ac = new THREE.Vector3();
      const local = new Float32Array(RINGS.length * SEGMENTS * 3);
      for (let r = 0; r < RINGS.length - 1; r++) {
        for (let k = 0; k < SEGMENTS; k++) {
          const k2 = (k + 1) % SEGMENTS;
          const ia = r * SEGMENTS + k;
          const ib = r * SEGMENTS + k2;
          const id = (r + 1) * SEGMENTS + k;
          const ie = (r + 1) * SEGMENTS + k2;
          const tri = (i0: number, i1: number, i2: number) => {
            ab.subVectors(ringPts[i1], ringPts[i0]);
            ac.subVectors(ringPts[i2], ringPts[i0]);
            tmpN.crossVectors(ab, ac);
            for (const i of [i0, i1, i2]) {
              local[i * 3] += tmpN.x;
              local[i * 3 + 1] += tmpN.y;
              local[i * 3 + 2] += tmpN.z;
            }
          };
          tri(ia, id, ib);
          tri(ib, id, ie);
        }
      }
      for (let i = 0; i < RINGS.length * SEGMENTS; i++) {
        tmpN.set(local[i * 3], local[i * 3 + 1], local[i * 3 + 2]);
        if (tmpN.y < 0) tmpN.negate();
        tmpN.normalize();
        const o = (base + i) * 3;
        nor[o] = tmpN.x;
        nor[o + 1] = tmpN.y;
        nor[o + 2] = tmpN.z;
      }

      // Eau : nappe plate là où le fond est plus bas que la surface de l'eau
      if (h.water > 0) {
        const ratio = h.water / h.depth;
        // Rayon normalisé où holeProfile(t) = ratio (profil monotone)
        let lo = 0;
        let hi = 1;
        for (let it = 0; it < 18; it++) {
          const mid = (lo + hi) / 2;
          if (holeProfile(mid) > ratio) lo = mid;
          else hi = mid;
        }
        const tw = (lo + hi) / 2 + 0.015;
        const wy = surfaceY(h.x, h.z) - 0.011 - h.water;
        const wBase = wPos.length / 3;
        wPos.push(h.x, wy, h.z);
        wUv.push(h.x * 0.7, h.z * 0.7);
        for (let k = 0; k < SEGMENTS; k++) {
          const th = (k / SEGMENTS) * Math.PI * 2;
          const b = holeBoundary(h, th);
          const u = Math.cos(th) * b * tw * h.rx;
          const v = Math.sin(th) * b * tw * h.rz;
          const wx = h.x + u * c - v * s;
          const wz = h.z + u * s + v * c;
          wPos.push(wx, wy, wz);
          wUv.push(wx * 0.7, wz * 0.7);
        }
        for (let k = 0; k < SEGMENTS; k++) {
          wIdx.push(wBase, wBase + 1 + ((k + 1) % SEGMENTS), wBase + 1 + k);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, craterMat);
    mesh.receiveShadow = true;
    group.add(mesh);

    if (wPos.length > 0) {
      const wGeo = new THREE.BufferGeometry();
      wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPos, 3));
      wGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wUv, 2));
      wGeo.setIndex(wIdx);
      wGeo.computeVertexNormals();
      const water = new THREE.Mesh(wGeo, waterMat);
      water.receiveShadow = true;
      group.add(water);
    }
  }
  return group;
}

// ---------------------------------------------------------------- Shader de chaussée

const ROAD_PARS = /* glsl */ `
#define POTHOLE_MAX ${POTHOLE_MAX}
uniform vec4 uHoleA[POTHOLE_MAX];
uniform vec4 uHoleB[POTHOLE_MAX];
uniform vec4 uHoleC[POTHOLE_MAX];
uniform int uHoleCount;
varying vec2 vPhW;
varying vec2 vPhUv;

float phHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float phNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = phHash(i);
  float b = phHash(i + vec2(1.0, 0.0));
  float c = phHash(i + vec2(0.0, 1.0));
  float d = phHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
// Distance au bord de cellule de Voronoï : fissures « peau de crocodile »
float phCrack(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = vec2(phHash(n + g), phHash(n + g + 17.0));
      vec2 r = g + o - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; }
      else if (d < d2) { d2 = d; }
    }
  }
  return sqrt(d2) - sqrt(d1);
}
// Rayon normalisé minimal sur les trous chargés (1 = bord)
float potholeMinT(vec2 p) {
  float best = 9.0;
  for (int i = 0; i < POTHOLE_MAX; i++) {
    if (i >= uHoleCount) break;
    vec4 A = uHoleA[i];
    vec2 d = p - A.xy;
    vec4 B = uHoleB[i];
    vec2 q = vec2(d.x * B.x + d.y * B.y, -d.x * B.y + d.y * B.x) * A.zw;
    float r2 = dot(q, q);
    if (r2 > 4.0) continue;
    vec4 C = uHoleC[i];
    float th = atan(q.y, q.x);
    float b = 1.0 + B.z * sin(2.0 * th + C.y) + B.w * sin(3.0 * th + C.z) + C.x * sin(5.0 * th + C.w);
    best = min(best, sqrt(r2) / b);
  }
  return best;
}
`;

/** Usure d'une chaussée de ligne (u en travers 0..1, v le long) : traces, rustines, fissures, bords */
const LINE_WEAR = /* glsl */ `
{
  float lat = (vPhUv.x - 0.5) * ROAD_WIDTH;
  float alo = vPhUv.y * ROAD_TILE;
  float aLat = abs(lat);
  // Traces de roues lustrées et sombres (deux par voie)
  float track = 0.0;
  track += exp(-pow((aLat - 1.7) / 0.34, 2.0));
  track += exp(-pow((aLat - 3.55) / 0.34, 2.0));
  float trackN = 0.75 + 0.25 * phNoise(vec2(alo * 0.35, lat * 2.0));
  phRough -= track * 0.13 * trackN;
  diffuseColor.rgb *= 1.0 - track * 0.1 * trackN;
  // Gouttes d'huile au centre des voies
  float oil = exp(-pow((aLat - 2.62) / 0.45, 2.0)) * smoothstep(0.55, 0.85, phNoise(vec2(alo * 0.6, lat * 1.3)));
  diffuseColor.rgb *= 1.0 - oil * 0.22;
  phRough -= oil * 0.2;
  // Rustines (réparations au bitume) : noires et lisses quand elles sont récentes, grises
  // quand elles ont vieilli ; bords irréguliers, joint un peu plus sombre
  vec2 cell = vec2(floor(alo / 7.0), floor((lat + ROAD_WIDTH * 0.5) / 2.6));
  float pr = phHash(cell + 3.1);
  if (pr < 0.12) {
    vec2 local = vec2(fract(alo / 7.0) * 7.0, (lat + ROAD_WIDTH * 0.5) - cell.y * 2.6);
    vec2 size = vec2(1.6 + phHash(cell + 7.7) * 3.6, 0.9 + phHash(cell + 1.9) * 1.3);
    vec2 o = vec2(phHash(cell + 5.3) * (7.0 - size.x), phHash(cell + 9.1) * (2.6 - size.y));
    vec2 q = local - o;
    float wob = (phNoise(vPhW * 3.1) - 0.5) * 0.22 + (phNoise(vPhW * 9.0) - 0.5) * 0.06;
    float dEdge = min(min(q.x, size.x - q.x), min(q.y, size.y - q.y)) + wob;
    float inside = smoothstep(-0.01, 0.01, dEdge);
    float seam = inside * (1.0 - smoothstep(0.0, 0.05, dEdge));
    float age = phHash(cell + 4.4);
    diffuseColor.rgb *= mix(1.0, mix(0.7, 1.06, age), inside);
    diffuseColor.rgb *= 1.0 - seam * 0.25;
    phRough -= inside * (1.0 - age) * 0.12;
  }
  // Fissures transversales et joint central
  float tc = phHash(vec2(floor(alo / 9.0), 2.0));
  if (tc < 0.45) {
    float at = (floor(alo / 9.0) + phHash(vec2(floor(alo / 9.0), 4.0))) * 9.0;
    float w = abs(alo - at - (phNoise(vec2(lat * 1.7, at)) - 0.5) * 0.5);
    float len = smoothstep(0.0, 0.6, ROAD_WIDTH * 0.5 - aLat) * step(phHash(vec2(floor(lat * 0.4), at)), 0.8);
    diffuseColor.rgb *= 1.0 - (1.0 - smoothstep(0.008, 0.028, w)) * 0.55 * len;
  }
  float joint = abs(lat - (phNoise(vec2(alo * 0.8, 1.0)) - 0.5) * 0.12);
  diffuseColor.rgb *= 1.0 - (1.0 - smoothstep(0.006, 0.022, joint)) * 0.35 * step(0.35, phNoise(vec2(alo * 0.15, 9.0)));
  // Bords : bitume délavé, poussière de latérite et gravillons
  float edgeK = smoothstep(ROAD_WIDTH * 0.5 - 1.1, ROAD_WIDTH * 0.5 - 0.1, aLat);
  float dust = edgeK * (0.55 + 0.45 * phNoise(vec2(alo * 0.5, lat * 3.0)));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.35, 1.12, 0.98) + vec3(0.05, 0.025, 0.01), dust * 0.55);
  phRough += dust * 0.08;
  // Variation large échelle (évite l'aspect uniforme)
  diffuseColor.rgb *= 0.9 + 0.2 * phNoise(vPhW * 0.045);
}
`;

const WORLD_WEAR = /* glsl */ `
{
  diffuseColor.rgb *= 0.92 + 0.16 * phNoise(vPhW * 0.05);
}
`;

const HOLE_RIM = /* glsl */ `
{
  // Autour du trou : bitume fatigué, fissuré en peau de crocodile (réseau irrégulier qui
  // s'efface en s'éloignant), bord émietté où les granulats sont à nu
  float ring = 1.0 - smoothstep(1.0, 1.7, phT);
  if (ring > 0.0) {
    vec2 wp = vPhW * 6.0 + vec2(phNoise(vPhW * 2.3), phNoise(vPhW * 2.3 + 7.1)) * 0.9;
    float cr = phCrack(wp);
    float crackMask = ring * smoothstep(0.25, 0.6, phNoise(vPhW * 1.7 + 3.0) + ring * 0.45);
    float line = 1.0 - smoothstep(0.015, 0.045, cr);
    diffuseColor.rgb *= 1.0 - line * crackMask * 0.55;
    float crumbW = 1.0 - smoothstep(1.0, 1.08 + 0.06 * phNoise(vPhW * 7.0), phT);
    float grit = smoothstep(0.35, 0.75, phNoise(vPhW * 40.0));
    diffuseColor.rgb = mix(
      diffuseColor.rgb,
      diffuseColor.rgb * vec3(1.45, 1.38, 1.3) + vec3(0.012, 0.01, 0.008),
      crumbW * (0.35 + 0.4 * grit)
    );
    diffuseColor.rgb *= 1.0 - ring * 0.08;
    phRough += ring * 0.05;
  }
}
`;

export interface RoadPatchOptions {
  /** Usure de chaussée de ligne : largeur (m) et longueur d'une répétition de v (m) */
  lineWear?: { width: number; tile: number };
}

/**
 * Découpe les trous dans un matériau de chaussée et ajoute l'usure du bitume.
 * Le matériau garde ses textures ; la patine générique de surfaceDetail ne s'y applique
 * plus (onBeforeCompile propre), d'où la variation large échelle intégrée ici.
 */
export function patchRoadMaterial(
  mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial,
  field: PotholeField,
  opts: RoadPatchOptions = {}
): void {
  const isStandard = (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial === true;
  const wear = opts.lineWear;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, field.uniforms);
    shader.vertexShader =
      'varying vec2 vPhW;\nvarying vec2 vPhUv;\n' +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec4 phW = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            phW = instanceMatrix * phW;
          #endif
          phW = modelMatrix * phW;
          vPhW = phW.xz;
          vPhUv = uv;
        }`
      );
    let frag = shader.fragmentShader.replace(
      'void main() {',
      `void main() {
        float phT = potholeMinT(vPhW);
        if (phT < 1.0) discard;
        float phRough = 0.0;`
    );
    const color = (wear ? LINE_WEAR : WORLD_WEAR) + HOLE_RIM;
    frag = frag.replace('#include <color_fragment>', `#include <color_fragment>\n${color}`);
    if (isStandard) {
      frag = frag.replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + phRough, 0.05, 1.0);'
      );
    }
    const defs = wear ? `#define ROAD_WIDTH ${wear.width.toFixed(3)}\n#define ROAD_TILE ${wear.tile.toFixed(3)}\n` : '';
    shader.fragmentShader = defs + ROAD_PARS + frag;
  };
  mat.customProgramCacheKey = () => `pothole-road-${wear ? `${wear.width}-${wear.tile}` : 'world'}`;
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------- Contact roue / trou

interface WheelHoleEvent {
  hole: Pothole;
  /** Vitesse de remontée maximale du moyeu pendant que le sol monte (m/s) */
  peakV: number;
  /** Écrasement maximal du pneu pendant que le sol monte (m) */
  squash: number;
  /** Vitesse encaissée par la jante (m/s) */
  rim: number;
  landed: boolean;
}

/**
 * Roue (masse non suspendue) posée sur un pneu-ressort. Elle tombe dans le trou, poussée
 * par le ressort de suspension, touche le fond, puis le bord opposé l'écrase : le pneu
 * s'aplatit, jusqu'à la jante si le choc est trop violent. Le sol est échantillonné tous
 * les 3 cm de trajet (micro-pas), si bien que le résultat ne dépend pas des images/s.
 *
 * Chaque passage dans un trou produit un évènement : chute au fond ('drop'), entrée dans
 * la flaque, puis choc contre le bord ('edge') dont la gravité combine la vitesse de
 * remontée du moyeu, l'écrasement du pneu et le coup de jante.
 */
export class WheelHoleContact {
  /** Hauteur du moyeu par rapport à sa position de repos sur chaussée plane (< 0 dans un trou) */
  readonly y = [0, 0, 0, 0];
  readonly vy = [0, 0, 0, 0];
  /** Sol vu par le pneu (enveloppe du cercle de roue), ≤ 0 */
  readonly ground = [0, 0, 0, 0];
  private px = [NaN, NaN, NaN, NaN];
  private pz = [NaN, NaN, NaN, NaN];
  private ev: (WheelHoleEvent | null)[] = [null, null, null, null];
  private inWater = [false, false, false, false];

  /** Chute de la roue : gravité + ressort de suspension qui la pousse vers le bas (m/s²) */
  static DROP_ACCEL = 70;
  /** Raideur et amortissement du pneu ramenés à la masse de la roue (≈ 10 Hz) */
  static TIRE_K = 4200;
  static TIRE_C = 40;
  /** Écrasement du pneu au-delà duquel la jante cogne (m) */
  static TIRE_MAX = 0.07;
  /** Pneu pincé contre la jante : bien plus raide */
  static RIM_K = 30000;
  static RIM_C = 120;

  /**
   * Avance la roue `w` d'un pas `dt` jusqu'au point (x, z), en roulant dans la direction
   * (fx, fz). Renvoie la poussée verticale que le bord du trou a donnée à la roue pendant
   * le pas (m/s, ≥ 0) et ajoute les évènements terminés dans `out`.
   */
  step(
    w: number,
    field: PotholeField | null,
    x: number,
    z: number,
    fx: number,
    fz: number,
    radius: number,
    bodyCorner: number,
    dt: number,
    out: HoleImpact[]
  ): number {
    const C = WheelHoleContact;
    const y0 = C.DROP_ACCEL / C.TIRE_K;
    let xa = this.px[w];
    let za = this.pz[w];
    // Premier pas ou téléportation : pas d'interpolation du trajet
    if (!(Math.abs(x - xa) < 4 && Math.abs(z - za) < 4)) {
      xa = x;
      za = z;
    }
    this.px[w] = x;
    this.pz[w] = z;
    const near = !!field && (field.isNear(x, z, radius) || field.isNear(xa, za, radius));
    const droop = bodyCorner - 0.2;
    let y = this.y[w];
    let vy = this.vy[w];
    let ev = this.ev[w];

    // Chemin rapide : chaussée plane, roue au repos
    if (!near && !ev && droop < 0 && this.ground[w] === 0 && Math.abs(y) < 2e-4 && Math.abs(vy) < 2e-3) {
      this.y[w] = 0;
      this.vy[w] = 0;
      this.inWater[w] = false;
      return 0;
    }

    const dist = Math.hypot(x - xa, z - za);
    const hMax = Math.min(0.0025, 0.03 / Math.max(dist / dt, 1e-3));
    const n = Math.min(24, Math.max(1, Math.ceil(dt / hMax)));
    const h = dt / n;
    let g = this.ground[w];
    let push = 0;
    for (let i = 1; i <= n; i++) {
      const gPrev = g;
      g = 0;
      let hole: Pothole | null = null;
      if (near) {
        const f = i / n;
        const r = field!.wheelDrop(xa + (x - xa) * f, za + (z - za) * f, fx, fz, radius);
        g = -r.drop;
        hole = r.hole;
      }
      const vg = (g - gPrev) / h;
      if (!ev && hole && g < -0.004) {
        ev = { hole, peakV: 0, squash: 0, rim: 0, landed: false };
      }
      let a = -C.DROP_ACCEL;
      const pen = g + y0 - y;
      if (pen > 0) {
        let at = C.TIRE_K * pen + C.TIRE_C * (vg - vy);
        const over = g - C.TIRE_MAX - y;
        if (over > 0) {
          const ar = C.RIM_K * over + C.RIM_C * Math.max(0, vg - vy);
          at += ar;
          if (ev) ev.rim += ar * h;
        }
        if (at > 0) {
          a += at;
          if (vg > 0.05) push += Math.max(0, at - C.DROP_ACCEL) * h;
        }
        // La roue retombe au fond du trou
        if (ev && !ev.landed && vy < -1.2) {
          ev.landed = true;
          out.push({ wheel: w, strength: -vy * 0.5, kind: 'drop', wet: false, rim: 0, x, y: ev.hole.y, z });
        }
      }
      vy += a * h;
      y += vy * h;
      if (y < droop) {
        y = droop;
        if (vy < 0) vy = 0;
      }
      if (ev && vg > 0.05) {
        if (vy > ev.peakV) ev.peakV = vy;
        if (g - y > ev.squash) ev.squash = g - y;
      }
    }
    this.ground[w] = g;
    if (!near && g === 0 && Math.abs(y) < 2e-4 && Math.abs(vy) < 2e-3 && droop < 0) {
      y = 0;
      vy = 0;
    }
    this.y[w] = y;
    this.vy[w] = vy;

    // Entrée dans la flaque : gerbe d'eau
    const wh = ev ? ev.hole : null;
    const wet = !!wh && wh.water > 0 && -y > wh.water * 0.6;
    if (wet && !this.inWater[w]) {
      out.push({ wheel: w, strength: 1, kind: 'drop', wet: true, rim: 0, x, y: wh!.y, z });
    }
    this.inWater[w] = wet;

    // Sortie du trou : bilan du choc contre le bord
    if (ev && g >= -0.004) {
      const q = ev.squash / C.TIRE_MAX;
      const severity = 0.42 * ev.peakV + 2.6 * q * q + 0.25 * ev.rim;
      if (severity > 0.5) {
        out.push({
          wheel: w,
          strength: severity,
          kind: 'edge',
          wet: ev.hole.water > 0,
          rim: ev.rim,
          x,
          y: ev.hole.y,
          z
        });
      }
      ev = null;
    }
    this.ev[w] = ev;
    return push;
  }

  reset(): void {
    for (let w = 0; w < 4; w++) {
      this.y[w] = 0;
      this.vy[w] = 0;
      this.ground[w] = 0;
      this.px[w] = NaN;
      this.pz[w] = NaN;
      this.ev[w] = null;
      this.inWater[w] = false;
    }
  }
}

// ---------------------------------------------------------------- Effets visuels

function softDotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Chunk {
  active: boolean;
  p: THREE.Vector3;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  rot: THREE.Euler;
  life: number;
  max: number;
  size: number;
  floorY: number;
}

interface Puff {
  sprite: THREE.Sprite;
  v: THREE.Vector3;
  life: number;
  max: number;
  grow: number;
  alpha: number;
}

/**
 * Gerbes au passage d'un trou : gravillons et mottes de bitume projetés, nuage de
 * poussière (sec) ou éclaboussures d'eau boueuse (flaque).
 */
export class PotholeFx {
  readonly group = new THREE.Group();
  private chunks: Chunk[] = [];
  private chunkMesh: THREE.InstancedMesh;
  private drops: Chunk[] = [];
  private dropMesh: THREE.InstancedMesh;
  private puffs: Puff[] = [];
  private dummy = new THREE.Object3D();
  private rng = mulberry32(4242);

  constructor(maxChunks = 48, maxDrops = 72, maxPuffs = 14) {
    this.group.name = 'effets-nids-de-poule';
    const chunkGeo = new THREE.DodecahedronGeometry(1, 0);
    const chunkMat = new THREE.MeshStandardMaterial({ color: 0x4a4036, roughness: 0.95 });
    this.chunkMesh = new THREE.InstancedMesh(chunkGeo, chunkMat, maxChunks);
    this.chunkMesh.count = 0;
    this.chunkMesh.frustumCulled = false;
    this.chunkMesh.castShadow = true;
    const dropMat = new THREE.MeshStandardMaterial({
      color: 0x6b5442,
      roughness: 0.15,
      transparent: true,
      opacity: 0.85
    });
    this.dropMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), dropMat, maxDrops);
    this.dropMesh.count = 0;
    this.dropMesh.frustumCulled = false;
    // Positions renvoyées à chaque image : en tampon statique, la puce graphique attend 9 ms par image
    this.chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dropMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < maxChunks; i++) this.chunks.push(this.newChunk());
    for (let i = 0; i < maxDrops; i++) this.drops.push(this.newChunk());
    const tex = softDotTexture();
    for (let i = 0; i < maxPuffs; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, color: 0xb89a7e, transparent: true, depthWrite: false, opacity: 0 });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.puffs.push({ sprite, v: new THREE.Vector3(), life: 0, max: 1, grow: 1, alpha: 0.5 });
    }
    this.group.add(this.chunkMesh, this.dropMesh);
  }

  private newChunk(): Chunk {
    return {
      active: false,
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      spin: new THREE.Vector3(),
      rot: new THREE.Euler(),
      life: 0,
      max: 1,
      size: 0.05,
      floorY: 0
    };
  }

  private take(list: Chunk[]): Chunk {
    let oldest = list[0];
    for (const c of list) {
      if (!c.active) return c;
      if (c.life > oldest.life) oldest = c;
    }
    return oldest;
  }

  private puff(pos: THREE.Vector3, color: number, size: number, alpha: number, life: number, vy: number) {
    let p = this.puffs[0];
    for (const q of this.puffs) {
      if (q.life >= q.max) {
        p = q;
        break;
      }
      if (q.life / q.max > p.life / p.max) p = q;
    }
    p.sprite.position.copy(pos);
    p.sprite.scale.setScalar(size);
    (p.sprite.material as THREE.SpriteMaterial).color.setHex(color);
    p.v.set((this.rng() - 0.5) * 0.8, vy, (this.rng() - 0.5) * 0.8);
    p.life = 0;
    p.max = life;
    p.grow = size * 1.4;
    p.alpha = alpha;
    p.sprite.visible = true;
  }

  /**
   * Déclenche une gerbe. `forward` = direction de marche (unitaire), `speed` en m/s.
   */
  burst(pos: THREE.Vector3, strength: number, wet: boolean, forward: THREE.Vector3, speed: number): void {
    const k = Math.min(1, strength / 4);
    if (wet) {
      const n = Math.round(10 + 26 * k);
      for (let i = 0; i < n; i++) {
        const c = this.take(this.drops);
        const side = this.rng() < 0.5 ? -1 : 1;
        c.active = true;
        c.p.copy(pos).add(new THREE.Vector3((this.rng() - 0.5) * 0.5, 0.05, (this.rng() - 0.5) * 0.5));
        // L'eau gicle surtout sur les côtés et vers l'avant
        const lat = new THREE.Vector3(forward.z, 0, -forward.x).multiplyScalar(side * (1.2 + this.rng() * 2.6) * (0.6 + k));
        c.v.copy(forward).multiplyScalar(speed * (0.25 + this.rng() * 0.35)).add(lat);
        c.v.y = 1.6 + this.rng() * 3.2 * (0.5 + k);
        c.life = 0;
        c.max = 0.7 + this.rng() * 0.5;
        c.size = 0.035 + this.rng() * 0.05;
        c.floorY = pos.y - 0.02;
      }
      this.puff(pos.clone().add(new THREE.Vector3(0, 0.35, 0)), 0xcfc2b0, 1.1 + k, 0.42, 0.55, 0.6);
    } else {
      const n = Math.round(6 + 16 * k);
      for (let i = 0; i < n; i++) {
        const c = this.take(this.chunks);
        c.active = true;
        c.p.copy(pos).add(new THREE.Vector3((this.rng() - 0.5) * 0.4, 0.06, (this.rng() - 0.5) * 0.4));
        const lat = new THREE.Vector3(forward.z, 0, -forward.x).multiplyScalar((this.rng() - 0.5) * 3.4);
        c.v.copy(forward).multiplyScalar(speed * (0.15 + this.rng() * 0.3)).add(lat);
        c.v.y = 1.2 + this.rng() * 3.4 * (0.4 + k);
        c.spin.set(this.rng() * 14, this.rng() * 14, this.rng() * 14);
        c.life = 0;
        c.max = 1.6 + this.rng() * 1.2;
        // Gravillons de 1 à 4 cm, quelques morceaux de bitume plus gros
        c.size = this.rng() < 0.85 ? 0.008 + this.rng() * 0.014 : 0.022 + this.rng() * 0.02;
        c.floorY = pos.y;
      }
      this.puff(pos.clone().add(new THREE.Vector3(0, 0.3, 0)), 0xb59a80, 1.3 + 1.4 * k, 0.5, 1.4, 0.45);
      if (k > 0.45) this.puff(pos.clone().add(new THREE.Vector3(0, 0.6, 0)), 0xa98d72, 1.8 + k, 0.35, 1.9, 0.7);
    }
  }

  update(dt: number): void {
    const d = this.dummy;
    let n = 0;
    for (const c of this.chunks) {
      if (!c.active) continue;
      c.life += dt;
      if (c.life >= c.max) {
        c.active = false;
        continue;
      }
      c.v.y -= 9.81 * dt;
      c.p.addScaledVector(c.v, dt);
      if (c.p.y < c.floorY + c.size) {
        c.p.y = c.floorY + c.size;
        c.v.y = Math.abs(c.v.y) * 0.25;
        c.v.x *= 0.55;
        c.v.z *= 0.55;
        c.spin.multiplyScalar(0.5);
      }
      c.rot.x += c.spin.x * dt;
      c.rot.y += c.spin.y * dt;
      c.rot.z += c.spin.z * dt;
      const fade = c.life > c.max - 0.4 ? (c.max - c.life) / 0.4 : 1;
      d.position.copy(c.p);
      d.rotation.copy(c.rot);
      d.scale.setScalar(c.size * fade);
      d.updateMatrix();
      this.chunkMesh.setMatrixAt(n++, d.matrix);
    }
    this.chunkMesh.count = n;
    this.chunkMesh.instanceMatrix.needsUpdate = true;

    n = 0;
    for (const c of this.drops) {
      if (!c.active) continue;
      c.life += dt;
      if (c.life >= c.max || c.p.y < c.floorY) {
        c.active = false;
        continue;
      }
      c.v.y -= 9.81 * dt;
      c.p.addScaledVector(c.v, dt);
      const stretch = Math.min(3, 1 + c.v.length() * 0.18);
      d.position.copy(c.p);
      d.rotation.set(0, 0, 0);
      d.scale.set(c.size, c.size * stretch, c.size);
      d.updateMatrix();
      this.dropMesh.setMatrixAt(n++, d.matrix);
    }
    this.dropMesh.count = n;
    this.dropMesh.instanceMatrix.needsUpdate = true;

    for (const p of this.puffs) {
      if (!p.sprite.visible) continue;
      p.life += dt;
      if (p.life >= p.max) {
        p.sprite.visible = false;
        continue;
      }
      const t = p.life / p.max;
      p.sprite.position.addScaledVector(p.v, dt);
      p.v.multiplyScalar(Math.exp(-1.5 * dt));
      p.sprite.scale.addScalar(p.grow * dt);
      (p.sprite.material as THREE.SpriteMaterial).opacity = p.alpha * Math.min(1, t * 6) * (1 - t);
    }
  }
}
